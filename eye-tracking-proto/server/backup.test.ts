import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createServer, type Server } from "node:http";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { backupHandler, isBackupName } from "./backup";

describe("学習データ・学習結果を Mac にも保存する（アプリを消しても戻せる）", () => {
  test("決まった名前だけ受け付ける", () => {
    for (const n of ["eye-proto.model", "eye-proto.arkit.model", "eye-proto.samples", "eye-proto.arkit.samples.right", "eye-proto.samples.left"])
      expect(isBackupName(n)).toBe(true);
    for (const n of ["", "../x", "eye-proto.arkit.samples.both", "eye-proto.model/../../a", "other"]) expect(isBackupName(n)).toBe(false);
  });

  let server: Server;
  let base = "";
  const dir = mkdtempSync(join(tmpdir(), "backup-"));
  beforeAll(async () => {
    const h = backupHandler(dir);
    server = createServer((req, res) => h(req, res, () => ((res.statusCode = 404), res.end())));
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const a = server.address();
    base = `http://127.0.0.1:${typeof a === "object" && a ? a.port : 0}`;
  });
  afterAll(() => {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  });

  test("保存して取り出すと同じ中身が戻る。上書きされる", async () => {
    const put = (body: string) => fetch(`${base}/api/backup/eye-proto.arkit.model`, { method: "POST", body });
    expect((await put('{"a":1}')).status).toBe(200);
    expect((await put('{"a":2}')).status).toBe(200);
    const r = await fetch(`${base}/api/backup/eye-proto.arkit.model`);
    expect(await r.text()).toBe('{"a":2}');
    expect(readdirSync(dir).filter((f) => f.endsWith(".json"))).toEqual(["eye-proto.arkit.model.json"]);
  });
  test("まだ無いものは 404、JSON でないもの・知らない名前は 400", async () => {
    expect((await fetch(`${base}/api/backup/eye-proto.samples.left`)).status).toBe(404);
    expect((await fetch(`${base}/api/backup/eye-proto.model`, { method: "POST", body: "oops" })).status).toBe(400);
    expect((await fetch(`${base}/api/backup/evil`, { method: "POST", body: "{}" })).status).toBe(400);
  });
});
