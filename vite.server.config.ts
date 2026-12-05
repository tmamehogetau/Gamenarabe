import { defineConfig } from "vite";

// サーバーを Node 用に1本へ束ねる。
// （この環境では esbuild の子プロセス起動がサンドボックスに弾かれるため、
//   Rolldown ベースの Vite ビルドを使う）
export default defineConfig({
  publicDir: false,
  build: {
    ssr: "server/index.ts",
    outDir: "server/dist",
    emptyOutDir: true,
    target: "node22",
    minify: false,
    rollupOptions: {
      external: ["ws"],
      output: { entryFileNames: "index.js" },
    },
  },
});
