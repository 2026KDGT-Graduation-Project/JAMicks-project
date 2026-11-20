import { defineConfig, type Plugin } from "vite";
import basicSsl from "@vitejs/plugin-basic-ssl";
import { fileURLToPath } from "node:url";
import { diagHandler } from "./server/diag";

// iPhone から自動で届く診断データ・読んだ結果を diagnostics/ に保存する
const diagReceiver = (): Plugin => {
  const handler = diagHandler(fileURLToPath(new URL("./diagnostics", import.meta.url)));
  return {
    name: "diag-receiver",
    configureServer: (server) => void server.middlewares.use(handler),
    configurePreviewServer: (server) => void server.middlewares.use(handler),
  };
};

export default defineConfig({
  plugins: [basicSsl(), diagReceiver()],
  // 開発用：同じ Wi-Fi の端末からも開けるよう LAN に公開
  server: { host: true, port: 5179, strictPort: true },
  // iPhone 確認用：ビルド済みのファイルだけを Cloudflare の一時 URL 経由で公開する（npm run phone）
  preview: { host: "127.0.0.1", port: 4179, strictPort: true, allowedHosts: [".trycloudflare.com"] },
});
