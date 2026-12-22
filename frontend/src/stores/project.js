import { ref, computed } from 'vue'
import { recordingAssets } from './assets'
import {
  addAssetClip, resetClips, restoreTimeline, serializeTimeline, timelineDirty,
} from './editor'
import { serializeOverlays, restoreOverlays } from './overlays'

/**
 * 项目状态存储（真实数据版本）
 *
 * 「项目」在本应用中的落地形态：
 * - 从已有录制创建项目：项目时间轴预置该录制片段（真实素材）
 * - 「新建项目」：创建一个空项目（名称持久化到 localStorage），进入空编辑器后
 *   可通过素材库添加素材
 */

export const currentProject = ref(null)

// ---------------- 自定义（空）项目：持久化 ----------------

function loadCustomProjects() {
  try {
    const arr = JSON.parse(localStorage.getItem('rl_projects') || '[]')
    if (Array.isArray(arr)) return arr
  } catch { /* fallthrough */ }
  return []
}

function persistCustomProjects() {
  localStorage.setItem('rl_projects', JSON.stringify(customProjects.value))
}

export const customProjects = ref(loadCustomProjects())

// ---------------- 最近项目列表 ----------------
// = 自定义项目 + 录制派生项目（真实录像，按创建时间倒序）

const HUES = ['#3363b6', '#7b5ec4', '#2f9e6f', '#d98324', '#c2603f', '#4f7bc4', '#8a6fc4', '#3f9e8a']

export const recentProjects = computed(() => {
  const customs = customProjects.value.map((p, i) => ({
    id: p.id,
    name: p.name,
    meta: '空项目 · 待添加素材',
    updated: p.created ? new Date(p.created).toISOString().slice(0, 10) : '刚刚',
    hue: HUES[i % HUES.length],
    tag: 'PRJ',
    ratio: '16:9',
    assetId: null,
  }))
  const recs = recordingAssets().map((a, i) => ({
    id: 'rec:' + a.id,
    name: a.name.replace(/\.[^.]+$/, ''),
    meta: `${a.meta} · MP4`,
    updated: a.createdLabel || '',
    hue: HUES[(i + 2) % HUES.length],
    tag: 'MP4',
    ratio: '16:9',
    assetId: a.id,
    thumb: a.thumb,
  }))
  return [...customs, ...recs]
})

// ---------------- 变更操作 ----------------

/** 创建空项目（原型模拟后端 ProjectService::create_project） */
export function createProject(req) {
  const project = {
    id: 'p-' + Date.now().toString(36),
    name: req.name,
    mediaRoot: req.mediaRoot,
    ratio: req.ratio,
    createdAt: new Date().toISOString(),
    dirty: true,
  }
  customProjects.value.unshift({
    id: project.id, name: project.name, created: project.createdAt,
    ratio: project.ratio, timeline: [],
  })
  persistCustomProjects()
  currentProject.value = project
  resetClips()
  return project
}

/** 保存当前项目的时间轴（含裁剪/分割/变速/顺序），供重开恢复 */
export function saveCurrentTimeline() {
  if (!currentProject.value) return
  const timeline = serializeTimeline()
  const overlays = serializeOverlays()
  const p = customProjects.value.find((x) => x.id === currentProject.value.id)
  if (p) {
    p.timeline = timeline
    p.overlays = overlays
    persistCustomProjects()
  }
  timelineDirty.value = false
  currentProject.value.dirty = false
}

/** 打开项目：录制项目 → 编辑器载入该录制片段；空项目 → 空编辑器 */
export function openProject(id) {
  const p = recentProjects.value.find((x) => x.id === id)
  if (!p) return null
  currentProject.value = {
    id: p.id,
    name: p.name,
    mediaRoot: '',
    ratio: p.ratio || '16:9',
    dirty: false,
  }
  resetClips()
  // 优先恢复已保存的编辑时间轴；否则按录制素材初始化
  const custom = customProjects.value.find((x) => x.id === id)
  if (custom?.timeline?.length) {
    restoreTimeline(custom.timeline)
    restoreOverlays(custom.overlays)
  } else if (p.assetId) {
    const asset = recordingAssets().find((a) => a.id === p.assetId)
    if (asset) addAssetClip(asset, false)
  }
  return currentProject.value
}

/**
 * 从已有录制创建新项目：时间轴预置该素材片段
 */
export function createProjectFromRecording(recording) {
  const name = recording.name.replace(/\.[^.]+$/, '') + ' · 新项目'
  currentProject.value = {
    id: 'p-' + Date.now().toString(36),
    name,
    mediaRoot: '',
    ratio: '16:9',
    createdAt: new Date().toISOString(),
    dirty: true,
  }
  resetClips()
  const asset = recordingAssets().find((a) => a.id === recording.id) || recording
  addAssetClip(asset, false)
  return currentProject.value
}
