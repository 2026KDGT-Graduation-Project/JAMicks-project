// iPhone のカメラのワイプ（顔のメッシュ・視線の線入り）と、今見ている位置を Mac のブラウザに映す。
// ・映像は保存しない。最新の1枚だけをメモリに置いて上書きする
// ・Mac のページ（/monitor）が開かれているあいだだけ、iPhone に「送って」と返す（電池・通信・プライバシーのため）
// ・見る側（/monitor と GET）は、この Mac から直接開いたときだけ。公開URL（トンネル）経由の閲覧はさせない
import type { IncomingMessage, ServerResponse } from "node:http";
import { createTrail } from "../src/core/trail.ts";

export const MAX_FRAME_BYTES = 300 * 1024;
const MAX_LIVE_BYTES = 16 * 1024;
const WATCH_MS = 3000;

export const createLiveStore = (now: () => number = () => Date.now()) => {
  let frame: Buffer | null = null;
  let live: unknown = null;
  let lastViewAt = -Infinity;
  // 届いた瞬間に Mac のページへ押し出すための、つながっている相手
  const subs = new Set<(kind: "frame" | "live") => void>();
  return {
    putFrame: (b: Buffer) => {
      frame = b;
      subs.forEach((f) => f("frame"));
    },
    getFrame: () => frame,
    putLive: (v: unknown) => {
      live = v;
      subs.forEach((f) => f("live"));
    },
    getLive: () => live,
    markViewed: () => void (lastViewAt = now()),
    /** ページがつながっている、または 3 秒以内に取りに来た */
    watching: () => subs.size > 0 || now() - lastViewAt < WATCH_MS,
    subscribe: (f: (kind: "frame" | "live") => void) => {
      subs.add(f);
      return () => void subs.delete(f);
    },
  };
};
export type LiveStore = ReturnType<typeof createLiveStore>;

/** トンネル（cloudflared）経由の要求は cf- の印が付くので、それが無く、送り元がこの Mac のときだけ「直接」とみなす */
export const isLocalRequest = (headers: Record<string, unknown>, remote: string | undefined) =>
  !headers["cf-ray"] && !headers["cf-connecting-ip"] && (remote === "127.0.0.1" || remote === "::1" || remote === "::ffff:127.0.0.1");

const readBody = (req: IncomingMessage, max: number) =>
  new Promise<Buffer | null>((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > max) {
        resolve(null);
        req.destroy();
      } else chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
  });

export const liveHandler = (store: LiveStore) => async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
  const url = req.url?.split("?")[0];
  if (!["/api/frame", "/api/live", "/api/stream", "/api/events", "/monitor"].includes(url ?? "")) return next();
  const json = (status: number, body: unknown) => {
    res.statusCode = status;
    res.setHeader("content-type", "application/json");
    res.setHeader("cache-control", "no-store");
    res.end(JSON.stringify(body));
  };
  const local = isLocalRequest(req.headers as Record<string, unknown>, req.socket.remoteAddress);

  // iPhone から：ワイプの画像（JPEG）と、今見ている位置（JSON）
  if (req.method === "POST" && url === "/api/frame") {
    const b = await readBody(req, MAX_FRAME_BYTES);
    if (!b) return json(413, { ok: false });
    store.putFrame(b);
    return json(200, { ok: true, watching: store.watching() });
  }
  if (req.method === "POST" && url === "/api/live") {
    const b = await readBody(req, MAX_LIVE_BYTES);
    try {
      if (!b) throw new Error();
      store.putLive(JSON.parse(b.toString("utf8")));
      return json(200, { ok: true, watching: store.watching() });
    } catch {
      return json(400, { ok: false });
    }
  }

  // Mac で見る側（この Mac から直接のときだけ）
  if (!local) return json(403, { ok: false, error: "この Mac からだけ見られます" });
  if (req.method === "GET" && url === "/api/frame") {
    store.markViewed();
    const f = store.getFrame();
    if (!f) {
      res.statusCode = 204;
      return res.end();
    }
    res.setHeader("content-type", "image/jpeg");
    res.setHeader("cache-control", "no-store");
    return res.end(f);
  }
  // 画像を動画のように流し続ける（MJPEG）。届いた瞬間に書き出すので、取りに行く待ちが無い
  if (req.method === "GET" && url === "/api/stream") {
    const boundary = "frame";
    res.writeHead(200, {
      "content-type": `multipart/x-mixed-replace; boundary=${boundary}`,
      "cache-control": "no-store",
      connection: "keep-alive",
    });
    const write = (f: Buffer) => {
      res.write(`--${boundary}\r\ncontent-type: image/jpeg\r\ncontent-length: ${f.length}\r\n\r\n`);
      res.write(f);
      res.write("\r\n");
    };
    const first = store.getFrame();
    if (first) write(first);
    const off = store.subscribe((kind) => {
      const f = store.getFrame();
      if (kind === "frame" && f) write(f);
    });
    req.on("close", off);
    return;
  }
  // 見ている位置などを届いた瞬間に押し出す（Server-Sent Events）
  if (req.method === "GET" && url === "/api/events") {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
    const send = () => res.write(`data: ${JSON.stringify(store.getLive() ?? {})}\n\n`);
    send();
    const off = store.subscribe((kind) => kind === "live" && send());
    req.on("close", off);
    return;
  }
  if (req.method === "GET" && url === "/api/live") {
    store.markViewed();
    return json(200, store.getLive() ?? {});
  }
  if (req.method === "GET" && url === "/monitor") {
    store.markViewed();
    res.setHeader("content-type", "text/html; charset=utf-8");
    return res.end(MONITOR_HTML);
  }
  return next();
};

// Mac で見るページ。白と青だけ（視線の点と、その軌跡だけ赤）
// ・赤い点：今見ている位置。赤い線：直近 1.5 秒の視線の動き（古いほど薄い）
// ・青い丸：キャリブレーションで今出している点。青い点線：その点と視線のズレ
export const MONITOR_HTML = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>iPhone のワイプ</title>
<style>
:root{--blue:#1d4ed8;--soft:#bfdbfe;font-family:"Hiragino Sans",system-ui,sans-serif;color:var(--blue)}
body{margin:0;background:#fff;display:flex;gap:32px;justify-content:center;align-items:flex-start;padding:24px}
h1{font-size:18px;margin:0 0 12px}
.cam{width:360px;aspect-ratio:3/4;border:2px solid var(--blue);border-radius:14px;overflow:hidden;background:#eff6ff;display:flex;align-items:center;justify-content:center}
.cam img{width:100%;height:100%;object-fit:cover}
.phone{position:relative;border:3px solid var(--blue);border-radius:22px;background:#fff;overflow:hidden}
.phone canvas{position:absolute;inset:0}
.info{font-size:13px;line-height:1.8;margin-top:10px}
.note{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;text-align:center;padding:16px;font-size:13px;line-height:1.7}
.badge{position:absolute;left:8px;right:8px;top:8px;font-size:12px;text-align:center;border:1px solid var(--blue);border-radius:8px;background:#fff;padding:2px 4px;display:none}
.err{font-size:14px;margin-top:8px;min-height:20px}
</style></head><body>
<div><h1>カメラのワイプ</h1><div class="cam"><img id="cam" alt="" src="/api/stream"></div>
<div class="info" id="info"></div></div>
<div><h1>スマホの画面で見ている位置</h1><div class="phone" id="phone"><div class="note" id="note"></div><canvas id="trail"></canvas><div class="badge" id="badge"></div></div>
<div class="err" id="err"></div></div>
<script>
${createTrail.toString()}
const phone=document.getElementById("phone"),cv=document.getElementById("trail"),ctx=cv.getContext("2d"),info=document.getElementById("info"),note=document.getElementById("note"),badge=document.getElementById("badge"),err=document.getElementById("err");
const trail=createTrail(1500);
let last=null,W=0,H=0,size="",gaze=null,target=null,provisional=false;
const RED="255,45,45",BLUE="29,78,216";
// 届いた位置を少しだけなめらかにする（そのままだと細かく震えて動きが読みにくい）
function show(v){try{
 if(v.w&&v.h){const s=v.w+"x"+v.h;if(s!==size){size=s;H=520;W=Math.round(H*v.w/v.h);phone.style.width=W+"px";phone.style.height=H+"px";const r=devicePixelRatio||1;cv.width=W*r;cv.height=H*r;cv.style.width=W+"px";cv.style.height=H+"px";ctx.setTransform(r,0,0,r,0,0);trail.clear();gaze=null;}
  const k=W/v.w;
  if(v.x!=null&&v.y!=null){const p={x:v.x*k,y:v.y*k};gaze=gaze?{x:gaze.x+0.5*(p.x-gaze.x),y:gaze.y+0.5*(p.y-gaze.y)}:p;trail.push(gaze,performance.now());}
  else{gaze=null;trail.push(null,performance.now());}
  target=v.target?{x:v.target.x*k,y:v.target.y*k}:null;
  provisional=!!v.provisional;
  badge.style.display=provisional?"block":"none";badge.textContent="前回の学習結果で表示中（仮）";
  note.textContent=v.x!=null?"":!v.calibrated&&!v.provisional?"キャリブレーションが一度終わると、ここに見ている位置が出ます（次からは撮っている間も出ます）":v.dist==null?"顔が見つかりません":"視線が取れていません（まばたき中など）";
  err.textContent=gaze&&target?"点とのズレ：約"+Math.round(Math.hypot(gaze.x-target.x,gaze.y-target.y)/k)+"px（スマホの画面上）":"";}
 last=v;
 const age=v.t?Math.round((Date.now()-v.t)/1000):null;
 info.innerHTML=v.t?[(v.calibrated?"キャリブレーション済み":v.provisional?"キャリブレーション中（前回の学習結果で表示）":"キャリブレーション前"),v.model?("モデル："+v.model):"",v.dist?("顔まで約"+Math.round(v.dist)+"cm"):"",v.eye?("使っている目："+v.eye):"",v.blink?"まばたき中":"",v.corrections?("自動補正：タップ "+v.corrections.tap+"・動く点 "+v.corrections.pursuit+"・読み始め "+v.corrections.start):"",age>2?("（"+age+"秒前の情報）"):""].filter(Boolean).join("<br>"):"iPhone のアプリで「開く」を押すと表示されます";
}catch{}}
function draw(){
 requestAnimationFrame(draw);
 if(!W)return;
 ctx.clearRect(0,0,W,H);
 if(target){ctx.strokeStyle="rgb("+BLUE+")";ctx.lineWidth=3;ctx.beginPath();ctx.arc(target.x,target.y,12,0,Math.PI*2);ctx.stroke();ctx.fillStyle="rgb("+BLUE+")";ctx.beginPath();ctx.arc(target.x,target.y,4,0,Math.PI*2);ctx.fill();
  if(gaze){ctx.setLineDash([5,5]);ctx.lineWidth=1.5;ctx.beginPath();ctx.moveTo(target.x,target.y);ctx.lineTo(gaze.x,gaze.y);ctx.stroke();ctx.setLineDash([]);}}
 ctx.lineCap="round";ctx.lineJoin="round";
 for(const seg of trail.segments(performance.now())){for(let i=1;i<seg.length;i++){const a=seg[i].a;ctx.strokeStyle="rgba("+RED+","+(0.1+0.8*a)+")";ctx.lineWidth=1+4*a;ctx.beginPath();ctx.moveTo(seg[i-1].x,seg[i-1].y);ctx.lineTo(seg[i].x,seg[i].y);ctx.stroke();}}
 if(gaze){ctx.fillStyle="rgba("+RED+",.35)";ctx.strokeStyle="rgb("+RED+")";ctx.lineWidth=2;if(provisional)ctx.setLineDash([4,3]);ctx.beginPath();ctx.arc(gaze.x,gaze.y,11,0,Math.PI*2);ctx.fill();ctx.stroke();ctx.setLineDash([]);}
}
draw();
const ev=new EventSource("/api/events");ev.onmessage=(e)=>show(JSON.parse(e.data));
</script></body></html>`;
