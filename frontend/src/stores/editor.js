import { ref, computed } from 'vue'
import { invoke, listen, assetUrl, isTauri } from '../api'
import { importAssetToProject, releaseAsset, fmtDuration } from './assets'
import { prepareOverlays, zoomItemsForExport } from './overlays'

/**
 * 编辑器状态：时间轴片段 + 命令式编辑 + 历史栈 + 真实导出
 *
 * - clips 数组顺序即时间轴顺序，与后端 export_video 的 concat 顺序一致
 * - trimStart/trimEnd 是「源素材」区间（秒），speed 只影响输出时长，
 *   输出时长 = (trimEnd - trimStart) / speed
 * - 每次编辑走 commit()：先压历史快照，再执行，预览/导出共享同一份 clips
 */

export const clips = ref([])
export const selectedClipId = ref(null)
export const timelineDirty = ref(false)

const MIN_SOURCE = 0.2 // 源区间最小时长（秒），保证 ffmpeg 可导出
const MAX_HISTORY = 200

export const selectedClip = computed(() => clips.value.find((c) => c.id === selectedClipId.value) || null)

/** 单个片段输出时长（时间轴秒） */
export function outputDuration(c) {
  return Math.max(0, c.trimEnd - c.trimStart) / Math.max(0.05, c.speed || 1)
}

export const totalDuration = computed(() => clips.value.reduce((s, c) => s + outputDuration(c), 0))
export const totalDurationLabel = computed(() => fmtDuration(totalDuration.value))

function newId(prefix) {
  return `${prefix}_${Date.now()}_${Math.floor(Math.random() * 1e6)}`
}

// ---------------- 历史栈 ----------------

const history = { past: [], future: [] }

function snapshot() {
  return {
    clips: JSON.parse(JSON.stringify(clips.value)),
    selectedClipId: selectedClipId.value,
  }
}

function restore(s) {
  clips.value = s.clips
  selectedClipId.value = s.selectedClipId
}

function pushHistory(snap) {
  history.past.push(snap || snapshot())
  if (history.past.length > MAX_HISTORY) history.past.shift()
  history.future.length = 0
}

export const canUndo = computed(() => history.past.length > 0)
export const canRedo = computed(() => history.future.length > 0)

export function undo() {
  if (!history.past.length) return false
  history.future.push(snapshot())
  restore(history.past.pop())
  timelineDirty.value = true
  return true
}

export function redo() {
  if (!history.future.length) return false
  history.past.push(snapshot())
  restore(history.future.pop())
  timelineDirty.value = true
  return true
}

function clearHistory() {
  history.past.length = 0
  history.future.length = 0
}

function markDirty() {
  timelineDirty.value = true
}

/** 执行一个编辑命令：成功则记录历史并标脏 */
function commit(mutator) {
  const before = snapshot()
  const r = mutator()
  if (r === false) return false
  pushHistory(before)
  markDirty()
  return r
}

// ---------------- 片段增删 ----------------

/** 从素材添加片段。recordHistory=false 用于打开项目时静默载入 */
export function addAssetClip(asset, recordHistory = true) {
  if (!asset) return null
  const existing = clips.value.find((c) => c.assetId === asset.id)
  if (existing) {
    selectedClipId.value = existing.id
    return existing
  }
  const clip = {
    id: newId('clip'),
    assetId: asset.id,
    path: asset.path,
    name: asset.name,
    duration: (asset.duration || 0) / 1000,
    width: 0,
    height: 0,
    hasAudio: false,
    thumb: asset.thumb || '',
    videoUrl: assetUrl(asset.path),
    trimStart: 0,
    trimEnd: (asset.duration || 0) / 1000,
    speed: 1,
    muted: false,
    volume: 1,
  }
  const doAdd = () => {
    clips.value.push(clip)
    selectedClipId.value = clip.id
    importAssetToProject(asset.id)
  }
  if (recordHistory) commit(doAdd)
  else doAdd()
  fillClipMeta(clip)
  return clip
}

async function fillClipMeta(clip) {
  const meta = (await invoke('probe_video', { path: clip.path }).catch(() => null)) || {
    duration: 0,
    width: 0,
    height: 0,
    has_audio: false,
  }
  clip.duration = Number(meta.duration) || clip.duration || 0
  clip.width = Number(meta.width) || 0
  clip.height = Number(meta.height) || 0
  clip.hasAudio = !!meta.has_audio
  // 用户未手动改过修剪范围时，跟随真实时长
  if (!clip.trimEnd || clip.trimEnd === clip.trimStart) clip.trimEnd = clip.duration
}

export function removeClip(id) {
  const i = clips.value.findIndex((c) => c.id === id)
  if (i < 0) return false
  return commit(() => {
    const clip = clips.value[i]
    releaseAsset(clip.assetId)
    clips.value.splice(i, 1)
    if (selectedClipId.value === id) {
      selectedClipId.value = clips.value[Math.min(i, clips.value.length - 1)]?.id || null
    }
  })
}

/** 清空时间轴（切换项目时），同时清空历史 */
export function resetClips() {
  clips.value = []
  selectedClipId.value = null
  timelineDirty.value = false
  clearHistory()
}

// ---------------- 编辑命令 ----------------

/** 裁剪片段头尾。edge: 'start' | 'end'，value 为源时间秒 */
export function trimClip(clipId, edge, value) {
  const clip = clips.value.find((c) => c.id === clipId)
  if (!clip || !Number.isFinite(value)) return false
  const v = Math.max(0, value)
  return commit(() => {
    if (edge === 'start') {
      const next = Math.min(v, clip.trimEnd - MIN_SOURCE)
      if (next < 0 || Math.abs(next - clip.trimStart) < 1e-4) return false
      clip.trimStart = next
    } else {
      const upper = clip.duration > 0 ? clip.duration : clip.trimEnd + 3600
      const next = Math.max(clip.trimStart + MIN_SOURCE, Math.min(v, upper))
      if (Math.abs(next - clip.trimEnd) < 1e-4) return false
      clip.trimEnd = next
    }
  })
}

/** 拖拽裁剪：拖动过程中实时改值（不记历史），结束后用 endTrim 提交 */
export function beginTrim() {
  return snapshot()
}
export function applyTrim(clipId, edge, value) {
  const clip = clips.value.find((c) => c.id === clipId)
  if (!clip || !Number.isFinite(value)) return
  const v = Math.max(0, value)
  if (edge === 'start') clip.trimStart = Math.min(v, clip.trimEnd - MIN_SOURCE)
  else {
    const upper = clip.duration > 0 ? clip.duration : clip.trimEnd + 3600
    clip.trimEnd = Math.max(clip.trimStart + MIN_SOURCE, Math.min(v, upper))
  }
}
export function endTrim(before) {
  if (!before) return
  const now = snapshot()
  if (JSON.stringify(before.clips) !== JSON.stringify(now.clips)) {
    pushHistory(before)
    markDirty()
  }
}

/** 变速：只改 speed，源区间不变，输出时长随之变化 */
export function changeSpeed(clipId, speed) {
  const clip = clips.value.find((c) => c.id === clipId)
  if (!clip || !Number.isFinite(speed)) return false
  const s = Math.max(0.25, Math.min(4, speed))
  if (Math.abs(s - clip.speed) < 1e-4) return false
  return commit(() => { clip.speed = s })
}

/** 片段音量（0–2） */
export function changeVolume(clipId, volume) {
  const clip = clips.value.find((c) => c.id === clipId)
  if (!clip || !Number.isFinite(volume)) return false
  const v = Math.max(0, Math.min(2, volume))
  if (Math.abs(v - (clip.volume ?? 1)) < 1e-3) return false
  return commit(() => { clip.volume = v })
}

/** 静音切换 */
export function toggleMute(clipId) {
  const clip = clips.value.find((c) => c.id === clipId)
  if (!clip) return false
  return commit(() => { clip.muted = !clip.muted })
}

/**
 * 在时间轴输出时间 timelineTime 处分割片段。
 * 输出偏移 → 源时间切点：cut = trimStart + local * speed，
 * 左右两半共享源、切点无缝，speed / muted 一致（对齐原程序 clipSplit 语义）。
 */
export function splitClipAt(clipId, timelineTime) {
  const idx = clips.value.findIndex((c) => c.id === clipId)
  if (idx < 0 || !Number.isFinite(timelineTime)) return false
  const clip = clips.value[idx]
  let offset = 0
  for (let i = 0; i < idx; i++) offset += outputDuration(clips.value[i])
  const local = timelineTime - offset // 片段内的输出偏移
  const out = outputDuration(clip)
  if (local < MIN_SOURCE || local > out - MIN_SOURCE) return false
  const cutSource = clip.trimStart + local * clip.speed
  if (cutSource <= clip.trimStart || cutSource >= clip.trimEnd) return false
  return commit(() => {
    const left = { ...clip, id: newId('clip'), trimEnd: cutSource }
    const right = { ...clip, id: newId('clip'), trimStart: cutSource }
    clips.value.splice(idx, 1, left, right)
    selectedClipId.value = right.id
  })
}

/** 移动片段顺序：dir = -1 前移 / +1 后移 */
export function moveClip(clipId, dir) {
  const i = clips.value.findIndex((c) => c.id === clipId)
  const j = i + dir
  if (i < 0 || j < 0 || j >= clips.value.length) return false
  return commit(() => {
    const tmp = clips.value[i]
    clips.value[i] = clips.value[j]
    clips.value[j] = tmp
  })
}

/** 复制片段：紧随其后插入同素材副本 */
export function duplicateClip(clipId) {
  const i = clips.value.findIndex((c) => c.id === clipId)
  if (i < 0) return false
  return commit(() => {
    const copy = { ...clips.value[i], id: newId('clip') }
    clips.value.splice(i + 1, 0, copy)
    selectedClipId.value = copy.id
  })
}

// ---------------- 时间轴序列化（项目持久化） ----------------

export function serializeTimeline() {
  return clips.value.map((c) => ({
    id: c.id, assetId: c.assetId, path: c.path, name: c.name,
    duration: c.duration, width: c.width, height: c.height,
    hasAudio: c.hasAudio, thumb: c.thumb, trimStart: c.trimStart,
    trimEnd: c.trimEnd, speed: c.speed, muted: c.muted, volume: c.volume ?? 1,
  }))
}

export function restoreTimeline(items) {
  if (!Array.isArray(items)) return
  clips.value = items.map((c) => ({ ...c, videoUrl: assetUrl(c.path) }))
  selectedClipId.value = clips.value[0]?.id || null
  timelineDirty.value = false
  clearHistory()
}

// ---------------- 导出 ----------------

const RESOLUTIONS = {
  HD: { w: 1280, h: 720 },
  FHD: { w: 1920, h: 1080 },
  QHD: { w: 2560, h: 1440 },
  '4K': { w: 3840, h: 2160 },
}

export const exportState = ref('idle') // idle | running | done
export const exportProgress = ref(0)
export const exportedPath = ref('')

let progressBound = false
async function bindProgress() {
  if (progressBound || !isTauri) return
  progressBound = true
  await listen('export-progress', (e) => {
    exportProgress.value = e.payload
  })
}

/**
 * 真实导出：pick_save_mp4 选择落盘位置 → export_video 交给 ffmpeg 合成
 */
export async function startExport(cfg) {
  if (!clips.value.length) return { ok: false, error: '时间轴为空，请先添加素材' }
  if (exportState.value === 'running') return { ok: false, error: '导出进行中' }
  if (clips.value.some((c) => !c.duration)) return { ok: false, error: '正在读取视频信息，请稍候再导出' }
  await bindProgress()

  let out = await invoke('pick_save_mp4')
  if (!out) return { ok: false, cancelled: true }

  // GIF 导出修正扩展名（保存对话框默认给 mp4）
  const isGif = cfg.fmt === 'GIF'
  if (isGif && !/\.gif$/i.test(out)) out = out.replace(/\.[^.\\/]+$/, '') + '.gif'

  let width, height
  if (cfg.size && cfg.size.w && cfg.size.h) {
    width = Math.max(2, Math.round(cfg.size.w))
    height = Math.max(2, Math.round(cfg.size.h))
  } else if (cfg.advRes === 'custom') {
    width = Math.max(2, Number(cfg.customW) || 1920)
    height = Math.max(2, Number(cfg.customH) || 1080)
  } else if (cfg.resolutionId && RESOLUTIONS[cfg.resolutionId]) {
    ({ w: width, h: height } = RESOLUTIONS[cfg.resolutionId])
  } else {
    const c = clips.value[0]
    width = c.width || 1920
    height = c.height || 1080
  }

  exportState.value = 'running'
  exportProgress.value = 0
  exportedPath.value = ''

  // 渲染字幕/标注为 PNG，交给后端 overlay 合成
  let overlays = []
  try {
    overlays = await prepareOverlays(width, height, cfg.fps || 30)
  } catch (e) {
    console.warn('[export] overlay prepare failed', e)
  }
  const zooms = zoomItemsForExport()

  const result = await invoke('export_video', {
    clips: clips.value.map((c) => ({
      id: c.id, path: c.path, name: c.name, duration: c.duration,
      trim_start: c.trimStart, trim_end: c.trimEnd,
      speed: c.speed, muted: c.muted, volume: c.volume ?? 1,
    })),
    settings: {
      width, height, fps: cfg.fps || 30,
      format: isGif ? 'gif' : 'mp4',
      background: cfg.background || '#dbe7ff',
      padding: cfg.padding || 0,
      blur: cfg.blur || 0,
      shadow: !!cfg.shadow,
      shadow_depth: cfg.shadow ? 14 : 0,
      corner_radius: cfg.cornerRadius || 0,
      background_image: cfg.backgroundImage || null,
      overlays, zooms,
      output_path: out,
    },
  }).catch((e) => ({ ok: false, error: String(e) }))

  exportState.value = result && result.ok ? 'done' : 'idle'
  if (result && result.ok) {
    exportProgress.value = 100
    exportedPath.value = result.path || out
    timelineDirty.value = false
    return { ok: true, path: exportedPath.value }
  }
  return { ok: false, error: (result && result.error) || '未知错误' }
}
