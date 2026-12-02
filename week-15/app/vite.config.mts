import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Неделя 15: кнопка «Демо-кошелёк» в `yarn dev`. Ключ (только devnet) читается из файла вне проекта
 * и отдаётся только самой странице. apply: "serve" — в сборку `yarn build` это не попадает.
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
  // web3.js и anchor местами обращаются к `global` (как в Node)
  define: { global: "globalThis" },
  server: { port: 5173, strictPort: true },
  build: { chunkSizeWarningLimit: 1000 }, // web3.js + anchor весят ~630 КБ, это нормально
});
