<script setup>
import { ref, computed, watch, nextTick, onMounted, onUnmounted } from 'vue'
import AppIcon from '../components/AppIcon.vue'
import AssetLibrary from '../components/AssetLibrary.vue'
import { currentProject, saveCurrentTimeline } from '../stores/project.js'
import { assets as libraryAssets, ASSET_KINDS, fmtDuration } from '../stores/assets.js'
import { invoke, assetUrl } from '../api'
import {
  clips, selectedClipId, selectedClip, totalDuration, totalDurationLabel, timelineDirty,
  outputDuration, addAssetClip, removeClip, resetClips, startExport, exportState, exportProgress, exportedPath,
  canUndo, canRedo, undo, redo, trimClip, beginTrim, applyTrim, endTrim,
  changeSpeed, changeVolume, toggleMute, splitClipAt, moveClip, duplicateClip,
} from '../stores/editor.js'
import {
  captions, annotations, zooms, selectedOverlayId,
  addCaption, addAnnotation, addZoom, findOverlay, removeOverlay,
  resetOverlays, renderPreview, serializeOverlays, restoreOverlays,
} from '../stores/overlays.js'

const emit = defineEmits(['navigate'])

const leftTab = ref('media')
const zoom = ref(100)
const previewScale = ref(100)

/** 全屏预览：进入浏览器全屏（Tauri WebView 内生效） */
function toggleFullscreen() {
  const el = document.querySelector('.canvas-video')
  if (!el) return
  if (document.fullscreenElement) document.exitFullscreen?.()
  else el.requestFullscreen?.().catch(() => {})
}

// 素材库弹层开关；时间轴片段即真实录像
const showLibrary = ref(false)
const projectAssets = computed(() => clips.value)

function openLibrary() { showLibrary.value = true }
function onImported(ids) {
  showLibrary.value = false
  // ids 为素材 id（= 录像文件路径），逐个加入时间轴
  for (const id of ids) {
    const a = libraryAssets.value.find((x) => x.id === id)
    if (a) addAssetClip(a)
  }
}

// 当前打开的项目名；未创建/未打开时回落
const projectName = computed(() => currentProject.value?.name || '未命名项目')
const isDirty = computed(() => (currentProject.value?.dirty ?? false) || timelineDirty.value)

const leftTabs = [
  { id: 'media', icon: 'layers', label: '素材' },
  { id: 'caption', icon: 'text', label: '字幕' },
  { id: 'annotation', icon: 'effects', label: '标注' },
  { id: 'effect', icon: 'zoomIn', label: '效果' },
]

// ---------------- 图层编辑（字幕 / 标注 / 缩放） ----------------
const previewCanvas = ref(null)

/** 在预览 canvas 上绘制当前时刻的字幕/标注（与导出同一套渲染逻辑） */
function redrawOverlays() {
  const c = previewCanvas.value
  if (!c) return
  const ctx = c.getContext('2d')
  renderPreview(ctx, c.width, c.height, currentTime.value)
}

// 播放头变化 / 图层变化时重绘
watch(currentTime, () => { nextTick(redrawOverlays) })
watch([captions, annotations], () => { nextTick(redrawOverlays) }, { deep: true })

/** 新增图层时把播放头设为合理默认值 */
function createCaption() {
  const start = Math.min(currentTime.value, Math.max(0, totalDuration.value - 1))
  const c = addCaption({ start, end: Math.min(totalDuration.value || start + 2, start + 2) })
  selectedClipId.value = null
  return c
}
function createAnnotation(type) {
  const start = Math.min(currentTime.value, Math.max(0, totalDuration.value - 1))
  addAnnotation({ type, start, end: Math.min(totalDuration.value || start + 3, start + 3) })
  selectedClipId.value = null
}
function createZoom() {
  const start = Math.min(currentTime.value, Math.max(0, totalDuration.value - 1))
  addZoom({ start, end: Math.min(totalDuration.value || start + 2, start + 2) })
  selectedClipId.value = null
}

/** 选中图层（字幕/标注/缩放） */
function selectOverlay(id) {
  selectedOverlayId.value = id
  selectedClipId.value = null
  const o = findOverlay(id)
  if (o) currentTime.value = o.start
}
function deleteSelectedOverlay() {
  if (selectedOverlayId.value) removeOverlay(selectedOverlayId.value)
}

/** 导入 SRT / VTT 字幕（浏览器文件选择 + 解析） */
async function importSubtitles(event) {
  const file = event.target.files?.[0]
  if (!file) return
  const text = await file.text()
  const parsed = parseSubtitle(text)
  captions.value = []
  for (const cue of parsed) addCaption({ text: cue.text, start: cue.start, end: cue.end })
  event.target.value = ''
}

function parseSubtitle(text) {
  const cues = []
  const blocks = text.replace(/\r/g, '').split(/\n\s*\n/)
  for (const block of blocks) {
    const lines = block.split('\n').filter((l) => l.trim())
    if (!lines.length) continue
    // VTT 头 / 序号
    let idx = 0
    if (/^\d+$/.test(lines[0].trim()) || lines[0].trim() === 'WEBVTT') idx = 1
    const timeLine = lines[idx]
    if (!timeLine) continue
    const m = timeLine.match(/(\d{1,2}:\d{2}:\d{2}[.,]\d+|\d{1,2}:\d{2}[.,]\d+)\s*-->\s*(\d{1,2}:\d{2}:\d{2}[.,]\d+|\d{1,2}:\d{2}[.,]\d+)/)
    if (!m) continue
    const toSec = (s) => {
      const [h, mi, rest] = s.includes(':') && s.split(':').length === 3
        ? s.split(':') : ['0', ...s.split(':')]
      return Number(h) * 3600 + Number(mi) * 60 + Number(String(rest).replace(',', '.'))
    }
    const body = lines.slice(idx + 1).join('\n').trim()
    if (body) cues.push({ start: toSec(m[1]), end: toSec(m[2]), text: body })
  }
  return cues
}

function exportSubtitles(fmt) {
  if (!captions.value.length) return
  const fmtTime = (sec, vtt) => {
    const h = Math.floor(sec / 3600)
    const m = Math.floor((sec % 3600) / 60)
    const s = Math.floor(sec % 60)
    const ms = Math.floor((sec % 1) * 1000)
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}${vtt ? '.' : ','}${String(ms).padStart(3, '0')}`
  }
  const vtt = fmt === 'vtt'
  let out = vtt ? 'WEBVTT\n\n' : ''
  captions.value.forEach((c, i) => {
    out += `${vtt ? '' : (i + 1) + '\n'}${fmtTime(c.start, vtt)} --> ${fmtTime(c.end, vtt)}\n${c.text}\n\n`
  })
  const blob = new Blob([out], { type: 'text/plain;charset=utf-8' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `subtitles.${fmt}`
  a.click()
  URL.revokeObjectURL(a.href)
}

/** 项目文件：导出/导入 .recordly（JSON，含素材引用与全部图层） */
function exportProjectFile() {
  const data = {
    format: 'recordly-rust', version: 1,
    project: { name: projectName.value, ratio: currentProject.value?.ratio || '16:9' },
    timeline: JSON.parse(JSON.stringify(clips.value.map((c) => ({
      ...c, videoUrl: undefined,
    })))),
    overlays: serializeOverlays(),
    publish: { fmt: fmt.value, resolution: resolution.value, fps: fps.value },
  }
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = (projectName.value.replace(/[\\/:*?"<>|]/g, '_') || 'Untitled') + '.recordly'
  a.click()
  URL.revokeObjectURL(a.href)
}

async function importProjectFile(event) {
  const file = event.target.files?.[0]
  if (!file) return
  try {
    const data = JSON.parse(await file.text())
    if (data.format !== 'recordly-rust') throw new Error('不是有效的 Recordly 项目文件')
    resetClips()
    // 校验素材路径存在性由后端 probe 时处理；这里直接恢复引用
    for (const c of (data.timeline || [])) {
      clips.value.push({ ...c, videoUrl: assetUrl(c.path) })
    }
    if (clips.value.length) selectedClipId.value = clips.value[0].id
    restoreOverlays(data.overlays)
    if (data.publish) {
      if (data.publish.fmt) fmt.value = data.publish.fmt
      if (data.publish.resolution) resolution.value = data.publish.resolution
      if (data.publish.fps) fps.value = data.publish.fps
    }
    if (data.project?.name) {
      currentProject.value = { ...(currentProject.value || {}), name: data.project.name }
    }
  } catch (e) {
    pubError.value = '导入失败：' + (e?.message || String(e))
  }
  event.target.value = ''
}

// 当前选中的图层对象（字幕/标注/缩放）
const selectedOverlay = computed(() => findOverlay(selectedOverlayId.value))
const selectedOverlayKind = computed(() => {
  if (!selectedOverlay.value) return ''
  if (captions.value.includes(selectedOverlay.value)) return 'caption'
  if (annotations.value.includes(selectedOverlay.value)) return 'annotation'
  if (zooms.value.includes(selectedOverlay.value)) return 'zoom'
  return ''
})

// 修改图层时间的通用方法
function updateOverlayTime(ov, field, value) {
  const v = Number(value)
  if (!Number.isFinite(v)) return
  ov[field] = Math.max(0, v)
  if (ov.end <= ov.start) ov.end = ov.start + 0.5
}

// 标注图片上传
async function onAnnotationImage(event, ann) {
  const file = event.target.files?.[0]
  if (!file) return
  // 通过后端复制图片到缓存目录并返回路径
  const path = await invoke('save_annotation_image', {
    name: `${Date.now()}_${file.name}`,
    dataUrl: await new Promise((res) => {
      const r = new FileReader()
      r.onload = () => res(r.result)
      r.readAsDataURL(file)
    }),
  }).catch(() => null)
  if (path) ann.imagePath = path
  event.target.value = ''
}

// ---------------- 时间轴（真实片段，按时长比例布局） ----------------
const timelineTotal = computed(() => Math.max(totalDuration.value, 1))

const timelineClips = computed(() => {
  let acc = 0
  return clips.value.map((c) => {
    const dur = outputDuration(c)
    const item = {
      id: c.id,
      label: c.name,
      start: (acc / timelineTotal.value) * 100,
      width: Math.max(1, (dur / timelineTotal.value) * 100),
      color: 'var(--track-video)',
      offset: acc,
      dur,
    }
    acc += dur
    return item
  })
})

const tracks = computed(() => [
  { id: 'v1', kind: 'video', name: '视频 1', locked: false, muted: false, visible: true, clips: timelineClips.value },
])

// ---------------- 预览（真实视频，跨片段连续播放，遵守裁剪区间） ----------------
const videoEl = ref(null)
const playing = ref(false)
const currentTime = ref(0)

// 当前播放头落在哪个片段（按输出时间）
const activeTimelineClip = computed(() => {
  let acc = 0
  for (const item of timelineClips.value) {
    const c = clips.value.find((x) => x.id === item.id)
    if (!c) continue
    if (currentTime.value >= acc && currentTime.value < acc + item.dur) {
      return { item, clip: c, local: currentTime.value - acc }
    }
    acc += item.dur
  }
  // 播放头落在末尾：钳制到最后一个片段末端
  const last = timelineClips.value[timelineClips.value.length - 1]
  if (last) {
    const c = clips.value.find((x) => x.id === last.id)
    if (c) return { item: last, clip: c, local: Math.max(0, last.dur - 0.001) }
  }
  return null
})

const previewSrc = computed(() => activeTimelineClip.value?.clip?.videoUrl || '')
const playheadPct = computed(() => Math.min(100, (currentTime.value / timelineTotal.value) * 100))

const timeDisplay = computed(() => {
  const totalSec = Math.floor(currentTime.value)
  const m = String(Math.floor(totalSec / 60)).padStart(2, '0')
  const s = String(totalSec % 60).padStart(2, '0')
  return `00:${m}:${s}`
})

/** 把播放头位置换算成源视频时间并seek，速度用 playbackRate 表达（预览与导出一致） */
function applyClipStart() {
  const v = videoEl.value
  const info = activeTimelineClip.value
  if (!v || !info) return
  try { v.playbackRate = Math.max(0.25, Math.min(4, info.clip.speed || 1)) } catch { /* ignore */ }
  const local = Math.max(0, Math.min(info.item.dur - 0.01, info.local || 0))
  const srcTime = info.clip.trimStart + local * info.clip.speed
  try { v.currentTime = srcTime } catch { /* 元数据未就绪，loadedmetadata 时重试 */ }
}

function onLoadedMetadata() { applyClipStart() }

function togglePlay() {
  const v = videoEl.value
  if (!v || !previewSrc.value) return
  if (playing.value) {
    v.pause()
  } else {
    if (currentTime.value >= totalDuration.value - 0.01) seekToTime(0)
    applyClipStart()
    v.play().catch(() => {})
    playing.value = true
  }
}

function onVideoPlay() { playing.value = true }
function onVideoPause() { playing.value = false }

/** 到达当前片段裁剪尾 → 自动切到下一片段继续播放 */
function advanceToNext() {
  const idx = timelineClips.value.findIndex((x) => x.id === activeTimelineClip.value?.item?.id)
  const next = timelineClips.value[idx + 1]
  const v = videoEl.value
  if (next) {
    currentTime.value = next.offset
    selectedClipId.value = next.id
  } else {
    playing.value = false
    if (v) v.pause()
    currentTime.value = totalDuration.value
  }
}

function onVideoTime() {
  const v = videoEl.value
  const info = activeTimelineClip.value
  if (!v || !info) return
  const srcTime = v.currentTime
  // 到达该片段源区间的出点 → 前进到下一片段
  if (srcTime >= info.clip.trimEnd - 0.04) { advanceToNext(); return }
  const local = Math.max(0, (srcTime - info.clip.trimStart) / Math.max(0.05, info.clip.speed))
  currentTime.value = Math.min(info.item.offset + local, info.item.offset + info.item.dur)
}
function onVideoEnd() { advanceToNext() }

function selectClip(id) { selectedClipId.value = id }

function seekToTime(t) {
  currentTime.value = Math.max(0, Math.min(totalDuration.value, t))
  applyClipStart()
}

function seek(e) {
  const rect = e.currentTarget.getBoundingClientRect()
  const pct = Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100))
  seekToTime((pct / 100) * timelineTotal.value)
}

// 切换选中片段时播放头跳到该片段起点
watch(selectedClipId, (id) => {
  const item = timelineClips.value.find((x) => x.id === id)
  if (!item) return
  currentTime.value = item.offset
  nextTick(applyClipStart)
})

// 片段列表变化后重新对齐播放器位置
watch(timelineClips, () => { nextTick(applyClipStart) })

// ---------------- 编辑操作（按钮 / 快捷键） ----------------
function doSplit() {
  const info = activeTimelineClip.value
  if (!info) return
  splitClipAt(info.clip.id, currentTime.value)
}
function doUndo() { undo() }
function doRedo() { redo() }
function doDelete() { if (selectedClipId.value) removeClip(selectedClipId.value) }
function doDuplicate() { if (selectedClipId.value) duplicateClip(selectedClipId.value) }
function doMove(dir) { if (selectedClipId.value) moveClip(selectedClipId.value, dir) }
function doMute() { if (selectedClipId.value) toggleMute(selectedClipId.value) }

// 轨道开关（视频 1 轨）：可见 / 静音 / 锁定，作用于全部片段
const trackVisible = ref(true)
const trackLocked = ref(false)
function toggleTrackMute() {
  // 轨道静音：把所有片段设为静音（若已全静音则全部取消）
  const allMuted = clips.value.length > 0 && clips.value.every((c) => c.muted)
  for (const c of clips.value) {
    if (c.muted !== allMuted) toggleMute(c.id)
  }
}

function onTrimDragStart(e, item, edge) {
  e.stopPropagation()
  e.preventDefault()
  selectClip(item.id)
  const before = beginTrim()
  const startX = e.clientX
  // 每像素对应的输出秒数：用整段时间轴宽度换算
  const area = e.currentTarget.closest('.tracks-area')
  const pxPerSec = (area?.clientWidth || 800) / Math.max(0.1, timelineTotal.value)
  const onMove = (ev) => {
    // 像素 → 输出秒 → 源秒（乘以速度）
    const deltaSec = (ev.clientX - startX) / pxPerSec
    const clip = clips.value.find((c) => c.id === item.id)
    if (!clip) return
    if (edge === 'start') applyTrim(item.id, 'start', clip.trimStart + deltaSec * clip.speed)
    else applyTrim(item.id, 'end', clip.trimEnd + deltaSec * clip.speed)
  }
  const onUp = () => {
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onUp)
    endTrim(before)
  }
  window.addEventListener('pointermove', onMove)
  window.addEventListener('pointerup', onUp)
}

function onGlobalKey(e) {
  if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return
  const mod = e.ctrlKey || e.metaKey
  const k = e.key.toLowerCase()
  if (mod && k === 'z') { e.preventDefault(); e.shiftKey ? doRedo() : doUndo(); return }
  if (mod && k === 'y') { e.preventDefault(); doRedo(); return }
  if (mod && k === 's') { e.preventDefault(); saveCurrentTimeline(); return }
  if (e.code === 'Space') { e.preventDefault(); togglePlay(); return }
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); doDelete(); return }
  if (k === 's') { e.preventDefault(); doSplit(); return }
  if (k === 'd' && mod) { e.preventDefault(); doDuplicate(); return }
  if (e.key === 'ArrowLeft') { e.preventDefault(); seekToTime(currentTime.value - 1); return }
  if (e.key === 'ArrowRight') { e.preventDefault(); seekToTime(currentTime.value + 1); return }
}
onMounted(() => window.addEventListener('keydown', onGlobalKey))
onUnmounted(() => window.removeEventListener('keydown', onGlobalKey))

// ---------------- 属性面板 ----------------
const selectedClipInfo = computed(() => {
  const item = timelineClips.value.find((x) => x.id === selectedClipId.value)
  const clip = selectedClip.value
  if (!item || !clip) return null
  return { clip, track: { name: '视频 1' }, item }
})

// ---------------- 发布面板 ----------------
const showPublish = ref(false)
const publishMode = ref('device')   // 'share' 创建分享链接（本地版为模拟） | 'device' 保存到设备
const fmt = ref('MP4')              // 'MP4' | 'GIF'
const advanced = ref(true)          // 高级分辨率开关
const resolution = ref('FHD')       // HD | FHD | QHD | 4K
const fps = ref(30)                 // 24 | 30 | 60
const advRes = ref('original')      // 'original' 原始 | 'custom' 自定义
const customW = ref(1920)
const customH = ref(1080)
const encoder = ref('balanced')     // 编码预设（后端固定 veryfast/crf20，UI 预留）
const pubError = ref('')

// 背景 / 画面样式（原版「背景与摄像头画面」能力）
const bgColor = ref('#dbe7ff')
const bgImage = ref('')              // 背景图片路径（可选）
const padding = ref(0)               // 四边留白
const cornerRadius = ref(0)          // 圆角
const shadow = ref(false)            // 阴影
// 宽高比预设
const RATIOS = [
  { id: '16:9', label: '16:9', w: 16, h: 9 },
  { id: '9:16', label: '9:16', w: 9, h: 16 },
  { id: '1:1', label: '1:1', w: 1, h: 1 },
  { id: '4:3', label: '4:3', w: 4, h: 3 },
]
const ratio = ref('16:9')

async function onBgImage(event) {
  const file = event.target.files?.[0]
  if (!file) return
  const path = await invoke('save_annotation_image', {
    name: `bg_${Date.now()}_${file.name}`,
    dataUrl: await new Promise((res) => {
      const r = new FileReader()
      r.onload = () => res(r.result)
      r.readAsDataURL(file)
    }),
  }).catch(() => null)
  if (path) bgImage.value = path
  event.target.value = ''
}

/** 根据宽高比与基准宽度计算输出尺寸（覆盖预设分辨率的宽高） */
function effectiveSize() {
  const base = advRes.value === 'custom'
    ? { w: Number(customW.value) || 1920, h: Number(customH.value) || 1080 }
    : (RESOLUTIONS[resolution.value] || RESOLUTIONS.FHD)
  const r = RATIOS.find((x) => x.id === ratio.value)
  if (!r || r.id === '16:9') return { w: base.w, h: base.h }
  // 以短边为基准，套用目标比例
  if (r.w > r.h) {
    return { w: Math.round(base.w / 2) * 2, h: Math.round((base.w * r.h / r.w) / 2) * 2 }
  } else {
    return { w: Math.round((base.h * r.w / r.h) / 2) * 2, h: Math.round(base.h / 2) * 2 }
  }
}

const resolutions = [
  { id: 'HD', label: 'HD', size: '1280 × 720', advanced: false },
  { id: 'FHD', label: 'FHD', size: '1920 × 1080', advanced: false },
  { id: 'QHD', label: 'QHD', size: '2560 × 1440', advanced: true },
  { id: '4K', label: '4K', size: '3840 × 2160', advanced: true },
]
const visibleResolutions = computed(() => resolutions.filter(r => advanced.value || !r.advanced))

function togglePublish() {
  showPublish.value = !showPublish.value
  pubError.value = ''
}
function closePublish() { showPublish.value = false }
function toggleAdvanced() {
  advanced.value = !advanced.value
  if (!advanced.value && resolutions.find(r => r.id === resolution.value)?.advanced) {
    resolution.value = 'FHD'
  }
}

const publishSummary = computed(() => {
  const r = resolutions.find(x => x.id === resolution.value)
  const enc = { fast: '快速', balanced: '均衡', quality: '画质' }[encoder.value]
  const size = advRes.value === 'custom' ? `${customW.value} × ${customH.value}` : r.size
  return `${fmt.value} · ${size} · ${fps.value}fps · ${enc}`
})

/** 产物文件名 */
const outputName = computed(() => {
  const proj = (currentProject.value?.name || 'Untitled Project').replace(/[\\/:*?"<>|]/g, '_')
  const ext = fmt.value === 'GIF' ? 'gif' : 'mp4'
  return `${proj}_${resolution.value}_${fps.value}fps.${ext}`
})

async function onExportClick() {
  if (exportState.value === 'running') return
  pubError.value = ''
  if (publishMode.value === 'share') {
    // 本地优先版没有云端分享服务，这里保留模拟链接示意
    exportedPath.value = ''
    shareLink.value = 'https://record.ly/s/' + Math.random().toString(36).slice(2, 8)
    exportState.value = 'done'
    return
  }
  if (!clips.value.length) {
    pubError.value = '时间轴为空，请先从素材库添加素材'
    return
  }
  const res = await startExport({
    fmt: fmt.value,
    resolutionId: advRes.value === 'custom' ? '' : resolution.value,
    fps: fps.value,
    advRes: advRes.value,
    customW: customW.value,
    customH: customH.value,
    size: effectiveSize(),
    background: bgColor.value,
    backgroundImage: bgImage.value || null,
    padding: padding.value,
    cornerRadius: cornerRadius.value,
    shadow: shadow.value,
  })
  if (res.ok) saveCurrentTimeline()
  if (!res.ok && !res.cancelled) {
    pubError.value = res.error || '导出失败'
  }
}

const shareLink = ref('')
</script>

<template>
  <div class="editor">
    <!-- 顶部工具栏 -->
    <div class="editor-toolbar">
      <div class="toolbar-left">
        <button class="icon-btn" title="返回首页" @click="emit('navigate', 'home')">
          <AppIcon name="home" :size="17" />
        </button>
        <span class="toolbar-divider"></span>
        <button class="icon-btn" title="撤销 (Ctrl+Z)" :disabled="!canUndo" @click="doUndo"><AppIcon name="undo" :size="17" /></button>
        <button class="icon-btn" title="重做 (Ctrl+Shift+Z)" :disabled="!canRedo" @click="doRedo"><AppIcon name="redo" :size="17" /></button>
        <span class="toolbar-divider"></span>
        <button class="toolbar-project" :title="currentProject?.mediaRoot || ''">
          <span class="proj-dot"></span>
          <span class="font-heading ellipsis">{{ projectName }}</span>
          <span v-if="isDirty" class="dirty-mark">•</span>
        </button>
        <button class="icon-btn" title="保存项目时间轴 (Ctrl+S)" :disabled="!clips.length" @click="saveCurrentTimeline"><AppIcon name="save" :size="16" /></button>
        <button class="icon-btn" title="打开 .recordly 项目文件" @click="$refs.projectFileInput && $refs.projectFileInput.click()"><AppIcon name="folder" :size="16" /></button>
        <button class="icon-btn" title="导出 .recordly 项目文件" :disabled="!clips.length" @click="exportProjectFile"><AppIcon name="export" :size="16" /></button>
        <input ref="projectFileInput" type="file" accept=".recordly,.json" style="display:none" @change="importProjectFile" />
      </div>
      <div class="toolbar-right">
        <span class="autosave font-data">时长 {{ totalDurationLabel }}</span>
        <button class="btn btn-ghost btn-sm" @click="removeClip(selectedClipId)" :disabled="!selectedClip">
          <AppIcon name="scissors" :size="15" /> 删除片段
        </button>
        <div class="publish-wrap">
          <button class="btn btn-primary btn-sm" :class="{ active: showPublish }" @click="togglePublish">
            <AppIcon name="publish" :size="15" /> 发布
          </button>

          <!-- 发布面板 -->
          <transition name="pub">
            <div v-if="showPublish" class="publish-panel card">
              <div class="pub-title">发布</div>

              <!-- 发布方式 -->
              <div class="pub-modes">
                <button class="pub-mode" :class="{ active: publishMode === 'share' }" @click="publishMode = 'share'">
                  <AppIcon name="link" :size="17" />
                  <span>创建分享链接</span>
                </button>
                <button class="pub-mode" :class="{ active: publishMode === 'device' }" @click="publishMode = 'device'">
                  <AppIcon name="desktop" :size="17" />
                  <span>保存到设备</span>
                </button>
              </div>
              <div v-if="publishMode === 'share' && shareLink" class="pub-share-link">
                <AppIcon name="check" :size="13" />
                <span class="font-data ellipsis">{{ shareLink }}</span>
                <em>模拟链接</em>
              </div>

              <!-- 选项区：独立滚动，底部导出按钮固定 -->
              <div class="pub-body">
              <!-- 格式 -->
              <div class="pub-label">格式</div>
              <div class="pub-seg c2">
                <button class="seg-btn" :class="{ active: fmt === 'MP4' }" @click="fmt = 'MP4'">
                  <AppIcon name="video" :size="13" /> MP4
                </button>
                <button class="seg-btn" :class="{ active: fmt === 'GIF' }" @click="fmt = 'GIF'">
                  <AppIcon name="image" :size="13" /> GIF
                </button>
              </div>

              <!-- 分辨率 -->
              <div class="pub-label-row">
                <span class="pub-label">分辨率</span>
                <button class="adv-toggle" :class="{ on: advanced }" @click="toggleAdvanced" role="switch" :aria-checked="advanced">
                  <span class="adv-track"><span class="adv-knob"></span></span>
                  <span class="adv-text">高级</span>
                </button>
              </div>
              <div class="pub-grid">
                <button
                  v-for="r in visibleResolutions" :key="r.id"
                  class="pub-cell" :class="{ active: resolution === r.id }"
                  @click="resolution = r.id"
                >
                  <b>{{ r.label }}</b>
                  <span class="font-data">{{ r.size }}</span>
                </button>
              </div>

              <!-- 帧率 -->
              <div class="pub-label">帧率</div>
              <div class="pub-seg">
                <button v-for="f in [24, 30, 60]" :key="f" class="seg-btn" :class="{ active: fps === f }" @click="fps = f">
                  <span class="font-data">{{ f }}</span>
                </button>
              </div>

              <!-- 高级分辨率 -->
              <template v-if="advanced">
                <div class="pub-label">高级分辨率</div>
                <div class="pub-grid c2">
                  <button class="pub-cell" :class="{ active: advRes === 'original' }" @click="advRes = 'original'">
                    <b>原始</b>
                    <span class="font-data">{{ clips[0]?.width || 1920 }} × {{ clips[0]?.height || 1080 }}</span>
                  </button>
                  <button class="pub-cell" :class="{ active: advRes === 'custom' }" @click="advRes = 'custom'">
                    <b>自定义</b>
                    <span v-if="advRes !== 'custom'" class="font-data">设置宽高</span>
                    <span v-else class="custom-size">
                      <input class="input font-data" type="number" v-model.number="customW" @click.stop /> ×
                      <input class="input font-data" type="number" v-model.number="customH" @click.stop />
                    </span>
                  </button>
                </div>
              </template>

              <!-- 宽高比 -->
              <div class="pub-label">宽高比</div>
              <div class="pub-seg">
                <button v-for="r in RATIOS" :key="r.id" class="seg-btn" :class="{ active: ratio === r.id }" @click="ratio = r.id">
                  <span class="font-data">{{ r.label }}</span>
                </button>
              </div>

              <!-- 背景与画面 -->
              <div class="pub-label">背景与画面</div>
              <div class="bg-settings">
                <div class="bg-row">
                  <label>背景色</label>
                  <input class="input color-input" type="color" v-model="bgColor" :disabled="!!bgImage" />
                  <label class="tool-file">图片<input type="file" accept="image/*" @change="onBgImage" /></label>
                </div>
                <div class="bg-row" v-if="bgImage">
                  <span class="font-data bg-path ellipsis">{{ bgImage }}</span>
                  <button class="mini-action" @click="bgImage = ''">清除</button>
                </div>
                <div class="bg-row">
                  <label>留白 <span class="font-data">{{ padding }}px</span></label>
                  <input type="range" v-model.number="padding" min="0" max="160" class="zoom-range" />
                </div>
                <div class="bg-row">
                  <label>圆角 <span class="font-data">{{ cornerRadius }}px</span></label>
                  <input type="range" v-model.number="cornerRadius" min="0" max="120" class="zoom-range" />
                </div>
                <div class="bg-row">
                  <label>阴影</label>
                  <button class="switch" :class="{ on: shadow }" @click="shadow = !shadow"></button>
                </div>
              </div>

              <!-- 编码 -->
              <div class="pub-label">编码</div>
              <div class="pub-seg" :class="{ disabled: fmt === 'GIF' }">
                <button class="seg-btn" :class="{ active: encoder === 'fast' }" :disabled="fmt === 'GIF'" @click="encoder = 'fast'">快速</button>
                <button class="seg-btn" :class="{ active: encoder === 'balanced' }" :disabled="fmt === 'GIF'" @click="encoder = 'balanced'">均衡</button>
                <button class="seg-btn" :class="{ active: encoder === 'quality' }" :disabled="fmt === 'GIF'" @click="encoder = 'quality'">画质</button>
              </div>
              <div v-if="fmt === 'GIF'" class="pub-note">GIF 为动图格式，不含编码选项与音轨</div>
              <div v-if="pubError" class="pub-error">{{ pubError }}</div>
              </div>

              <!-- 导出（固定在面板底部） -->
              <div class="pub-foot">
                <button
                  class="pub-export"
                  :class="{ running: exportState === 'running' }"
                  @click="onExportClick"
                >
                  <template v-if="exportState === 'running'">
                    <span class="pub-progress-track"><span class="pub-progress" :style="{ width: exportProgress + '%' }"></span></span>
                    <span class="pub-progress-text font-data">{{ Math.round(exportProgress) }}%</span>
                  </template>
                  <template v-else>
                    <AppIcon name="upload" :size="15" />
                    <span>{{ publishMode === 'share' ? '生成链接' : '导出视频' }}</span>
                  </template>
                </button>
                <div class="pub-summary font-data">{{ outputName }}</div>
                <!-- 完成通知：产物落盘位置 -->
                <div v-if="exportedPath && exportState === 'done'" class="pub-done">
                  <span class="pd-icon"><AppIcon name="check" :size="13" /></span>
                  <span class="pd-text">
                    <span class="pd-label">已保存</span>
                    <span class="pd-path font-data selectable">{{ exportedPath }}</span>
                  </span>
                </div>
              </div>
            </div>
          </transition>
        </div>
      </div>
    </div>

    <!-- 发布面板遮罩 -->
    <div v-if="showPublish" class="pub-mask" @click="closePublish"></div>

    <!-- 上部：三栏工作区 -->
    <div class="editor-upper">
      <!-- 左面板 -->
      <aside class="left-panel">
        <div class="panel-tabs">
          <button
            v-for="t in leftTabs" :key="t.id"
            class="panel-tab" :class="{ active: leftTab === t.id }"
            @click="leftTab = t.id"
          >
            <AppIcon :name="t.icon" :size="17" />
            <span>{{ t.label }}</span>
          </button>
        </div>
        <!-- 素材：时间轴片段列表，【+】从素材集添加 -->
        <div v-show="leftTab === 'media'" class="left-content no-pad">
          <div class="left-head">
            <span class="font-data">素材库 · {{ projectAssets.length }} 已引用</span>
            <button class="icon-btn sm" title="从素材集添加素材" @click="openLibrary">
              <AppIcon name="plus" :size="15" />
            </button>
          </div>
          <div v-if="projectAssets.length" class="proj-assets">
            <div
              v-for="a in projectAssets"
              :key="a.id"
              class="asset-item"
              :class="{ selected: selectedClipId === a.id }"
              @click="selectClip(a.id)"
            >
              <span class="asset-thumb" :class="a.kind">
                <img v-if="a.thumb" :src="a.thumb" class="asset-thumb-img" alt="" @error="$event.target.style.display = 'none'" />
                <AppIcon v-else :name="ASSET_KINDS[a.kind]?.icon || 'video'" :size="16" />
              </span>
              <span class="asset-info">
                <span class="asset-name ellipsis selectable">{{ a.name }}</span>
                <span class="asset-meta font-data ellipsis selectable">{{ fmtDuration(a.duration) }}</span>
              </span>
              <button class="asset-del" title="移除片段" @click.stop="removeClip(a.id)">
                <AppIcon name="stop" :size="10" />
              </button>
            </div>
          </div>
          <div v-else class="proj-empty">
            <span>时间轴还没有素材</span>
            <em class="font-data">NO ASSET REFERENCED</em>
          </div>
          <div class="import-zone" @click="openLibrary">
            <AppIcon name="layers" :size="18" />
            <span>点击【+】从素材集选择</span>
            <span class="font-data">素材集 · 全局复用</span>
          </div>
        </div>

        <!-- 字幕面板 -->
        <div v-show="leftTab === 'caption'" class="left-content no-pad">
          <div class="left-head">
            <span class="font-data">字幕 · {{ captions.length }} 条</span>
            <button class="icon-btn sm" title="新增字幕" @click="createCaption"><AppIcon name="plus" :size="15" /></button>
          </div>
          <div class="overlay-tools">
            <label class="tool-file">导入 SRT/VTT<input type="file" accept=".srt,.vtt" @change="importSubtitles" /></label>
            <button class="tool-file" :disabled="!captions.length" @click="exportSubtitles('srt')">导出 SRT</button>
            <button class="tool-file" :disabled="!captions.length" @click="exportSubtitles('vtt')">导出 VTT</button>
          </div>
          <div class="overlay-list">
            <div
              v-for="cap in captions" :key="cap.id"
              class="overlay-item" :class="{ selected: selectedOverlayId === cap.id }"
              @click="selectOverlay(cap.id)"
            >
              <span class="ov-icon"><AppIcon name="text" :size="14" /></span>
              <span class="ov-body">
                <span class="ov-title ellipsis">{{ cap.text || '（空字幕）' }}</span>
                <span class="ov-meta font-data">{{ cap.start.toFixed(1) }}s – {{ cap.end.toFixed(1) }}s</span>
              </span>
              <button class="asset-del" @click.stop="removeOverlay(cap.id)"><AppIcon name="stop" :size="10" /></button>
            </div>
            <div v-if="!captions.length" class="proj-empty">
              <span>还没有字幕</span>
              <em class="font-data">点击 + 新增或导入 SRT/VTT</em>
            </div>
          </div>
          <div class="ov-note font-data">字幕在时间轴对应区间显示，导出时烧录进画面</div>
        </div>

        <!-- 标注面板 -->
        <div v-show="leftTab === 'annotation'" class="left-content no-pad">
          <div class="left-head">
            <span class="font-data">标注 · {{ annotations.length }} 个</span>
          </div>
          <div class="annotation-tools">
            <button class="anno-btn" @click="createAnnotation('text')" title="文字标注"><AppIcon name="text" :size="15" /><span>文字</span></button>
            <button class="anno-btn" @click="createAnnotation('arrow')" title="箭头标注"><AppIcon name="export" :size="15" /><span>箭头</span></button>
            <button class="anno-btn" @click="createAnnotation('image')" title="图片标注"><AppIcon name="image" :size="15" /><span>图片</span></button>
            <button class="anno-btn" @click="createAnnotation('blur')" title="遮挡标注"><AppIcon name="effects" :size="15" /><span>遮挡</span></button>
          </div>
          <div class="overlay-list">
            <div
              v-for="ann in annotations" :key="ann.id"
              class="overlay-item" :class="{ selected: selectedOverlayId === ann.id }"
              @click="selectOverlay(ann.id)"
            >
              <span class="ov-icon"><AppIcon :name="ann.type === 'text' ? 'text' : ann.type === 'arrow' ? 'export' : ann.type === 'image' ? 'image' : 'effects'" :size="14" /></span>
              <span class="ov-body">
                <span class="ov-title ellipsis">{{ ann.type === 'text' ? ann.text : ({arrow:'箭头',image:'图片',blur:'遮挡'}[ann.type]) }}</span>
                <span class="ov-meta font-data">{{ ann.start.toFixed(1) }}s – {{ ann.end.toFixed(1) }}s</span>
              </span>
              <button class="asset-del" @click.stop="removeOverlay(ann.id)"><AppIcon name="stop" :size="10" /></button>
            </div>
            <div v-if="!annotations.length" class="proj-empty">
              <span>还没有标注</span>
              <em class="font-data">点击上方按钮添加标注</em>
            </div>
          </div>
          <div class="ov-note font-data">选中标注后在右侧属性面板调整位置、颜色、时长</div>
        </div>

        <!-- 效果面板（缩放） -->
        <div v-show="leftTab === 'effect'" class="left-content no-pad">
          <div class="left-head">
            <span class="font-data">缩放片段 · {{ zooms.length }} 个</span>
            <button class="icon-btn sm" title="新增缩放" @click="createZoom"><AppIcon name="plus" :size="15" /></button>
          </div>
          <div class="overlay-list">
            <div
              v-for="(z, i) in zooms" :key="z.id"
              class="overlay-item" :class="{ selected: selectedOverlayId === z.id }"
              @click="selectOverlay(z.id)"
            >
              <span class="ov-icon"><AppIcon name="zoomIn" :size="14" /></span>
              <span class="ov-body">
                <span class="ov-title ellipsis">缩放 {{ i + 1 }} · {{ z.amount.toFixed(1) }}×</span>
                <span class="ov-meta font-data">{{ z.start.toFixed(1) }}s – {{ z.end.toFixed(1) }}s</span>
              </span>
              <button class="asset-del" @click.stop="removeOverlay(z.id)"><AppIcon name="stop" :size="10" /></button>
            </div>
            <div v-if="!zooms.length" class="proj-empty">
              <span>还没有缩放片段</span>
              <em class="font-data">点击 + 添加自动放大效果</em>
            </div>
          </div>
          <div class="ov-note font-data">缩放片段在导出时按区间放大画面</div>
        </div>
      </aside>

      <!-- 中央预览 -->
      <section class="center-stage">
        <div class="stage-canvas">
          <div class="canvas-video" :style="{ width: `calc(min(100%, 720px) * ${previewScale / 100})` }">
            <video
              v-if="previewSrc"
              ref="videoEl"
              class="video-real"
              :src="previewSrc"
              playsinline
              @loadedmetadata="onLoadedMetadata"
              @play="onVideoPlay"
              @pause="onVideoPause"
              @ended="onVideoEnd"
              @timeupdate="onVideoTime"
            ></video>
            <canvas
              v-if="previewSrc"
              ref="previewCanvas"
              class="video-overlay-canvas"
              width="1280" height="720"
            ></canvas>
            <div v-else class="video-empty">
              <AppIcon name="video" :size="30" />
              <span>时间轴为空 · 从左侧素材库添加片段</span>
            </div>
          </div>
        </div>
        <div class="stage-controls">
          <div class="transport">
            <button class="icon-btn" @click="videoEl && (videoEl.currentTime = 0)"><AppIcon name="stop" :size="14" /></button>
            <button class="play-btn" @click="togglePlay" :disabled="!previewSrc">
              <AppIcon :name="playing ? 'pause' : 'play'" :size="18" />
            </button>
            <span class="timecode font-data selectable">{{ timeDisplay }}</span>
            <span class="timecode-total font-data selectable">/ {{ totalDurationLabel }}</span>
          </div>
          <div class="stage-right-tools">
            <button class="icon-btn sm" title="缩小预览" @click="previewScale = Math.max(50, previewScale - 10)"><AppIcon name="zoomIn" :size="16" style="transform:rotate(180deg)" /></button>
            <span class="font-data zoom-label">{{ previewScale }}%</span>
            <button class="icon-btn sm" title="放大预览" @click="previewScale = Math.min(200, previewScale + 10)"><AppIcon name="zoomIn" :size="16" /></button>
            <button class="icon-btn sm" title="全屏预览" @click="toggleFullscreen"><AppIcon name="monitor" :size="16" /></button>
          </div>
        </div>
      </section>

      <!-- 右面板：属性检查器 -->
      <aside class="inspector">
        <div class="inspector-head">
          <span class="section-title">属性</span>
          <span class="font-data inspector-tag">{{ selectedOverlay ? selectedOverlayKind.toUpperCase() : 'CLIP' }}</span>
        </div>

        <!-- 字幕属性 -->
        <template v-if="selectedOverlayKind === 'caption' && selectedOverlay">
          <div class="inspector-clipname font-data">字幕</div>
          <div class="inspector-section">
            <div class="insp-section-title">内容</div>
            <textarea class="input ov-textarea" v-model="selectedOverlay.text" rows="3" placeholder="输入字幕文本"></textarea>
          </div>
          <div class="inspector-section">
            <div class="insp-section-title">时间</div>
            <div class="prop-grid">
              <div class="prop"><label>开始 (秒)</label><input class="input font-data" type="number" step="0.1" min="0" :value="Number(selectedOverlay.start.toFixed(2))" @change="updateOverlayTime(selectedOverlay,'start',$event.target.value)" /></div>
              <div class="prop"><label>结束 (秒)</label><input class="input font-data" type="number" step="0.1" min="0" :value="Number(selectedOverlay.end.toFixed(2))" @change="updateOverlayTime(selectedOverlay,'end',$event.target.value)" /></div>
            </div>
          </div>
          <div class="inspector-section">
            <div class="insp-section-title">样式</div>
            <div class="prop-grid">
              <div class="prop"><label>字号</label><input class="input font-data" type="number" min="12" max="120" v-model.number="selectedOverlay.style.fontSize" /></div>
              <div class="prop"><label>文字色</label><input class="input color-input" type="color" v-model="selectedOverlay.style.color" /></div>
              <div class="prop"><label>背景透明度</label><input class="input font-data" type="number" step="0.05" min="0" max="1" v-model.number="selectedOverlay.style.bgOpacity" /></div>
              <div class="prop"><label>动画</label>
                <select class="input font-data" v-model="selectedOverlay.style.animation">
                  <option value="none">无</option><option value="fade">淡入</option>
                  <option value="rise">上移</option><option value="pop">弹出</option>
                </select>
              </div>
            </div>
          </div>
          <div class="inspector-section">
            <button class="mini-action" @click="deleteSelectedOverlay">删除字幕</button>
          </div>
        </template>

        <!-- 标注属性 -->
        <template v-else-if="selectedOverlayKind === 'annotation' && selectedOverlay">
          <div class="inspector-clipname font-data">{{ ({text:'文字标注',arrow:'箭头标注',image:'图片标注',blur:'遮挡标注'}[selectedOverlay.type]) }}</div>
          <div class="inspector-section">
            <div class="insp-section-title">内容</div>
            <textarea v-if="selectedOverlay.type === 'text'" class="input ov-textarea" v-model="selectedOverlay.text" rows="2"></textarea>
            <label v-if="selectedOverlay.type === 'image'" class="tool-file block">选择图片<input type="file" accept="image/*" @change="onAnnotationImage($event, selectedOverlay)" /></label>
            <div v-if="selectedOverlay.type === 'arrow'" class="prop">
              <label>方向</label>
              <select class="input font-data" v-model="selectedOverlay.direction">
                <option value="right">右</option><option value="left">左</option>
                <option value="up">上</option><option value="down">下</option>
              </select>
            </div>
          </div>
          <div class="inspector-section">
            <div class="insp-section-title">时间</div>
            <div class="prop-grid">
              <div class="prop"><label>开始 (秒)</label><input class="input font-data" type="number" step="0.1" min="0" :value="Number(selectedOverlay.start.toFixed(2))" @change="updateOverlayTime(selectedOverlay,'start',$event.target.value)" /></div>
              <div class="prop"><label>结束 (秒)</label><input class="input font-data" type="number" step="0.1" min="0" :value="Number(selectedOverlay.end.toFixed(2))" @change="updateOverlayTime(selectedOverlay,'end',$event.target.value)" /></div>
            </div>
          </div>
          <div class="inspector-section">
            <div class="insp-section-title">位置与样式</div>
            <div class="prop-grid">
              <div class="prop"><label>X (0-1)</label><input class="input font-data" type="number" step="0.02" min="0" max="1" v-model.number="selectedOverlay.x" /></div>
              <div class="prop"><label>Y (0-1)</label><input class="input font-data" type="number" step="0.02" min="0" max="1" v-model.number="selectedOverlay.y" /></div>
              <div class="prop"><label>宽度 (0-1)</label><input class="input font-data" type="number" step="0.02" min="0.05" max="1" v-model.number="selectedOverlay.w" /></div>
              <div class="prop"><label>高度 (0-1)</label><input class="input font-data" type="number" step="0.02" min="0.02" max="1" v-model.number="selectedOverlay.h" /></div>
              <div class="prop" v-if="selectedOverlay.type !== 'image' && selectedOverlay.type !== 'blur'"><label>颜色</label><input class="input color-input" type="color" v-model="selectedOverlay.color" /></div>
              <div class="prop" v-if="selectedOverlay.type === 'text'"><label>字号</label><input class="input font-data" type="number" min="12" max="120" v-model.number="selectedOverlay.fontSize" /></div>
            </div>
            <div class="ov-note font-data" v-if="selectedOverlay.type === 'blur'">遮挡为半透明遮罩降级实现（当前 ffmpeg 未启用区域模糊滤镜）</div>
          </div>
          <div class="inspector-section">
            <button class="mini-action" @click="deleteSelectedOverlay">删除标注</button>
          </div>
        </template>

        <!-- 缩放属性 -->
        <template v-else-if="selectedOverlayKind === 'zoom' && selectedOverlay">
          <div class="inspector-clipname font-data">缩放片段</div>
          <div class="inspector-section">
            <div class="insp-section-title">时间</div>
            <div class="prop-grid">
              <div class="prop"><label>开始 (秒)</label><input class="input font-data" type="number" step="0.1" min="0" :value="Number(selectedOverlay.start.toFixed(2))" @change="updateOverlayTime(selectedOverlay,'start',$event.target.value)" /></div>
              <div class="prop"><label>结束 (秒)</label><input class="input font-data" type="number" step="0.1" min="0" :value="Number(selectedOverlay.end.toFixed(2))" @change="updateOverlayTime(selectedOverlay,'end',$event.target.value)" /></div>
            </div>
          </div>
          <div class="inspector-section">
            <div class="insp-section-title">焦点与倍数</div>
            <div class="prop-grid">
              <div class="prop"><label>焦点 X (0-1)</label><input class="input font-data" type="number" step="0.05" min="0" max="1" v-model.number="selectedOverlay.focusX" /></div>
              <div class="prop"><label>焦点 Y (0-1)</label><input class="input font-data" type="number" step="0.05" min="0" max="1" v-model.number="selectedOverlay.focusY" /></div>
              <div class="prop"><label>放大倍数</label><input class="input font-data" type="number" step="0.1" min="1.1" max="4" v-model.number="selectedOverlay.amount" /></div>
            </div>
          </div>
          <div class="inspector-section">
            <button class="mini-action" @click="deleteSelectedOverlay">删除缩放</button>
          </div>
        </template>

        <template v-else-if="selectedClipInfo">
          <div class="inspector-clipname font-data">{{ selectedClipInfo.clip.name }}</div>
          <div class="inspector-section">
            <div class="insp-section-title">时间</div>
            <div class="prop-grid">
              <div class="prop"><label>入点 (秒)</label><input class="input font-data" type="number" step="0.1" min="0" :max="selectedClipInfo.clip.duration" :value="Number(selectedClipInfo.clip.trimStart.toFixed(2))" @change="trimClip(selectedClipInfo.clip.id, 'start', Number($event.target.value))" /></div>
              <div class="prop"><label>出点 (秒)</label><input class="input font-data" type="number" step="0.1" min="0" :max="selectedClipInfo.clip.duration" :value="Number(selectedClipInfo.clip.trimEnd.toFixed(2))" @change="trimClip(selectedClipInfo.clip.id, 'end', Number($event.target.value))" /></div>
              <div class="prop"><label>速度</label><input class="input font-data" type="number" step="0.25" min="0.25" max="4" :value="selectedClipInfo.clip.speed" @change="changeSpeed(selectedClipInfo.clip.id, Number($event.target.value))" /></div>
              <div class="prop"><label>时长</label><input class="input font-data" :value="fmtDuration(outputDuration(selectedClipInfo.clip))" readonly /></div>
            </div>
            <div class="prop-actions">
              <button class="mini-action" @click="doSplit" :disabled="!selectedClip">分割</button>
              <button class="mini-action" @click="doDuplicate" :disabled="!selectedClip">复制</button>
              <button class="mini-action" :class="{ on: selectedClip?.muted }" @click="doMute" :disabled="!selectedClip">{{ selectedClip?.muted ? '取消静音' : '静音' }}</button>
            </div>
          </div>
          <div class="inspector-section">
            <div class="insp-section-title">媒体信息</div>
            <div class="prop-grid">
              <div class="prop"><label>分辨率</label><input class="input font-data" :value="`${selectedClipInfo.clip.width || '?'} × ${selectedClipInfo.clip.height || '?'}`" readonly /></div>
              <div class="prop"><label>音轨</label><input class="input font-data" :value="selectedClipInfo.clip.hasAudio ? '有' : '无'" readonly /></div>
              <div class="prop"><label>音量 (0-2)</label><input class="input font-data" type="number" step="0.05" min="0" max="2" :value="selectedClipInfo.clip.volume ?? 1" @change="changeVolume(selectedClipInfo.clip.id, Number($event.target.value))" /></div>
            </div>
          </div>
          <div class="inspector-section">
            <div class="insp-section-title">效果</div>
            <div class="effect-chip"><AppIcon name="zoomIn" :size="14" /> 自动缩放 <span class="fx-on">ON</span></div>
            <div class="effect-chip"><AppIcon name="effects" :size="14" /> 鼠标高亮 <span class="fx-on">ON</span></div>
          </div>
        </template>
        <div v-else class="inspector-empty">选择一个片段以查看属性</div>
      </aside>
    </div>

    <!-- 底部时间轴 -->
    <div class="timeline">
      <div class="timeline-toolbar">
        <div class="tl-left">
          <button class="icon-btn sm" title="在播放头处分割 (S)" :disabled="!selectedClip" @click="doSplit"><AppIcon name="scissors" :size="15" /></button>
          <button class="icon-btn sm" title="复制片段 (Ctrl+D)" :disabled="!selectedClip" @click="doDuplicate"><AppIcon name="layers" :size="15" /></button>
          <button class="icon-btn sm" title="前移片段" :disabled="!selectedClip" @click="doMove(-1)"><AppIcon name="chevronDown" :size="15" style="transform:rotate(90deg)" /></button>
          <button class="icon-btn sm" title="后移片段" :disabled="!selectedClip" @click="doMove(1)"><AppIcon name="chevronDown" :size="15" style="transform:rotate(-90deg)" /></button>
          <button class="icon-btn sm" title="静音/取消静音" :disabled="!selectedClip" @click="doMute"><AppIcon name="volume" :size="15" /></button>
          <button class="icon-btn sm" title="删除选中片段 (Delete)" :disabled="!selectedClip" @click="doDelete"><AppIcon name="stop" :size="14" /></button>
          <span class="toolbar-divider"></span>
          <button class="icon-btn sm" title="撤销 (Ctrl+Z)" :disabled="!canUndo" @click="doUndo"><AppIcon name="undo" :size="15" /></button>
          <button class="icon-btn sm" title="重做 (Ctrl+Shift+Z)" :disabled="!canRedo" @click="doRedo"><AppIcon name="redo" :size="15" /></button>
          <span class="tl-hint font-data">S 分割 · Space 播放 · Del 删除 · ←/→ 逐秒</span>
        </div>
        <div class="tl-right">
          <button class="icon-btn sm" @click="zoom = Math.max(50, zoom - 10)"><AppIcon name="zoomIn" :size="15" /></button>
          <input type="range" v-model="zoom" min="50" max="200" class="zoom-range" />
          <button class="icon-btn sm" @click="zoom = Math.min(200, zoom + 10)"><AppIcon name="plus" :size="15" /></button>
          <span class="font-data zoom-label">{{ zoom }}%</span>
        </div>
      </div>

      <div class="timeline-body">
        <div class="track-labels">
          <div class="ruler-spacer font-data">轨道</div>
          <div v-for="t in tracks" :key="t.id" class="track-label" :class="t.kind">
            <span class="track-color" style="background: var(--track-video)"></span>
            <span class="track-name">{{ t.name }}</span>
            <span class="track-toggles">
              <button class="mini-toggle" :class="{ on: trackVisible }" :title="trackVisible ? '隐藏轨道' : '显示轨道'" @click="trackVisible = !trackVisible"><AppIcon name="image" :size="12" /></button>
              <button class="mini-toggle on" title="轨道静音/取消" @click="toggleTrackMute"><AppIcon name="volume" :size="12" /></button>
              <button class="mini-toggle" :class="{ on: trackLocked }" :title="trackLocked ? '解锁轨道' : '锁定轨道'" @click="trackLocked = !trackLocked"><AppIcon name="editor" :size="12" /></button>
            </span>
          </div>
        </div>

        <div class="tracks-area" @click="seek">
          <div class="ruler">
            <span v-for="n in 9" :key="n" class="ruler-mark font-data" :style="{ left: ((n-1)*12.5 + '%') }">{{ fmtDuration((timelineTotal * (n-1) / 8)) }}</span>
          </div>
          <div class="tracks-lanes">
            <div v-for="t in tracks" :key="t.id" class="track-lane">
              <div
                v-for="c in t.clips" :key="c.id"
                class="clip" :class="{ selected: selectedClipId === c.id }"
                :style="{ left: c.start + '%', width: c.width + '%', background: c.color, opacity: trackVisible ? 1 : 0.25 }"
                @click.stop="!trackLocked && selectClip(c.id)"
              >
                <span class="clip-label selectable">{{ c.label }}</span>
                <span v-if="!trackLocked" class="clip-handle left" title="拖动裁剪入点" @pointerdown.stop.prevent="onTrimDragStart($event, c, 'start')"></span>
                <span v-if="!trackLocked" class="clip-handle right" title="拖动裁剪出点" @pointerdown.stop.prevent="onTrimDragStart($event, c, 'end')"></span>
              </div>
            </div>
            <!-- 播放头 -->
            <div class="playhead" :style="{ left: playheadPct + '%' }">
              <div class="playhead-head"></div>
              <div class="playhead-line"></div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- 素材库弹层 -->
    <transition name="dlg">
      <div v-if="showLibrary" class="lib-overlay" @click.self="showLibrary = false">
        <div class="lib-modal card">
          <div class="lib-modal-head">
            <span class="lm-icon"><AppIcon name="layers" :size="17" /></span>
            <div class="lm-text">
              <h2 class="section-title">从素材集添加素材</h2>
              <p class="lm-sub">选择素材加入时间轴，添加后仅建立项目引用，不移动源文件</p>
            </div>
            <button class="icon-btn" @click="showLibrary = false" aria-label="关闭">✕</button>
          </div>
          <div class="lib-modal-body">
            <AssetLibrary :visible="true" mode="embedded" @imported="onImported" />
          </div>
        </div>
      </div>
    </transition>
  </div>
</template>

<style scoped>
.editor { width: 100%; height: 100%; display: flex; flex-direction: column; background: var(--surface-app); }
.icon-btn { width: 30px; height: 30px; border-radius: 6px; display: grid; place-items: center; color: var(--text-muted); transition: all var(--transition); }
.icon-btn:hover { background: var(--surface-hover); color: var(--color-primary); }
.icon-btn.sm { width: 26px; height: 26px; }
.icon-btn:disabled { opacity: .4; cursor: not-allowed; }
.toolbar-project { display: flex; align-items: center; gap: 8px; margin-left: 4px; color: var(--text-strong); font-size: 14px; max-width: 300px; min-width: 0; }
.proj-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--color-primary); }
.dirty-mark { color: var(--color-warning); font-size: 18px; line-height: 0; }

/* Toolbar */
.editor-toolbar { height: 50px; flex: 0 0 50px; display: flex; align-items: center; justify-content: space-between; padding: 0 16px; background: var(--color-bg); border-bottom: 1px solid var(--border-color); }
.toolbar-left, .toolbar-right { display: flex; align-items: center; gap: 6px; }
.toolbar-divider { width: 1px; height: 18px; background: var(--border-color); margin: 0 5px; }
.autosave { font-size: 10px; color: var(--text-muted); margin-right: 6px; }

/* Upper */
.editor-upper {
  flex: 1;
  display: grid;
  grid-template-columns: clamp(168px, 15vw, 240px) minmax(0, 1fr) clamp(196px, 17vw, 268px);
  min-height: 0;
}

/* Left panel */
.left-panel { background: var(--surface-panel); border-right: 1px solid var(--border-color); display: flex; flex-direction: column; min-height: 0; }
.panel-tabs { display: flex; border-bottom: 1px solid var(--border-color); }
.panel-tab { flex: 1; display: flex; flex-direction: column; align-items: center; gap: 3px; padding: 9px 2px; font-size: 10px; color: var(--text-muted); border-bottom: 2px solid transparent; transition: all var(--transition); }
.panel-tab.active { color: var(--color-selected); border-bottom-color: var(--color-selected); background: var(--surface-hover); }
.left-content { flex: 1; overflow-y: auto; padding: 10px; display: flex; flex-direction: column; min-height: 0; }
.left-content.no-pad { padding: 0; }
.left-head { display: flex; align-items: center; justify-content: space-between; font-size: 10px; color: var(--text-muted); padding: 8px 10px; flex: 0 0 auto; }
.proj-assets { flex: 1; overflow-y: auto; padding: 0 10px; display: flex; flex-direction: column; gap: 5px; min-height: 0; }
.proj-empty { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 5px; padding: 24px 12px; color: var(--text-muted); font-size: 11px; text-align: center; }
.proj-empty em { font-size: 8px; opacity: .6; font-style: normal; }
.asset-item { display: flex; align-items: center; gap: 9px; padding: 6px; border-radius: 6px; cursor: grab; transition: background var(--transition); min-width: 0; }
.asset-item:hover { background: var(--surface-hover); }
.asset-item.selected { background: var(--surface-active); }
.asset-thumb { width: 34px; height: 30px; border-radius: 5px; display: grid; place-items: center; flex: 0 0 auto; color: #fff; background: var(--track-video); overflow: hidden; position: relative; }
.asset-thumb-img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.asset-info { display: flex; flex-direction: column; min-width: 0; flex: 1; }
.asset-name { font-size: 11px; color: var(--text-strong); }
.asset-meta { font-size: 9px; color: var(--text-muted); }
.asset-del { width: 18px; height: 18px; border-radius: 4px; display: grid; place-items: center; color: var(--text-muted); flex: 0 0 auto; }
.asset-del:hover { background: color-mix(in srgb, var(--color-badge) 14%, transparent); color: var(--color-badge); }
.import-zone { margin: 0 10px 10px; display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 14px 8px; border: 1.5px dashed var(--border-strong); border-radius: var(--radius-md); color: var(--text-muted); font-size: 10px; text-align: center; cursor: pointer; flex: 0 0 auto; transition: all var(--transition); }
.import-zone:hover { border-color: var(--color-indicator); color: var(--color-primary); }
.import-zone .font-data { font-size: 8px; opacity: .7; }

/* 素材库弹层 */
.lib-overlay { position: fixed; inset: 0; z-index: 100; background: var(--backdrop); backdrop-filter: blur(3px); display: grid; place-items: center; padding: 24px; }
.lib-modal { width: min(460px, 100%); max-height: calc(100vh - 48px); display: flex; flex-direction: column; overflow: hidden; box-shadow: 0 24px 70px rgba(0,0,0,.35); }
.lib-modal-head { display: flex; align-items: flex-start; gap: 11px; padding: 16px 18px 13px; border-bottom: 1px solid var(--border-color); }
.lm-icon { width: 32px; height: 32px; border-radius: 8px; flex: 0 0 auto; display: grid; place-items: center; background: var(--color-primary); color: var(--text-on-primary); }
.lm-text { flex: 1; min-width: 0; }
.lm-text .section-title { font-size: 17px; }
.lm-sub { font-size: 10px; color: var(--text-muted); margin-top: 3px; }
.lib-modal-head .icon-btn { color: var(--text-muted); font-size: 13px; }
.lib-modal-head .icon-btn:hover { background: var(--surface-hover); color: var(--color-danger); }
.lib-modal-body { flex: 1; min-height: 0; overflow: hidden; display: flex; }
.lib-modal-body .lib { flex: 1; min-width: 0; }
.dlg-enter-active, .dlg-leave-active { transition: opacity 180ms ease; }
.dlg-enter-active .lib-modal, .dlg-leave-active .lib-modal { transition: transform 180ms cubic-bezier(0.4,0,0.2,1); }
.dlg-enter-from, .dlg-leave-to { opacity: 0; }
.dlg-enter-from .lib-modal, .dlg-leave-to .lib-modal { transform: translateY(14px) scale(.97); }

/* Center stage */
.center-stage { display: flex; flex-direction: column; min-width: 0; background: var(--surface-app); }
.stage-canvas { flex: 1; display: grid; place-items: center; padding: clamp(12px, 1.4vw, 20px); min-height: 0; }
.canvas-video { position: relative; width: min(100%, 720px); aspect-ratio: 16/9; background: #0e1524; border-radius: 6px; overflow: hidden; box-shadow: 0 12px 40px rgba(0,0,0,.35); }
.video-real { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; background: #0e1524; }
.video-empty { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; color: #8494b0; font-size: 12px; }
.stage-controls { height: 46px; flex: 0 0 46px; display: flex; align-items: center; justify-content: space-between; padding: 0 16px; background: var(--color-bg); border-top: 1px solid var(--border-color); }
.transport, .stage-right-tools { display: flex; align-items: center; gap: 8px; }
.play-btn { width: 32px; height: 32px; border-radius: 50%; display: grid; place-items: center; background: var(--color-primary); color: var(--text-on-primary); }
.play-btn:hover { background: var(--color-selected); }
.play-btn:disabled { opacity: .4; cursor: not-allowed; }
.timecode { font-size: 16px; color: var(--text-strong); margin-left: 6px; }
.timecode-total { font-size: 12px; color: var(--text-muted); }
.zoom-label { font-size: 10px; color: var(--text-muted); }

/* Inspector */
.inspector { background: var(--surface-panel); border-left: 1px solid var(--border-color); display: flex; flex-direction: column; overflow-y: auto; }
.inspector-head { display: flex; align-items: center; justify-content: space-between; padding: 14px 15px 10px; }
.inspector-head .section-title { font-size: 16px; }
.inspector-tag { font-size: 9px; color: var(--color-primary); border: 1px solid var(--color-indicator); padding: 2px 6px; border-radius: 4px; }
.inspector-clipname { font-size: 11px; color: var(--text-muted); padding: 0 15px 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.inspector-section { padding: 12px 15px; border-top: 1px solid var(--border-color); }
.insp-section-title { font-size: 11px; font-weight: 700; color: var(--text-strong); margin-bottom: 10px; }
.prop-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 9px; }
.prop label { display: block; font-size: 9px; color: var(--text-muted); margin-bottom: 4px; }
.prop .input { padding: 6px 8px; font-size: 11px; }
.prop-actions { display: flex; gap: 5px; margin-top: 10px; }
.mini-action { flex: 1; padding: 5px 4px; border-radius: 5px; border: 1px solid var(--border-color); background: var(--surface-panel-2); color: var(--text-base); font-size: 10px; transition: all var(--transition); }
.mini-action:hover:not(:disabled) { border-color: var(--color-indicator); color: var(--color-primary); }
.mini-action.on { border-color: var(--color-indicator); color: var(--color-primary); background: var(--surface-active); }
.mini-action:disabled { opacity: .4; cursor: not-allowed; }
.effect-chip { display: flex; align-items: center; gap: 7px; padding: 8px 10px; border-radius: 6px; background: var(--surface-panel-2); border: 1px solid var(--border-color); font-size: 11px; color: var(--text-base); margin-bottom: 6px; }
.fx-on { margin-left: auto; font-family: var(--font-data); font-size: 9px; color: var(--color-success); }
.inspector-empty { padding: 30px 15px; text-align: center; color: var(--text-muted); font-size: 11px; }

/* Timeline */
.timeline { height: clamp(200px, 30vh, 280px); flex: 0 0 clamp(200px, 30vh, 280px); background: var(--surface-panel); border-top: 1px solid var(--border-color); display: flex; flex-direction: column; }
.timeline-toolbar { height: 38px; flex: 0 0 38px; display: flex; align-items: center; justify-content: space-between; padding: 0 12px; border-bottom: 1px solid var(--border-color); }
.tl-left, .tl-right { display: flex; align-items: center; gap: 4px; }
.zoom-range { width: 90px; accent-color: var(--color-selected); }
.timeline-body { flex: 1; display: flex; min-height: 0; overflow: hidden; }
.track-labels {
  width: clamp(112px, 9vw, 140px);
  flex: 0 0 clamp(112px, 9vw, 140px);
  border-right: 1px solid var(--border-color);
  background: var(--surface-panel-2);
  overflow: hidden;
  display: flex;
  flex-direction: column;
}
.ruler-spacer { height: 26px; flex: 0 0 26px; display: flex; align-items: center; padding-left: 10px; font-size: 9px; color: var(--text-muted); border-bottom: 1px solid var(--border-color); }
.track-label { flex: 1 1 0; min-height: 26px; display: flex; align-items: center; gap: 6px; padding: 0 8px; border-bottom: 1px solid var(--border-color); }
.track-color { width: 3px; height: 18px; border-radius: 2px; flex: 0 0 auto; }
.track-name { flex: 1; font-size: 10px; color: var(--text-base); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
.track-toggles { display: flex; gap: 2px; flex: 0 0 auto; }
.mini-toggle { width: 18px; height: 18px; display: grid; place-items: center; border-radius: 4px; color: var(--text-muted); opacity: .5; }
.mini-toggle.on { opacity: 1; color: var(--color-primary); }
.tracks-area {
  flex: 1;
  position: relative;
  overflow: hidden auto;
  cursor: crosshair;
  background: var(--surface-inset);
  display: flex;
  flex-direction: column;
}
.ruler { height: 26px; flex: 0 0 26px; position: relative; border-bottom: 1px solid var(--border-color); background: var(--surface-panel-2); }
.ruler-mark { position: absolute; top: 6px; font-size: 9px; color: var(--text-muted); transform: translateX(-50%); }
.ruler-mark::after { content: ''; position: absolute; left: 50%; top: 14px; width: 1px; height: 6px; background: var(--border-strong); }
.tracks-lanes { position: relative; flex: 1 1 auto; display: flex; flex-direction: column; min-height: 0; }
.track-lane { position: relative; flex: 1 1 0; min-height: 26px; border-bottom: 1px solid var(--border-color); background-image: linear-gradient(90deg, var(--grid-line) 1px, transparent 1px); background-size: 12.5% 100%; }
.clip { position: absolute; top: 3px; bottom: 3px; height: auto; border-radius: 4px; display: flex; align-items: center; padding: 0 8px; overflow: hidden; color: rgba(255,255,255,.95); cursor: pointer; border: 1.5px solid transparent; transition: box-shadow var(--transition); }
.clip.selected { border-color: #fff; box-shadow: 0 0 0 2px var(--color-selected), var(--shadow-panel); z-index: 3; }
.clip-label { font-size: 10px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; text-shadow: 0 1px 2px rgba(0,0,0,.3); }
.clip-handle { position: absolute; top: 0; width: 8px; height: 100%; background: rgba(255,255,255,.35); cursor: ew-resize; z-index: 4; transition: background var(--transition); }
.clip-handle:hover { background: #fff; }
.clip-handle.left { left: 0; border-radius: 4px 0 0 4px; } .clip-handle.right { right: 0; border-radius: 0 4px 4px 0; }
.tl-hint { font-size: 9px; color: var(--text-muted); margin-left: 8px; opacity: .75; }
.playhead { position: absolute; top: 0; bottom: 0; width: 0; z-index: 5; pointer-events: none; }
.playhead-head { width: 12px; height: 12px; background: var(--playhead-color); clip-path: polygon(0 0,100% 0,50% 100%); transform: translateX(-50%); }
.playhead-line { width: 2px; height: calc(100% - 12px); background: var(--playhead-color); transform: translateX(-1px); }

@media (max-width: 1180px) {
  .editor-upper { grid-template-columns: 168px minmax(0, 1fr) 200px; }
}

/* ---------- 发布按钮与面板 ---------- */
.publish-wrap { position: relative; display: flex; }
.publish-wrap .btn-primary.active { background: var(--color-selected); }
.pub-mask { position: fixed; inset: 0; z-index: 88; }
.publish-panel {
  position: absolute; top: calc(100% + 10px); right: 0; z-index: 90;
  width: 252px; padding: 14px 14px 0; border-radius: var(--radius-lg);
  box-shadow: 0 18px 50px rgba(0,0,0,.28), var(--shadow-panel);
  display: flex; flex-direction: column; gap: 0;
  background: var(--surface-panel);
  max-height: calc(100vh - 90px);
  overflow: hidden;
}
.pub-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  padding-right: 4px;
  margin-right: -4px;
  padding-bottom: 4px;
}
.pub-foot {
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  padding-top: 12px;
  margin-top: 12px;
  border-top: 1px solid var(--border-color);
  background: var(--surface-panel);
}
.pub-enter-active, .pub-leave-active { transition: opacity 160ms ease, transform 160ms cubic-bezier(.4,0,.2,1); }
.pub-enter-from, .pub-leave-to { opacity: 0; transform: translateY(-8px) scale(.98); }
.pub-title { font-size: 14px; font-weight: 700; color: var(--text-strong); margin-bottom: 11px; }

.pub-modes { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-bottom: 4px; }
.pub-mode {
  display: flex; flex-direction: column; align-items: center; gap: 7px;
  padding: 13px 6px 11px; border-radius: var(--radius-md);
  background: var(--surface-panel-2); border: 1.5px solid var(--border-color);
  color: var(--text-muted); font-size: 11px; transition: all var(--transition);
}
.pub-mode:hover { border-color: var(--color-indicator); color: var(--text-base); }
.pub-mode.active { background: var(--surface-hover); border-color: var(--color-selected); color: var(--color-selected); font-weight: 600; }
.pub-share-link {
  display: flex; align-items: center; gap: 6px; margin-top: 8px;
  padding: 7px 9px; border-radius: 6px; font-size: 10px;
  background: color-mix(in srgb, var(--color-success) 12%, transparent);
  color: var(--color-success);
}
.pub-share-link .font-data { flex: 1; font-size: 9px; color: var(--text-base); }
.pub-share-link em { font-style: normal; font-size: 9px; opacity: .8; flex: 0 0 auto; }

.pub-label { font-size: 11px; font-weight: 700; color: var(--text-strong); margin: 12px 0 7px; }
.pub-label-row { display: flex; align-items: center; justify-content: space-between; margin: 12px 0 7px; }
.pub-label-row .pub-label { margin: 0; }

.adv-toggle { display: flex; align-items: center; gap: 5px; cursor: pointer; }
.adv-track { width: 30px; height: 17px; border-radius: 999px; background: var(--surface-inset); border: 1px solid var(--border-color); position: relative; transition: all var(--transition); }
.adv-knob { position: absolute; top: 1.5px; left: 1.5px; width: 12px; height: 12px; border-radius: 50%; background: var(--text-muted); transition: all var(--transition); }
.adv-toggle.on .adv-track { background: var(--color-selected); border-color: var(--color-selected); }
.adv-toggle.on .adv-knob { left: calc(100% - 13.5px); background: #fff; }
.adv-text { font-size: 10px; color: var(--text-muted); }
.adv-toggle.on .adv-text { color: var(--color-selected); }

.pub-seg { display: grid; grid-template-columns: repeat(3, 1fr); gap: 7px; }
.pub-seg.c2 { grid-template-columns: repeat(2, 1fr); }
.seg-btn {
  display: flex; align-items: center; justify-content: center; gap: 5px;
  padding: 7px 4px; border-radius: var(--radius-sm); font-size: 11px;
  background: var(--surface-panel-2); border: 1.5px solid var(--border-color);
  color: var(--text-muted); transition: all var(--transition);
}
.seg-btn:hover:not(:disabled) { border-color: var(--color-indicator); color: var(--text-base); }
.seg-btn.active { background: var(--surface-hover); border-color: var(--color-selected); color: var(--color-selected); font-weight: 600; }
.seg-btn:disabled { opacity: .45; cursor: not-allowed; }
.pub-seg.disabled { opacity: .55; }

.pub-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 7px; }
.pub-cell {
  display: flex; flex-direction: column; align-items: center; gap: 2px;
  padding: 8px 4px 7px; border-radius: var(--radius-sm);
  background: var(--surface-panel-2); border: 1.5px solid var(--border-color);
  transition: all var(--transition); min-width: 0;
}
.pub-cell b { font-size: 11px; color: var(--text-strong); }
.pub-cell .font-data { font-size: 9px; color: var(--text-muted); }
.pub-cell:hover { border-color: var(--color-indicator); }
.pub-cell.active { background: var(--surface-hover); border-color: var(--color-selected); }
.pub-cell.active b, .pub-cell.active .font-data { color: var(--color-selected); }
.custom-size { display: flex; align-items: center; gap: 3px; font-size: 9px; color: var(--text-muted); }
.custom-size .input { width: 42px; padding: 2px 4px; font-size: 9px; text-align: center; }
.pub-note { margin-top: 7px; font-size: 9px; color: var(--text-muted); }
.pub-error {
  margin-top: 9px; padding: 8px 9px; border-radius: var(--radius-sm);
  font-size: 10px; color: var(--color-danger);
  background: color-mix(in srgb, var(--color-danger) 10%, transparent);
  border: 1px solid color-mix(in srgb, var(--color-danger) 26%, transparent);
}

.pub-export {
  width: 100%;
  height: 40px; border-radius: var(--radius-md);
  display: flex; align-items: center; justify-content: center; gap: 8px;
  padding: 0 14px;
  background: var(--color-primary); color: var(--text-on-primary);
  font-size: 13px; font-weight: 600; transition: all var(--transition);
  overflow: hidden; position: relative;
}
.pub-export svg { flex: 0 0 auto; display: block; margin-top: 1px; }
.pub-export > span:not(.pub-progress-track):not(.pub-progress-text) {
  flex: 0 0 auto;
  line-height: 1;
}
.pub-export:hover:not(.running) { background: var(--color-selected); }
.pub-export.running { cursor: progress; }
.pub-progress-track { flex: 1; height: 6px; margin: 0 12px; border-radius: 999px; background: rgba(255,255,255,.28); overflow: hidden; }
.pub-progress { height: 100%; border-radius: 999px; background: #fff; transition: width 120ms linear; }
.pub-progress-text { font-size: 11px; margin-right: 12px; color: #fff; flex: 0 0 auto; }
.pub-summary { margin-top: 9px; text-align: center; font-size: 9px; color: var(--text-muted); }

.pub-done {
  display: flex; align-items: center; gap: 7px;
  margin-top: 9px; padding: 8px 9px;
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--color-success) 10%, transparent);
  border: 1px solid color-mix(in srgb, var(--color-success) 26%, transparent);
}
.pd-icon { color: var(--color-success); display: grid; place-items: center; flex: 0 0 auto; }
.pd-text { flex: 1; min-width: 0; display: flex; flex-direction: column; line-height: 1.4; }
.pd-label { font-size: 9px; color: var(--color-success); }
.pd-path { font-size: 9px; color: var(--text-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* ---------- 图层编辑（字幕 / 标注 / 缩放） ---------- */
.video-overlay-canvas { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
.overlay-tools, .annotation-tools { display: flex; flex-wrap: wrap; gap: 5px; padding: 8px 10px; border-bottom: 1px solid var(--border-color); }
.tool-file { position: relative; display: inline-flex; align-items: center; justify-content: center; padding: 5px 8px; border-radius: 5px; border: 1px solid var(--border-color); background: var(--surface-panel-2); color: var(--text-base); font-size: 10px; cursor: pointer; transition: all var(--transition); white-space: nowrap; }
.tool-file:hover { border-color: var(--color-indicator); color: var(--color-primary); }
.tool-file input { position: absolute; inset: 0; opacity: 0; cursor: pointer; width: 100%; }
.tool-file.block { display: flex; width: 100%; }
.anno-btn { flex: 1 1 40%; display: flex; align-items: center; justify-content: center; gap: 5px; padding: 7px 4px; border-radius: 6px; border: 1px solid var(--border-color); background: var(--surface-panel-2); color: var(--text-base); font-size: 10px; transition: all var(--transition); }
.anno-btn:hover { border-color: var(--color-indicator); color: var(--color-primary); background: var(--surface-hover); }
.overlay-list { flex: 1; overflow-y: auto; padding: 6px 8px; display: flex; flex-direction: column; gap: 4px; min-height: 0; }
.overlay-item { display: flex; align-items: center; gap: 8px; padding: 7px 6px; border-radius: 6px; cursor: pointer; transition: background var(--transition); }
.overlay-item:hover { background: var(--surface-hover); }
.overlay-item.selected { background: var(--surface-active); }
.ov-icon { width: 26px; height: 26px; border-radius: 5px; display: grid; place-items: center; flex: 0 0 auto; background: color-mix(in srgb, var(--color-primary) 16%, transparent); color: var(--color-primary); }
.ov-body { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.ov-title { font-size: 11px; color: var(--text-strong); }
.ov-meta { font-size: 9px; color: var(--text-muted); }
.ov-note { padding: 8px 10px; font-size: 8px; color: var(--text-muted); line-height: 1.5; border-top: 1px solid var(--border-color); }
.ov-textarea { resize: vertical; font-size: 11px; line-height: 1.5; padding: 7px 8px; min-height: 52px; }
.color-input { padding: 2px 4px; height: 30px; cursor: pointer; }
.bg-settings { display: flex; flex-direction: column; gap: 7px; padding: 8px 10px; border-radius: 6px; background: var(--surface-panel-2); border: 1px solid var(--border-color); }
.bg-row { display: flex; align-items: center; gap: 8px; font-size: 10px; color: var(--text-base); }
.bg-row label { display: flex; align-items: center; gap: 6px; min-width: 62px; }
.bg-row .zoom-range { flex: 1; }
.bg-row .tool-file { margin-left: auto; }
.bg-path { flex: 1; font-size: 8px; color: var(--text-muted); }

@media (max-width: 940px) {
  .editor-upper { grid-template-columns: 160px minmax(0, 1fr); }
  .inspector { display: none; }
}
@media (max-width: 700px) {
  .editor-upper { grid-template-columns: minmax(0, 1fr); }
  .left-panel { display: none; }
}
</style>
