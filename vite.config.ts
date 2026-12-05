import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  // 開発時は `npm run dev:server`（8150）を別に起動しておくと、
  // /ws と /api をそちらへ流してオンライン対戦も試せる。
  server: {
    proxy: {
      "/ws": { target: "ws://127.0.0.1:8150", ws: true },
      "/api": { target: "http://127.0.0.1:8150", changeOrigin: true },
    },
  },
  test: {
    environment: "node",
    globals: true,
  },
});
