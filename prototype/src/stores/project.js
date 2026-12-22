import { ref } from 'vue'

/**
 * 项目状态存储（UI 侧视图状态）
 * 事实数据由后端 ProjectService 负责，这里只保存当前打开的项目引用与最近项目列表，
 * 对应《03-前后端接口定义》第 19 节"UI 状态管理约定"。
 */

export const currentProject = ref(null)

// 最近项目列表
export const recentProjects = ref([
  { id: 'p1', name: '产品演示 · Q4 发布', meta: '00:03:24 · 1080p · 60fps', updated: '2 小时前', hue: '#3363b6', tag: 'MP4', ratio: '16:9' },
  { id: 'p2', name: 'React 教程 第 02 讲', meta: '00:12:08 · 1080p · 30fps', updated: '昨天', hue: '#7b5ec4', tag: 'MP4', ratio: '16:9' },
  { id: 'p3', name: 'Bug 复现片段', meta: '00:00:47 · 720p · 30fps', updated: '3 天前', hue: '#d98324', tag: 'GIF', ratio: '16:9' },
  { id: 'p4', name: '周会录屏 · 11/20', meta: '00:28:15 · 1080p · 30fps', updated: '上周', hue: '#2f9e6f', tag: 'MP4', ratio: '16:9' },
  { id: 'p5', name: 'Rust 入门 · 环境搭建', meta: '00:18:42 · 1080p · 30fps', updated: '上周', hue: '#c2603f', tag: 'MP4', ratio: '16:9' },
  { id: 'p6', name: 'Tauri 打包踩坑记录', meta: '00:09:33 · 1440p · 60fps', updated: '2 周前', hue: '#4f7bc4', tag: 'MP4', ratio: '16:9' },
  { id: 'p7', name: '设计走查 · 导航栏改版', meta: '00:05:12 · 1080p · 30fps', updated: '3 周前', hue: '#8a6fc4', tag: 'MP4', ratio: '16:9' },
  { id: 'p8', name: '年度总结 · 竖版', meta: '00:02:06 · 1080p · 60fps', updated: '1 个月前', hue: '#3f9e8a', tag: 'MP4', ratio: '9:16' },
])

/**
 * 创建项目（原型模拟后端 ProjectService::create_project）
 * @returns {{id, name, mediaRoot, ratio, createdAt}}
 */
export function createProject(req) {
  const project = {
    id: 'p-' + Date.now().toString(36),
    name: req.name,
    mediaRoot: req.mediaRoot,
    ratio: req.ratio,
    createdAt: new Date().toISOString(),
    dirty: true,
  }
  currentProject.value = project

  // 新建项目置顶到最近项目列表
  recentProjects.value = [
    {
      id: project.id,
      name: project.name,
      meta: '00:00:00 · 1080p · 30fps',
      updated: '刚刚',
      hue: '#3363b6',
      tag: 'MP4',
      ratio: project.ratio,
    },
    ...recentProjects.value,
  ]

  return project
}

/** 打开已有项目（原型模拟 ProjectService::open_project） */
export function openProject(id) {
  const p = recentProjects.value.find((x) => x.id === id)
  if (!p) return null
  currentProject.value = {
    id: p.id,
    name: p.name,
    mediaRoot: 'D:/Recordly/Projects/' + p.name,
    ratio: p.ratio || '16:9',
    dirty: false,
  }
  return currentProject.value
}

/**
 * 从已有录制创建新项目
 * 对应 M24「从已有录制创建新项目」：以某段录制为起点建项目，时间轴预置该素材片段。
 * @param {{name, kind, meta, size, duration, id}} recording 源录制素材
 */
export function createProjectFromRecording(recording) {
  const name = recording.name.replace(/\.[^.]+$/, '') + ' · 新项目'
  const project = {
    id: 'p-' + Date.now().toString(36),
    name,
    mediaRoot: 'D:/Recordly/Projects/' + name,
    ratio: '16:9',
    createdAt: new Date().toISOString(),
    dirty: true,
    // 时间轴预置：录制片段已入轨
    seedClips: [{ assetId: recording.id, label: recording.name, duration: recording.duration || 0 }],
  }
  currentProject.value = project

  recentProjects.value = [
    {
      id: project.id,
      name: project.name,
      meta: `${recording.meta} · 1 片段`,
      updated: '刚刚',
      hue: '#3363b6',
      tag: 'MP4',
      ratio: '16:9',
    },
    ...recentProjects.value,
  ]

  return project
}
