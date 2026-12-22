<script setup>
/**
 * 独立悬浮录制条窗口的根组件。
 * 运行在 recorder-bar WebView 中（置顶、无边框、跳过任务栏、WDA_EXCLUDEFROMCAPTURE）。
 * 状态由主窗口通过 Tauri 事件推送；按钮操作通过事件回传主窗口执行。
 */
import { ref, onMounted, onBeforeUnmount } from 'vue'
import FloatingRecorder from './components/FloatingRecorder.vue'
import { listen, emit } from './api'
import { initTheme } from './stores/theme.js'

const state = ref('idle')
const elapsed = ref(0)
const micOn = ref(true)
const systemAudioOn = ref(false)
const cameraOn = ref(false)
const sourceLabel = ref('Screen 1')
const countdownSeconds = ref(3)

const unsubs = []

function onKeydown(e) {
  if (e.key.toLowerCase() === 'm') cmd('mark')
  else if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'r') {
    e.preventDefault()
    cmd('toggle-record')
  }
}

onMounted(async () => {
  initTheme()
  window.addEventListener('keydown', onKeydown)
  unsubs.push(await listen('recorder-bar:state', (e) => {
    const p = e.payload || {}
    if (p.state !== undefined) state.value = p.state
    if (p.elapsed !== undefined) elapsed.value = p.elapsed
    if (p.micOn !== undefined) micOn.value = p.micOn
    if (p.systemAudioOn !== undefined) systemAudioOn.value = p.systemAudioOn
    if (p.cameraOn !== undefined) cameraOn.value = p.cameraOn
    if (p.sourceLabel !== undefined) sourceLabel.value = p.sourceLabel
    if (p.countdownSeconds !== undefined) countdownSeconds.value = p.countdownSeconds
  }))
  // 就绪信号：主窗口收到后推送一次当前状态，避免首帧闪烁
  await emit('recorder-bar:ready')
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  unsubs.forEach((fn) => fn && fn())
})

function cmd(type) {
  emit('recorder-bar:command', { type })
}
</script>

<template>
  <FloatingRecorder
    window-mode
    :state="state"
    :elapsed="elapsed"
    :mic-on="micOn"
    :system-audio-on="systemAudioOn"
    :camera-on="cameraOn"
    :source-label="sourceLabel"
    :countdown-seconds="countdownSeconds"
    @toggle-record="cmd('toggle-record')"
    @toggle-mic="cmd('toggle-mic')"
    @toggle-system-audio="cmd('toggle-system-audio')"
    @toggle-camera="cmd('toggle-camera')"
    @pick-source="cmd('pick-source')"
    @pick-countdown="cmd('pick-countdown')"
    @mark="cmd('mark')"
    @open-main="cmd('open-main')"
    @close="cmd('close')"
  />
</template>

<style>
html, body, #app {
  margin: 0;
  padding: 0;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: transparent !important;
}
</style>
