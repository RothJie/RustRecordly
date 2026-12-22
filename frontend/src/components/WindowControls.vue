<script setup>
/**
 * 自定义标题栏窗口控制：最小化 / 最大化还原 / 关闭
 * 应用配置了 decorations:false，必须由前端提供这三个按钮。
 */
import { ref, onMounted, onBeforeUnmount } from 'vue'

const win = ref(null)
const maximized = ref(false)
let unlisten = null

onMounted(async () => {
  try {
    const { getCurrentWindow } = await import('@tauri-apps/api/window')
    win.value = getCurrentWindow()
    maximized.value = await win.value.isMaximized()
    unlisten = await win.value.onResized(async () => {
      maximized.value = await win.value.isMaximized()
    })
  } catch {
    // 浏览器 dev 模式：按钮保持 inert，不影响页面预览
  }
})

onBeforeUnmount(() => { if (unlisten) unlisten() })

async function minimize() {
  try { await win.value?.minimize() } catch (e) { console.warn(e) }
}
async function toggleMaximize() {
  try {
    await win.value?.toggleMaximize()
    maximized.value = await win.value.isMaximized()
  } catch (e) { console.warn(e) }
}
async function close() {
  try { await win.value?.close() } catch (e) { console.warn(e) }
}
</script>

<template>
  <div class="window-controls">
    <button class="wc-btn" title="最小化" aria-label="最小化" @click="minimize">
      <svg viewBox="0 0 12 12" width="12" height="12"><path d="M1.5 6h9" /></svg>
    </button>
    <button class="wc-btn" :title="maximized ? '还原' : '最大化'" :aria-label="maximized ? '还原' : '最大化'" @click="toggleMaximize">
      <svg v-if="!maximized" viewBox="0 0 12 12" width="12" height="12"><rect x="1.5" y="1.5" width="9" height="9" rx="0.6" /></svg>
      <svg v-else viewBox="0 0 12 12" width="12" height="12"><rect x="3" y="1.2" width="7.4" height="7.4" rx="0.6" /><path d="M8.8 8.6V10a.6.6 0 0 1-.6.6H2.2a.6.6 0 0 1-.6-.6V3.8a.6.6 0 0 1 .6-.6H4" /></svg>
    </button>
    <button class="wc-btn wc-close" title="关闭" aria-label="关闭" @click="close">
      <svg viewBox="0 0 12 12" width="12" height="12"><path d="M2 2l8 8M10 2l-8 8" /></svg>
    </button>
  </div>
</template>

<style scoped>
.window-controls {
  display: flex;
  align-items: stretch;
  height: 100%;
  flex: 0 0 auto;
}
.wc-btn {
  width: 44px;
  height: 100%;
  display: grid;
  place-items: center;
  color: var(--text-muted);
  border-radius: 0;
  transition: background 130ms ease, color 130ms ease;
}
.wc-btn:hover {
  background: var(--surface-hover);
  color: var(--text-strong);
}
.wc-btn svg {
  stroke: currentColor;
  stroke-width: 1.25;
  fill: none;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.wc-close:hover {
  background: #c42b1c;
  color: #fff;
}
</style>
