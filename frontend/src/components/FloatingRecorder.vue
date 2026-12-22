<script setup>
import { ref, computed, onMounted, onBeforeUnmount } from 'vue'
import AppIcon from './AppIcon.vue'

/**
 * 录制悬浮控制条（托盘模式）
 * ------------------------------------------------------------
 * 对应《01-产品功能规格》模块 05「录制控制」：
 *   开始/暂停/恢复/停止、倒计时、录制时长、全局快捷键、
 *   隐藏录制控制面板、录制标记。
 *
 * 正式实现中这是一块独立的 always-on-top 无边框窗口（Tauri WebviewWindow），
 * 主应用缩到托盘。此处用绝对定位浮层模拟同样的交互与视觉。
 */
const props = defineProps({
  state: { type: String, default: 'idle' }, // idle | countdown | recording | paused | stopping
  elapsed: { type: Number, default: 0 },
  micOn: { type: Boolean, default: true },
  systemAudioOn: { type: Boolean, default: true },
  cameraOn: { type: Boolean, default: false },
  sourceLabel: { type: String, default: 'Screen 1' },
  countdownSeconds: { type: Number, default: 3 },
  // true = 独立 WebView 窗口：铺满窗口，用原生拖拽区移动窗口
  windowMode: { type: Boolean, default: false },
})
const emit = defineEmits([
  'toggle-record',
  'toggle-pause',
  'pick-source',
  'toggle-mic',
  'toggle-system-audio',
  'toggle-camera',
  'pick-countdown',
  'mark',
  'close',
  'open-main',
])

// ---------- 拖拽 ----------
const pos = ref({ x: 0, y: 0 })
const dragging = ref(false)
let startPointer = { x: 0, y: 0 }
let startPos = { x: 0, y: 0 }
let initialized = false

function onPointerDown(e) {
  // 独立窗口模式下由 Tauri 的 data-tauri-drag-region 处理拖拽
  if (props.windowMode) return
  // 只允许在工具条空白处拖拽，按钮区域不触发
  if (e.target.closest('button')) return
  dragging.value = true
  startPointer = { x: e.clientX, y: e.clientY }
  startPos = { ...pos.value }
  window.addEventListener('pointermove', onPointerMove)
  window.addEventListener('pointerup', onPointerUp)
}

function onPointerMove(e) {
  if (!dragging.value) return
  pos.value = {
    x: Math.max(0, Math.min(window.innerWidth - 480, startPos.x + e.clientX - startPointer.x)),
    y: Math.max(0, Math.min(window.innerHeight - 60, startPos.y + e.clientY - startPointer.y)),
  }
}

function onPointerUp() {
  dragging.value = false
  window.removeEventListener('pointermove', onPointerMove)
  window.removeEventListener('pointerup', onPointerUp)
}

onMounted(() => {
  // 初始定位：屏幕底部居中（模仿真实应用首次出现的位置）
  pos.value = { x: Math.max(0, (window.innerWidth - 460) / 2), y: window.innerHeight - 120 }
  initialized = true
})
onBeforeUnmount(() => {
  window.removeEventListener('pointermove', onPointerMove)
  window.removeEventListener('pointerup', onPointerUp)
})

// ---------- 显示状态 ----------
const timeDisplay = computed(() => {
  const total = Math.floor(props.elapsed / 1000)
  const h = String(Math.floor(total / 3600)).padStart(2, '0')
  const m = String(Math.floor((total % 3600) / 60)).padStart(2, '0')
  const s = String(total % 60).padStart(2, '0')
  return `${h}:${m}:${s}`
})

const isRecording = computed(() => props.state === 'recording')
const isPaused = computed(() => props.state === 'paused')
const isCountdown = computed(() => props.state === 'countdown')
</script>

<template>
  <div
    class="float-bar"
    :class="{ recording: isRecording, paused: isPaused, dragging, 'window-mode': windowMode }"
    :data-tauri-drag-region="windowMode ? '' : null"
    :style="!windowMode && initialized ? { left: pos.x + 'px', top: pos.y + 'px' } : {}"
    @pointerdown="onPointerDown"
  >
    <!-- 录制主按钮：开始 / 停止 -->
    <button
      class="rec-btn"
      :class="{ active: isRecording || isPaused }"
      :title="isRecording || isPaused ? '停止录制' : '开始录制'"
      @click="emit('toggle-record')"
    >
      <span class="rec-shape"></span>
    </button>

    <span class="bar-divider"></span>

    <!-- 录制源（屏幕 / 窗口 / 区域） -->
    <button class="bar-item src" title="选择录制源：屏幕 / 窗口 / 区域" @click="emit('pick-source')">
      <AppIcon name="monitor" :size="15" />
      <span class="src-label">{{ sourceLabel }}</span>
      <AppIcon name="chevronDown" :size="12" class="chev" />
    </button>

    <span class="bar-divider"></span>

    <!-- 系统音频 -->
    <button
      class="bar-item"
      :class="{ on: systemAudioOn }"
      :title="systemAudioOn ? '关闭系统音频' : '开启系统音频'"
      @click="emit('toggle-system-audio')"
    >
      <AppIcon name="volume" :size="16" />
    </button>

    <!-- 麦克风 -->
    <button
      class="bar-item"
      :class="{ on: micOn }"
      :title="micOn ? '关闭麦克风' : '开启麦克风'"
      @click="emit('toggle-mic')"
    >
      <AppIcon name="mic" :size="16" />
    </button>

    <!-- 摄像头 -->
    <button
      class="bar-item"
      :class="{ on: cameraOn }"
      :title="cameraOn ? '关闭摄像头' : '开启摄像头'"
      @click="emit('toggle-camera')"
    >
      <AppIcon name="camera" :size="16" />
    </button>

    <!-- 倒计时 -->
    <button
      class="bar-item"
      :title="`倒计时 ${countdownSeconds} 秒`"
      @click="emit('pick-countdown')"
    >
      <AppIcon name="clock" :size="16" />
    </button>

    <span class="bar-divider"></span>

    <!-- 添加标记 -->
    <button class="bar-item" title="添加标记 (M)" @click="emit('mark')">
      <AppIcon name="effects" :size="16" />
    </button>

    <!-- 计时显示 -->
    <span class="bar-time font-data" :class="{ live: isRecording, paused: isPaused }">
      {{ isCountdown ? '···' : timeDisplay }}
    </span>

    <!-- 暂停状态提示：主窗口已隐藏，托盘条必须显式表达暂停 -->
    <span v-if="isPaused" class="paused-tag font-data">PAUSED</span>

    <span class="bar-divider"></span>

    <!-- 打开主窗口 -->
    <button class="bar-item" title="打开主窗口" @click="emit('open-main')">
      <AppIcon name="layers" :size="16" />
    </button>

    <!-- 关闭并退出录制 -->
    <button class="bar-item danger" title="关闭并返回首页" @click="emit('close')">
      <AppIcon name="stop" :size="13" />
    </button>
  </div>
</template>

<style scoped>
.float-bar {
  position: fixed;
  z-index: 200;
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 7px 10px;
  border-radius: 999px;
  background: var(--surface-panel);
  border: 1px solid var(--border-color);
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.28), 0 2px 8px rgba(0, 0, 0, 0.12);
  user-select: none;
  -webkit-user-select: none;
  transition: box-shadow var(--transition), border-color var(--transition);
}
/* 独立窗口：铺满整个 WebView（窗口本身无边框），半透明背景融入系统 */
.float-bar.window-mode {
  position: static;
  width: 100%;
  height: 100%;
  border-radius: 999px;
  box-sizing: border-box;
  justify-content: space-between;
}
.float-bar.dragging {
  cursor: grabbing;
  box-shadow: 0 20px 60px rgba(0, 0, 0, 0.4);
}
.float-bar.recording {
  border-color: color-mix(in srgb, var(--color-badge) 40%, var(--border-color));
}

/* 录制主按钮 */
.rec-btn {
  width: 34px;
  height: 34px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  background: color-mix(in srgb, var(--color-badge) 14%, transparent);
  transition: all var(--transition);
  flex: 0 0 auto;
}
.rec-btn:hover { background: color-mix(in srgb, var(--color-badge) 24%, transparent); }
.rec-shape {
  width: 15px;
  height: 15px;
  border-radius: 50%;
  background: var(--color-badge);
  transition: all 180ms cubic-bezier(0.4, 0, 0.2, 1);
}
/* 录制中变为方形停止图标 */
.rec-btn.active .rec-shape {
  width: 13px;
  height: 13px;
  border-radius: 3px;
}
.rec-btn.active { background: var(--color-badge); }
.rec-btn.active:hover { filter: brightness(1.1); }
/* 暂停时按钮转为警示色，区别于录制中的红色 */
.float-bar.paused .rec-btn { background: color-mix(in srgb, var(--color-warning) 18%, transparent); }
.float-bar.paused .rec-btn .rec-shape { background: var(--color-warning); }

.bar-divider {
  width: 1px;
  height: 18px;
  background: var(--border-color);
  margin: 0 2px;
  flex: 0 0 auto;
}

.bar-item {
  height: 30px;
  min-width: 30px;
  padding: 0 6px;
  border-radius: 8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  color: var(--text-muted);
  transition: all var(--transition);
  flex: 0 0 auto;
}
.bar-item:hover { background: var(--surface-hover); color: var(--text-strong); }
.bar-item.on { color: var(--color-selected); }
.bar-item.danger:hover { background: color-mix(in srgb, var(--color-badge) 15%, transparent); color: var(--color-badge); }

.src { padding: 0 8px; }
.src-label {
  font-size: 11px;
  color: var(--text-base);
  max-width: 130px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.chev { color: var(--text-muted); flex: 0 0 auto; }

.bar-time {
  font-size: 13px;
  color: var(--text-strong);
  padding: 0 6px;
  min-width: 58px;
  text-align: center;
  flex: 0 0 auto;
}
.bar-time.live { color: var(--color-badge); }
.bar-time.paused { color: var(--color-warning); }

/* 暂停徽标 */
.paused-tag {
  font-size: 9px;
  font-weight: 700;
  letter-spacing: 0.5px;
  color: var(--color-warning);
  background: color-mix(in srgb, var(--color-warning) 16%, transparent);
  border: 1px solid color-mix(in srgb, var(--color-warning) 40%, transparent);
  padding: 2px 6px;
  border-radius: 4px;
  flex: 0 0 auto;
}

/* 暂停时整条变警示色 */
.float-bar.paused {
  border-color: color-mix(in srgb, var(--color-warning) 45%, var(--border-color));
}

@media (prefers-reduced-motion: reduce) {
  .rec-shape { transition: none; }
}
</style>
