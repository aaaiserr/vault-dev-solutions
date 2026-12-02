import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Кнопка «Демо-кошелёк» в `yarn dev`: ключ (только devnet) лежит вне проекта, его отдаёт
 * dev-сервер и только самой странице (same-origin, localhost). apply: "serve" — в `yarn build` этого нет.
 */
const demoWallet = (): Plugin => ({
  name: "demo-wallet",
  apply: "serve",
  configureServer(server) {
    server.middlewares.use("/__demo-wallet", (req, res) => {
      const file = process.env.DEMO_KEY ?? path.join(os.homedir(), ".config", "solana", "liquidity-vault-demo.json");
      const sameOrigin = req.headers["sec-fetch-site"] === "same-origin";
      const local = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host ?? "");
      if (!sameOrigin || !local || !fs.existsSync(file)) {
        res.statusCode = 404;
        return res.end();
      }
      res.setHeader("Cache-Control", "no-store");
      res.end(fs.readFileSync(file, "utf8"));
    });
  },
});

export default defineConfig({
  plugins: [react(), demoWallet()],
  define: { global: "globalThis" }, // web3.js местами ждёт `global`, как в Node
  server: { port: 5173, strictPort: true },
  build: { chunkSizeWarningLimit: 1000 },
});
