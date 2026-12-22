import { ref, computed } from 'vue'
import { invoke } from '../api'
import { registerRecording, refreshAssets, assets, fmtDuration } from './assets'

/**
 * 录制会话状态（应用级全局，真实后端版本）
 *
 * 录制由后端 ffmpeg（gdigrab）执行：start_recording 启动进程，
 * stop_recording 优雅收尾并返回视频路径。前端负责倒计时、计时与悬浮控制条。
 *
 * 注意：后端 ffmpeg 管线不支持暂停/恢复，因此没有 pause —— UI 上也不提供该操作。
 */

// ---------------- 会话参数 ----------------
export const source = ref('screen') // 仅支持全屏；window/region 预留
export const micOn = ref(localStorage.getItem('recordly:mic') !== '0')
export const systemAudioOn = ref(false) // 后端暂不支持系统回环采集
export const cameraOn = ref(false) // 后端暂不支持摄像头叠加
export const countdownSeconds = ref(3)
export const fps = ref(Number(localStorage.getItem('recordly:fps')) || 30)
export const quality = ref('standard') // 画质预设（UI 预留）
export const targetCollectionId = ref('')

export const SOURCE_SHORT = {
  screen: 'Screen 1',
  window: 'demo-app.exe',
  region: '区域 (800,450)',
}
export const sourceLabel = computed(() => SOURCE_SHORT[source.value] || 'Screen 1')

// ---------------- 状态机 ----------------
// idle → countdown → recording → stopping → done
export const recState = ref('idle')
export const elapsed = ref(0)
export const marks = ref([])

/** 托盘模式：主窗口让位，仅保留悬浮控制条 */
export const trayMode = ref(false)

/** 录制结束后登记的素材（放在全局，因为托盘模式下 RecordView 会被卸载） */
export const registeredAsset = ref(null)

/** 最近一次录制/启动的错误信息（空字符串表示无错误） */
export const lastError = ref('')

let timer = null
let startedAt = 0
let onFinished = null

export const timeDisplay = computed(() => {
  const total = Math.floor(elapsed.value / 1000)
  const h = String(Math.floor(total / 3600)).padStart(2, '0')
  const m = String(Math.floor((total % 3600) / 60)).padStart(2, '0')
  const s = String(total % 60).padStart(2, '0')
  return `${h}:${m}:${s}`
})

export function startRecording(finished) {
  if (recState.value !== 'idle' && recState.value !== 'done') return
  onFinished = finished || null
  lastError.value = ''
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

async function enterRecording() {
  recState.value = 'recording'
  elapsed.value = 0
  startedAt = Date.now()
  // 开始录制即进入托盘模式，主窗口让位给悬浮控制条
  trayMode.value = true
  timer = setInterval(() => { elapsed.value = Date.now() - startedAt }, 200)

  const ok = await invoke('start_recording', {
    fps: fps.value,
    regionEnabled: false,
    region: null,
    mic: micOn.value,
  }).catch(() => false)

  if (!ok) {
    clearInterval(timer)
    timer = null
    recState.value = 'idle'
    trayMode.value = false
    lastError.value = '无法启动录制：未找到 ffmpeg.exe（tools/ffmpeg.exe）'
  }
}

export async function stopRecording() {
  if (recState.value !== 'recording') return
  clearInterval(timer)
  timer = null
  const cb = onFinished
  onFinished = null
  recState.value = 'stopping'

  const path = await invoke('stop_recording').catch(() => null)
  const durMs = Date.now() - startedAt
  recState.value = 'done'
  trayMode.value = false

  if (path) {
    const asset = registerRecording(path, targetCollectionId.value)
    if (asset) {
      // 列表刷新后用真实素材对象回填登记信息
      await refreshAssets()
      const real = assets.value.find((a) => a.path === path)
      registeredAsset.value = real || asset
    } else {
      registeredAsset.value = null
    }
  } else {
    registeredAsset.value = null
    lastError.value = '录制已停止，但未生成视频文件'
  }

  if (cb) cb(path, durMs)
}

export function resetRecording() {
  clearInterval(timer)
  timer = null
  recState.value = 'idle'
  elapsed.value = 0
  marks.value = []
  trayMode.value = false
  registeredAsset.value = null
  lastError.value = ''
}

/** 关闭全局完成通知 */
export function clearRegistered() {
  registeredAsset.value = null
}

export function addMark() {
  marks.value.push({ t: timeDisplay.value, at: elapsed.value })
}

export function cycleSource() {
  // 当前版本仅支持全屏录制；保留循环以便悬浮条交互一致
  source.value = source.value === 'screen' ? 'window' : source.value === 'window' ? 'region' : 'screen'
}

export function cycleCountdown() {
  countdownSeconds.value =
    countdownSeconds.value === 3 ? 5 : countdownSeconds.value === 5 ? 10 : countdownSeconds.value === 10 ? 0 : 3
}

// 导出真实时长格式化，供完成通知等处使用
export { fmtDuration as formatDuration }
