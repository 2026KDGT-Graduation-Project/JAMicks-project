// iPhone の学習データ・学習結果（数値だけ）を、この Mac の diagnostics/backup/ にも置いておく。
// アプリを消したり、iPhone 側の保存が消えたりしても、次に開いたとき Mac から戻せるようにするため。
// 名前は決まったものだけ。中身は JSON であることだけ確かめて、そのまま上書きする（書きかけで壊れないよう一時ファイル→置き換え）
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";

const MAX_BYTES = 8 * 1024 * 1024;
const NAME = /^eye-proto(\.arkit)?\.(model|samples(\.(right|left))?)$/;
export const isBackupName = (n: string) => NAME.test(n);

export const backupHandler = (dir: string) => (req: IncomingMessage, res: ServerResponse, next: () => void) => {
  const m = req.url?.split("?")[0].match(/^\/api\/backup\/([^/]+)$/);
  if (!m) return next();
  const reply = (status: number, body: string, type = "application/json") => {
    res.statusCode = status;
    res.setHeader("content-type", type);
    res.setHeader("cache-control", "no-store");
    res.end(body);
  };
  const name = decodeURIComponent(m[1]);
  if (!isBackupName(name)) return reply(400, '{"ok":false}');
  const file = join(dir, `${name}.json`);
  if (req.method === "GET") {
    try {
      return reply(200, readFileSync(file, "utf8"));
    } catch {
      return reply(404, '{"ok":false}');
    }
  }
  if (req.method !== "POST") return next();
  const chunks: Buffer[] = [];
  let size = 0;
  req.on("data", (c: Buffer) => {
    size += c.length;
    if (size > MAX_BYTES) {
      reply(413, '{"ok":false}');
      req.destroy();
    } else chunks.push(c);
  });
  req.on("end", () => {
    if (res.writableEnded) return;
    const text = Buffer.concat(chunks).toString("utf8");
    try {
      JSON.parse(text);
    } catch {
      return reply(400, '{"ok":false}');
    }
    mkdirSync(dir, { recursive: true });
    writeFileSync(`${file}.tmp`, text);
    renameSync(`${file}.tmp`, file);
    reply(200, '{"ok":true}');
  });
};
