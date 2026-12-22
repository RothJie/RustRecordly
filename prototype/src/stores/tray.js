import { ref, computed } from 'vue'

/**
 * 录制会话状态（应用级全局）
 *
 * 参考实现：点击【开始录制】后，主窗口最小化到系统托盘，
 * 由一个独立的置顶悬浮控制条接管录制操作。
 * 正式实现中对应 Tauri 的独立 always-on-top WebviewWindow + 托盘图标。
 *
 * 之所以放全局：录制是跨页面的持续任务 —— 用户在录制中切到编辑器，
 * 录制仍在继续，悬浮条也依然可见。
 */

// ---------------- 会话参数 ----------------
export const source = ref('screen')
export const micOn = ref(true)
export const systemAudioOn = ref(true)
export const cameraOn = ref(false)
export const countdownSeconds = ref(3)
export const fps = ref('60')
export const quality = ref('high')
export const targetCollectionId = ref('col-default')

export const SOURCE_SHORT = {
  screen: 'Screen 1',
  window: 'demo-app.exe',
  region: '区域 (800,450)',
}
export const sourceLabel = computed(() => SOURCE_SHORT[source.value] || 'Screen 1')

// ---------------- 状态机 ----------------
// idle → countdown → recording ↔ paused → stopping → done
export const recState = ref('idle')
export const elapsed = ref(0)
export const marks = ref([])

/** 托盘模式：主窗口让位，仅保留悬浮控制条 */
export const trayMode = ref(false)

/** 录制结束后登记的素材（放在全局，因为托盘模式下 RecordView 会被卸载） */
export const registeredAsset = ref(null)

let timer = null
// 浏览器里 setInterval 返回数字（Node 才返回对象），回调需单独存放
let onFinished = null

export const timeDisplay = computed(() => {
  const total = Math.floor(elapsed.value / 1000)
  const h = String(Math.floor(total / 3600)).padStart(2, '0')
  const m = String(Math.floor((total % 3600) / 60)).padStart(2, '0')
  const s = String(total % 60).padStart(2, '0')
  return `${h}:${m}:${s}`
})

export function startRecording(finished) {
  onFinished = finished || null
  if (countdownSeconds.value === 0) {
    enterRecording()
    return
  }
  recState.value = 'countdown'
  let n = countdownSeconds.value
  const tick = () => {
    if (recState.value !== 'countdown') return
    n -= 1
    if (n > 0) setTimeout(tick, 1000)
    else enterRecording()
  }
  setTimeout(tick, 1000)
}

function enterRecording() {
  recState.value = 'recording'
  elapsed.value = 0
  // 开始录制即进入托盘模式，主窗口让位给悬浮控制条
  trayMode.value = true
  timer = setInterval(() => { elapsed.value += 47 }, 47)
}

export function pauseRecording() {
  if (recState.value === 'recording') {
    recState.value = 'paused'
    clearInterval(timer)
    timer = null
  } else if (recState.value === 'paused') {
    recState.value = 'recording'
    timer = setInterval(() => { elapsed.value += 47 }, 47)
  }
}

export function stopRecording() {
  clearInterval(timer)
  timer = null
  const cb = onFinished
  onFinished = null
  recState.value = 'stopping'
  setTimeout(() => {
    recState.value = 'done'
    trayMode.value = false
    if (cb) cb()
  }, 1200)
}

export function resetRecording() {
  clearInterval(timer)
  timer = null
  recState.value = 'idle'
  elapsed.value = 0
  marks.value = []
  trayMode.value = false
  registeredAsset.value = null
}

/** 关闭全局完成通知 */
export function clearRegistered() {
  registeredAsset.value = null
}

export function addMark() {
  marks.value.push({ t: timeDisplay.value, at: elapsed.value })
}

export function cycleSource() {
  source.value = source.value === 'screen' ? 'window' : source.value === 'window' ? 'region' : 'screen'
}

export function cycleCountdown() {
  countdownSeconds.value =
    countdownSeconds.value === 3 ? 5 : countdownSeconds.value === 5 ? 10 : countdownSeconds.value === 10 ? 0 : 3
}
