import { spawn } from "node:child_process";
import { configureHtml } from "./timezone.mjs";
const api = spawn(process.execPath, ["--watch", "server/main.mjs"], {
  stdio: "inherit",
  env: {
    ...process.env,
    PORT: "3121",
    BIND: "127.0.0.1",
    DATA_MODE: process.env.DATA_MODE || "demo",
  },
});
const { createServer } = await import("vite");
const web = await createServer({
  plugins: [{ name: "listening-timezone", transformIndexHtml: configureHtml }],
  server: {
    port: 3120,
    strictPort: true,
    proxy: { "/api": { target: "http://127.0.0.1:3121", changeOrigin: false } },
  },
});
await web.listen();
web.printUrls();
process.on("exit", () => api.kill());
