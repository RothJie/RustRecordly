import { ref, watch } from 'vue'

// 全局共享主题状态：侧边栏切换器与设置页切换器共用同一数据源
export const theme = ref(localStorage.getItem('recordly:theme') || 'light')

export const themeOptions = [
  { id: 'light', name: '浅色 · 规范', desc: '品牌蓝主主题', icon: 'sun' },
  { id: 'dark', name: '深色', desc: '夜间护眼', icon: 'moon' },
  { id: 'midnight', name: '午夜蓝', desc: '高对比沉浸', icon: 'effects' },
  { id: 'system', name: '跟随系统', desc: '自动匹配', icon: 'monitor' },
]

function resolve(t) {
  if (t === 'system') {
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  }
  return t
}

export function applyTheme() {
  document.documentElement.setAttribute('data-theme', resolve(theme.value))
}

export function initTheme() {
  applyTheme()
  watch(theme, (v) => {
    localStorage.setItem('recordly:theme', v)
    applyTheme()
  })
  window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', () => {
    if (theme.value === 'system') applyTheme()
  })
}
