import { ref, computed } from 'vue'
import { invoke, assetUrl } from '../api'

/**
 * 全局素材集（Asset Collection）数据层 —— 真实后端版本
 *
 * - 素材（Asset）= 后端 list_recordings 返回的录制文件，一条一条真实存在
 * - 素材集（Collection）= 归档分组（沿用旧版「文件夹」模型），持久化到 localStorage；
 *   素材集与素材的关系通过「素材集内的路径列表」维护，素材本体永远来自磁盘扫描
 */

export const ASSET_KINDS = {
  video: { label: '视频', icon: 'video', color: 'var(--track-video)' },
  audio: { label: '音频', icon: 'volume', color: 'var(--track-audio)' },
  camera: { label: '摄像头', icon: 'camera', color: 'var(--track-camera)' },
  image: { label: '图片', icon: 'image', color: 'var(--track-caption)' },
  caption: { label: '字幕', icon: 'text', color: 'var(--track-effect)' },
}

// ---------------- 素材集（持久化；兼容迁移旧版 rl_folders） ----------------

function loadCollections() {
  try {
    const arr = JSON.parse(localStorage.getItem('rl_collections') || 'null')
    if (Array.isArray(arr) && arr.length) return arr
  } catch { /* fallthrough */ }
  // 迁移旧版「文件夹」数据（{id,name,paths[]}）
  try {
    const folders = JSON.parse(localStorage.getItem('rl_folders') || '[]')
    if (Array.isArray(folders) && folders.length) {
      return folders.map((f) => ({
        id: f.id,
        name: f.name,
        desc: '',
        builtin: false,
        paths: Array.isArray(f.paths) ? f.paths : [],
      }))
    }
  } catch { /* fallthrough */ }
  return [
    {
      id: 'col-default',
      name: '默认素材集',
      desc: '未指定素材集时的默认归档位置',
      builtin: true,
      paths: [],
    },
  ]
}

function persistCollections() {
  localStorage.setItem('rl_collections', JSON.stringify(collections.value))
}

export const collections = ref(loadCollections())

export function builtinCollectionId() {
  return collections.value.find((c) => c.builtin)?.id || collections.value[0]?.id
}

// ---------------- 素材（真实录像） ----------------
// status: 'ready' 正常 | 'missing' 文件丢失 | 'processing' 探测中

export const assets = ref([])

/** 秒 → mm:ss / hh:mm:ss */
export function fmtDuration(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const r = s % 60
  const mm = String(m).padStart(2, '0')
  const ss = String(r).padStart(2, '0')
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`
}

function relDate(iso) {
  if (!iso) return ''
  const t = new Date(iso).getTime()
  if (!t) return ''
  const diff = Date.now() - t
  const min = Math.floor(diff / 60000)
  if (min < 1) return '刚刚'
  if (min < 60) return `${min} 分钟前`
  const h = Math.floor(min / 60)
  if (h < 24) return `${h} 小时前`
  const d = Math.floor(h / 24)
  if (d < 7) return `${d} 天前`
  return new Date(iso).toISOString().slice(0, 10)
}

/** 后端 RecordingMeta → 前端素材对象 */
function buildAsset(r, fallbackColId) {
  const col = collections.value.find((c) => (c.paths || []).includes(r.path))
  const audio = r.has_audio ? '有声' : '无声'
  return {
    id: r.path,
    collectionId: col ? col.id : fallbackColId,
    from: 'recording',
    name: r.name,
    kind: 'video',
    meta: `${fmtDuration(r.duration)} · ${audio}`,
    size: '—',
    duration: Math.round((Number(r.duration) || 0) * 1000),
    status: 'ready',
    refCount: 0,
    hue: '#3363b6',
    thumb: r.thumb ? assetUrl(r.thumb) : '',
    createdAt: r.created || r.modified || '',
    createdLabel: relDate(r.created || r.modified),
    path: r.path,
  }
}

/** 从后端刷新素材列表（真实磁盘扫描） */
export async function refreshAssets() {
  try {
    const list = await invoke('list_recordings')
    if (!Array.isArray(list)) return
    const fallback = builtinCollectionId()
    assets.value = list
      .map((r) => buildAsset(r, fallback))
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    // 未归档的录像补录到兜底素材集的路径表里，保持素材集与磁盘一致
    const fb = collections.value.find((c) => c.id === fallback)
    if (fb) {
      let changed = false
      for (const a of assets.value) {
        if (a.collectionId === fb.id && !fb.paths.includes(a.path)) {
          fb.paths.push(a.path)
          changed = true
        }
      }
      if (changed) persistCollections()
    }
  } catch (e) {
    console.warn('list_recordings 失败', e)
  }
}

// ---------------- 派生查询 ----------------

/** 按素材集取素材 */
export function assetsOf(collectionId) {
  return assets.value.filter((a) => a.collectionId === collectionId)
}

/** 素材集统计 */
export function collectionStats(collectionId) {
  const list = assetsOf(collectionId)
  return {
    count: list.length,
    missing: list.filter((a) => a.status === 'missing').length,
    video: list.filter((a) => a.kind === 'video' || a.kind === 'camera').length,
    audio: list.filter((a) => a.kind === 'audio').length,
    size: 0,
  }
}

export const totalAssetCount = computed(() => assets.value.length)

// ---------------- 变更操作 ----------------

export function createCollection(name, desc = '') {
  const col = {
    id: 'col-' + Date.now().toString(36),
    name: name.trim(),
    desc: desc.trim(),
    builtin: false,
    paths: [],
  }
  collections.value.push(col)
  persistCollections()
  return col
}

export function renameCollection(id, name) {
  const col = collections.value.find((c) => c.id === id)
  if (col && name.trim()) {
    col.name = name.trim()
    persistCollections()
  }
}

/** 删除素材集（仅允许非内置；素材不删除，仅解除归属） */
export function deleteCollection(id) {
  const col = collections.value.find((c) => c.id === id)
  if (!col || col.builtin) return false
  const fallback = builtinCollectionId()
  collections.value = collections.value.filter((c) => c.id !== id)
  const fb = collections.value.find((c) => c.id === fallback)
  if (fb) {
    fb.paths.push(...(col.paths || []).filter((p) => !fb.paths.includes(p)))
  }
  assets.value.forEach((a) => {
    if (a.collectionId === id) a.collectionId = fallback
  })
  persistCollections()
  return true
}

/**
 * 录制完成后登记素材：把新录像路径归档到目标素材集
 * @param {string} path 录制文件真实路径
 * @param {string|null} collectionId 目标素材集；空则落内置素材集
 */
export function registerRecording(path, collectionId) {
  const target =
    collections.value.find((c) => c.id === collectionId) ||
    collections.value.find((c) => c.id === builtinCollectionId()) ||
    collections.value[0]
  if (target && !target.paths.includes(path)) {
    target.paths.push(path)
    persistCollections()
  }
  refreshAssets()
  return assets.value.find((a) => a.path === path) || null
}

/** 从素材集导入素材到当前项目（只增引用，不移动源文件） */
export function importAssetToProject(assetId) {
  const a = assets.value.find((x) => x.id === assetId)
  if (!a) return null
  a.refCount = (a.refCount || 0) + 1
  return a
}

/** 移除项目引用（引用计数减一；不删除物理文件） */
export function releaseAsset(assetId) {
  const a = assets.value.find((x) => x.id === assetId)
  if (a && a.refCount > 0) a.refCount -= 1
}

/** 重新探测素材（后端重新解析时长/音轨） */
export async function relinkAsset(assetId) {
  const a = assets.value.find((x) => x.id === assetId)
  if (!a) return false
  const meta = await invoke('probe_video', { path: a.path }).catch(() => null)
  if (meta) {
    a.duration = Math.round((Number(meta.duration) || 0) * 1000)
    a.meta = `${fmtDuration(meta.duration)} · ${meta.has_audio ? '有声' : '无声'}`
  }
  a.status = 'ready'
  return true
}

/** 已有录制列表（来源为录屏的素材） */
export function recordingAssets() {
  return [...assets.value]
    .filter((a) => a.from === 'recording')
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
}

/**
 * 从磁盘导入一个录制文件到指定素材集（真实文件选择器 + 后端探测）
 * @returns {Promise<object|null>} 导入的素材
 */
export async function importRecordingFromDisk(collectionId) {
  const path = await invoke('pick_video')
  if (!path) return null
  const target =
    collections.value.find((c) => c.id === collectionId) ||
    collections.value.find((c) => c.id === builtinCollectionId()) ||
    collections.value[0]
  if (target && !target.paths.includes(path)) {
    target.paths.push(path)
    persistCollections()
  }
  await refreshAssets()
  return assets.value.find((a) => a.path === path) || null
}

/** 搜索与筛选 */
export function queryAssets({ collectionId = null, keyword = '', kind = null } = {}) {
  return assets.value.filter((a) => {
    if (collectionId && a.collectionId !== collectionId) return false
    if (kind && a.kind !== kind) return false
    if (keyword) {
      const k = keyword.trim().toLowerCase()
      if (!a.name.toLowerCase().includes(k) && !(a.meta || '').toLowerCase().includes(k)) return false
    }
    return true
  })
}

/** 相对时间显示 */
export { relDate as relativeDate }
