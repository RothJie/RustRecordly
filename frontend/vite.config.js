import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";

// Tauri 期望固定端口，失败直接报错而不是挑一个别的端口
export default defineConfig({
  plugins: [vue()],
  // WebView2（Chromium 110+）支持顶层 await 等新特性
  build: {
    target: "chrome110",
  },
  // vite 会在打包时内联这些环境变量，避免泄漏
  envPrefix: ["VITE_", "TAURI_ENV_"],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    watch: {
      ignored: ["**/src-tauri/**"],
    },
  },
});
