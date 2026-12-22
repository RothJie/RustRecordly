import { ref, computed } from 'vue'

/**
 * 全局素材集（Asset Collection）数据模型
 *
 * 背景：技术文档中「素材管理 M10」与「项目素材库 M24」都把素材绑定在 project_id 上
 * （list_assets(project_id)），但 M24 又要求「从已有录制创建新项目」——
 * 说明录制产物应独立于单个项目存在，否则无法跨项目复用。
 *
 * 因此这里引入全局素材集层：
 *   素材集 Collection  →  素材 Asset
 * 录制产物落到某个素材集；项目通过「引用」使用素材集里的素材，
 * 同一素材可被多个项目/片段引用（对应 M24 验收：同一素材可被多个片段引用）。
 */

export const ASSET_KINDS = {
  video: { label: '视频', icon: 'video', color: 'var(--track-video)' },
  audio: { label: '音频', icon: 'volume', color: 'var(--track-audio)' },
  camera: { label: '摄像头', icon: 'camera', color: 'var(--track-camera)' },
  image: { label: '图片', icon: 'image', color: 'var(--track-caption)' },
  caption: { label: '字幕', icon: 'text', color: 'var(--track-effect)' },
}

// ---------------- 素材集 ----------------

export const collections = ref([
  {
    id: 'col-default',
    name: '默认素材集',
    desc: '未指定素材集时的默认归档位置',
    builtin: true,
    createdAt: '2026-11-02',
  },
  {
    id: 'col-product',
    name: '产品演示素材',
    desc: 'Q4 发布相关的录屏与配音',
    createdAt: '2026-11-18',
  },
  {
    id: 'col-tutorial',
    name: '教程录屏',
    desc: 'React 教程系列',
    createdAt: '2026-12-01',
  },
])

// ---------------- 素材 ----------------
// status: 'ready' 正常 | 'missing' 文件丢失 | 'processing' 探测中

export const assets = ref([
  { id: 'a1', collectionId: 'col-product', from: 'recording', name: 'Q4发布会_开场录屏.mp4', kind: 'video', meta: '00:03:24 · 1080p · 60fps', size: '48.2 MB', duration: 204000, status: 'ready', refCount: 2, hue: '#3363b6', createdAt: '2026-12-16' },
  { id: 'a2', collectionId: 'col-product', from: 'recording', name: '产品演示_录屏.mp4', kind: 'video', meta: '00:12:08 · 1080p · 30fps', size: '156 MB', duration: 728000, status: 'ready', refCount: 1, hue: '#799bd4', createdAt: '2026-12-15' },
  { id: 'a3', collectionId: 'col-product', name: '发布会_旁白.mp3', kind: 'audio', meta: '00:03:10 · 48kHz 立体声', size: '5.7 MB', duration: 190000, status: 'ready', refCount: 1, hue: '#2f9e6f', createdAt: '2026-12-15' },
  { id: 'a4', collectionId: 'col-tutorial', from: 'recording', name: 'React教程_第02讲.mp4', kind: 'video', meta: '00:12:08 · 1080p · 30fps', size: '142 MB', duration: 728000, status: 'ready', refCount: 3, hue: '#7b5ec4', createdAt: '2026-12-10' },
  { id: 'a5', collectionId: 'col-tutorial', name: '讲师摄像头_第02讲.mp4', kind: 'camera', meta: '00:11:52 · 720p · 30fps', size: '88 MB', duration: 712000, status: 'ready', refCount: 1, hue: '#a98bf0', createdAt: '2026-12-10' },
  { id: 'a6', collectionId: 'col-tutorial', name: '教程背景音乐.mp3', kind: 'audio', meta: '02:10 · 44kHz', size: '7.9 MB', duration: 130000, status: 'ready', refCount: 0, hue: '#38c9a0', createdAt: '2026-12-09' },
  { id: 'a7', collectionId: 'col-tutorial', name: '高亮截图.png', kind: 'image', meta: '1920×1080', size: '1.2 MB', duration: null, status: 'ready', refCount: 1, hue: '#d98324', createdAt: '2026-12-09' },
  { id: 'a8', collectionId: 'col-default', from: 'recording', name: '旧版演示录屏.mp4', kind: 'video', meta: '—', size: '—', duration: null, status: 'missing', refCount: 1, hue: '#8a99b0', createdAt: '2026-11-04' },
])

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
    size: list.reduce((s, a) => s + (a.size === '—' ? 0 : parseFloat(a.size || 0)), 0),
  }
}

export const totalAssetCount = computed(() => assets.value.length)

// ---------------- 变更操作 ----------------

/**
 * 新建素材集
 */
export function createCollection(name, desc = '') {
  const col = {
    id: 'col-' + Date.now().toString(36),
    name: name.trim(),
    desc: desc.trim(),
    builtin: false,
    createdAt: new Date().toISOString().slice(0, 10),
  }
  collections.value.push(col)
  return col
}

/**
 * 重命名素材集
 */
export function renameCollection(id, name) {
  const col = collections.value.find((c) => c.id === id)
  if (col && name.trim()) col.name = name.trim()
}

/**
 * 删除素材集（仅允许非内置；素材不删除，仅解除归属）
 */
export function deleteCollection(id) {
  const col = collections.value.find((c) => c.id === id)
  if (!col || col.builtin) return false
  const fallback = collections.value.find((c) => c.builtin)?.id
  assets.value.forEach((a) => {
    if (a.collectionId === id) a.collectionId = fallback
  })
  collections.value = collections.value.filter((c) => c.id !== id)
  return true
}

/**
 * 录制完成后登记素材（对应 M04 交互逻辑：录制结束后验证媒体文件，再登记为素材）
 * @param {{name, kind, meta, size, duration, hue}} info
 * @param {string} collectionId 目标素材集
 */
export function registerRecording(info, collectionId) {
  const asset = {
    id: 'a-' + Date.now().toString(36),
    collectionId: collectionId || collections.value.find((c) => c.builtin)?.id,
    from: 'recording',
    name: info.name,
    kind: info.kind || 'video',
    meta: info.meta || '00:00:00 · 1080p · 30fps',
    size: info.size || '—',
    duration: info.duration ?? 0,
    status: 'ready',
    refCount: 0,
    hue: info.hue || '#3363b6',
    createdAt: new Date().toISOString().slice(0, 10),
  }
  assets.value.unshift(asset)
  return asset
}

/**
 * 从素材集导入素材到当前项目（AssetService::import_asset 的语义）
 * 导入只增加项目引用，不移动/复制源文件
 */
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

/**
 * 重新定位缺失素材（M10：素材重新定位）
 */
export function relinkAsset(assetId, newPath) {
  const a = assets.value.find((x) => x.id === assetId)
  if (!a) return false
  a.status = 'ready'
  a.meta = a.meta === '—' ? '已重新定位' : a.meta
  a.path = newPath
  return true
}

/**
 * 已有录制列表（来源为录屏的素材）
 * 对应 M24「从已有录制创建新项目」
 */
export function recordingAssets() {
  return assets.value
    .filter((a) => a.from === 'recording')
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
}

/**
 * 从磁盘导入一个录制文件到指定素材集（模拟 ImportAssetRequest + FFprobe 探测）
 */
export function importRecordingFromDisk(fileName, collectionId) {
  const asset = {
    id: 'a-' + Date.now().toString(36),
    collectionId: collectionId || collections.value.find((c) => c.builtin)?.id,
    from: 'recording',
    name: fileName,
    kind: 'video',
    meta: '00:00:00 · 1080p · 30fps',
    size: '—',
    duration: 0,
    status: 'processing',
    refCount: 0,
    hue: '#5b8dd6',
    createdAt: new Date().toISOString().slice(0, 10),
  }
  assets.value.unshift(asset)
  // 模拟异步探测（FFprobe）与元信息回填
  setTimeout(() => {
    asset.status = 'ready'
    asset.meta = '00:02:41 · 1080p · 30fps'
    asset.size = '52.4 MB'
    asset.duration = 161000
  }, 1200)
  return asset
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
