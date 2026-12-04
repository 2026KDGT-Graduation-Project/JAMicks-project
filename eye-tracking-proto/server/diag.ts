// iPhone から自動で届く診断データ・読んだ結果を、このMacの diagnostics/ に保存する受け口。
// トンネル経由で外からも届くので、決まった形・大きさのデータだけ受け付け、ファイル名はこちらで決める。
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";

export const MAX_BYTES = 5 * 1024 * 1024;
const KINDS = ["calibration", "reading", "partial"] as const;
type Kind = (typeof KINDS)[number];

export const validatePayload = (body: unknown): { ok: true; kind: Kind; data: unknown } | { ok: false } => {
  if (!body || typeof body !== "object") return { ok: false };
  const { kind, data } = body as { kind?: unknown; data?: unknown };
  if (!KINDS.includes(kind as Kind) || data === undefined || data === null || typeof data !== "object") return { ok: false };
  return { ok: true, kind: kind as Kind, data };
};

const pad = (n: number) => String(n).padStart(2, "0");
export const diagFileName = (kind: Kind, d: Date, rand = Math.random().toString(36).slice(2, 6)) =>
  `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}-${kind}-${rand.replace(/[^a-z0-9]/gi, "")}.json`;

/** POST /api/diag を受けて保存する（Vite の開発サーバー・プレビューサーバー共通） */
export const diagHandler = (dir: string) => (req: IncomingMessage, res: ServerResponse, next: () => void) => {
  if (req.url !== "/api/diag" || req.method !== "POST") return next();
  const chunks: Buffer[] = [];
  let size = 0;
  const reply = (status: number, body: object) => {
    res.statusCode = status;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(body));
  };
  req.on("data", (c: Buffer) => {
    size += c.length;
    if (size > MAX_BYTES) {
      reply(413, { ok: false, error: "too large" });
      req.destroy();
    } else chunks.push(c);
  });
  req.on("end", () => {
    if (res.writableEnded) return;
    try {
      const v = validatePayload(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      if (!v.ok) return reply(400, { ok: false, error: "bad payload" });
      mkdirSync(dir, { recursive: true });
      const file = diagFileName(v.kind, new Date());
      writeFileSync(join(dir, file), JSON.stringify(v.data, null, 1));
      reply(200, { ok: true, file });
    } catch {
      reply(400, { ok: false, error: "bad json" });
    }
  });
};
