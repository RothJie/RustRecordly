import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  plugins: [vue()],
  // 相对路径：构建产物可直接双击 dist/index.html 打开，也便于 Tauri 加载本地资源
  base: './',
  server: {
    port: 5188,
    strictPort: false,
  },
})
