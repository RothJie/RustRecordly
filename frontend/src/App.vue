<script setup>
import { ref, computed, onMounted, onBeforeUnmount, watch } from 'vue'
import AppIcon from './components/AppIcon.vue'
import WindowControls from './components/WindowControls.vue'
import HomeView from './views/HomeView.vue'
import RecordView from './views/RecordView.vue'
import EditorView from './views/EditorView.vue'
import LibraryView from './views/LibraryView.vue'
import OpenView from './views/OpenView.vue'
import SettingsView from './views/SettingsView.vue'
import { theme, themeOptions as themes, initTheme } from './stores/theme.js'
import {
  trayMode, recState, elapsed, micOn, systemAudioOn, cameraOn,
  countdownSeconds, sourceLabel, timeDisplay,
  startRecording, stopRecording, resetRecording,
  addMark, cycleSource, cycleCountdown, registeredAsset, clearRegistered,
} from './stores/tray.js'
import { collections, refreshAssets, builtinCollectionId } from './stores/assets.js'
import { targetCollectionId } from './stores/tray.js'
import { listen, invoke, emit } from './api'

const VIEW_IDS = ['home', 'record', 'editor', 'library', 'open', 'settings']

// 路由：优先读 hash（#/editor、#/open/recording），否则回落 localStorage
// 约定：hash 形如 #/<view>[/<sub>]，sub 用于同页内的次级状态（如打开页的页签）
function parseHash() {
  const raw = window.location.hash.replace(/^#\/?/, '')
  const [view, sub] = raw.split('/')
  return { view, sub: sub || '' }
}

function readInitialView() {
  const { view } = parseHash()
  if (VIEW_IDS.includes(view)) return view
  const saved = localStorage.getItem('recordly:last-view')
  return VIEW_IDS.includes(saved) ? saved : 'home'
}

const currentView = ref(readInitialView())
const currentSub = ref(parseHash().sub)
const themeMenuOpen = ref(false)
// 关闭窗口确认：由后端拦截 CloseRequested 后发事件触发
const closeDialog = ref(false)

// 侧边栏折叠状态：持久化到 localStorage，重启保持
const sidebarCollapsed = ref(localStorage.getItem('recordly:sidebar-collapsed') === '1')
watch(sidebarCollapsed, (v) => {
  localStorage.setItem('recordly:sidebar-collapsed', v ? '1' : '0')
})

function toggleSidebar() {
  sidebarCollapsed.value = !sidebarCollapsed.value
}

// Ctrl+B 切换侧边栏（常见桌面应用惯例）
function onKeydown(e) {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
    e.preventDefault()
    toggleSidebar()
  }
}

watch([currentView, currentSub], ([v, sub]) => {
  localStorage.setItem('recordly:last-view', v)
  // 仅「打开」页需要携带次级状态（页签）
  const target = v === 'open' && sub ? `#/${v}/${sub}` : `#/${v}`
  if (window.location.hash !== target) {
    window.history.replaceState(null, '', target)
  }
})

onMounted(() => {
  initTheme()
  window.history.replaceState(null, '', `#/${currentView.value}`)
  window.addEventListener('hashchange', () => {
    const { view, sub } = parseHash()
    if (VIEW_IDS.includes(view)) {
      currentView.value = view
      currentSub.value = sub
    }
  })
  window.addEventListener('keydown', onKeydown)
})

onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))

// 侧边栏不设「编辑器」入口：编辑器是主工作区，由首页项目卡或打开页进入，
// 避免出现一个没有上下文的裸页面入口
const navItems = [
  { id: 'home', label: '首页', icon: 'home' },
  { id: 'record', label: '录制', icon: 'record' },
  { id: 'library', label: '素材库', icon: 'layers' },
  { id: 'settings', label: '设置', icon: 'settings' },
]

const viewComponents = {
  home: HomeView,
  record: RecordView,
  editor: EditorView,
  library: LibraryView,
  open: OpenView,
  settings: SettingsView,
}
const activeComponent = computed(() => viewComponents[currentView.value])

const viewTitle = computed(() => {
  const map = {
    home: '工作台',
    record: '录制中心',
    editor: '时间轴编辑器',
    settings: '偏好设置',
  }
  return map[currentView.value]
})

const currentThemeLabel = computed(
  () => themes.find((t) => t.id === theme.value)?.name || '浅色 · 规范',
)

// ---------------- 全局快捷键 ----------------// 托盘模式下主窗口内容被卸载，快捷键必须挂在应用级，否则会失效
function onGlobalKeydown(e) {
  if (!trayMode.value) return
  if (e.key.toLowerCase() === 'm') {
    addMark()
  } else if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'r') {
    e.preventDefault()
    if (recState.value === 'recording') stopRecording()
    else startRecording()
  }
}

// ---------------- 窗口 / 系统托盘 ----------------
async function nativeWindow() {
  try {
    const { getCurrentWindow } = await import('@tauri-apps/api/window')
    return getCurrentWindow()
  } catch { return null }
}

async function showMainWindow() {
  const w = await nativeWindow()
  if (!w) return
  try { await w.show(); await w.setFocus() } catch (e) { console.warn(e) }
}

async function hideMainWindow() {
  const w = await nativeWindow()
  if (w) { try { await w.hide() } catch (e) { console.warn(e) } }
}

/** 把当前录制状态推送到独立悬浮条窗口 */
function pushBarState() {
  emit('recorder-bar:state', {
    state: recState.value,
    elapsed: elapsed.value,
    micOn: micOn.value,
    systemAudioOn: systemAudioOn.value,
    cameraOn: cameraOn.value,
    sourceLabel: sourceLabel.value,
    countdownSeconds: countdownSeconds.value,
  })
}

/** 录制态变化：进入托盘时隐藏主窗口+显示悬浮窗，结束时反向 */
watch(recState, async (v, old) => {
  const active = v === 'countdown' || v === 'recording' || v === 'stopping'
  const wasActive = old === 'countdown' || old === 'recording' || old === 'stopping'
  if (active && !wasActive) {
    try { await invoke('show_recorder_bar') } catch (e) { console.warn(e) }
    pushBarState()
    await hideMainWindow()
  } else if (!active && wasActive) {
    try { await invoke('hide_recorder_bar') } catch (e) { console.warn(e) }
    await showMainWindow()
  }
  pushBarState()
})

// 悬浮条窗口就绪后补推一次状态；按钮操作回传主窗口执行
async function onBarCommands() {
  trayUnsubs.push(await listen('recorder-bar:ready', pushBarState))
  trayUnsubs.push(await listen('recorder-bar:command', (e) => {
    const type = e.payload?.type
    if (type === 'toggle-record') {
      if (recState.value === 'recording') stopRecording()
      else if (recState.value === 'idle' || recState.value === 'done') startRecording()
    } else if (type === 'toggle-mic') micOn.value = !micOn.value
    else if (type === 'toggle-system-audio') systemAudioOn.value = !systemAudioOn.value
    else if (type === 'toggle-camera') cameraOn.value = !cameraOn.value
    else if (type === 'pick-source') cycleSource()
    else if (type === 'pick-countdown') cycleCountdown()
    else if (type === 'mark') addMark()
    else if (type === 'open-main') showMainWindow()
    else if (type === 'close') { if (recState.value === 'recording') stopRecording(); else resetRecording() }
    pushBarState()
  }))
}

// 悬浮条显示期间主窗口无焦点，全局快捷键改由悬浮窗自身处理（见 RecorderBarApp）
function toggleRecordingFromTray() {
  if (recState.value === 'recording') stopRecording()
  else if (recState.value === 'idle' || recState.value === 'done') startRecording()
}

/** 关闭确认：保留托盘（仅隐藏窗口） */
async function keepInTray() {
  closeDialog.value = false
  await hideMainWindow()
}

/** 关闭确认：真正退出（后端负责优雅停止录制） */
async function exitApplication() {
  closeDialog.value = false
  try { await invoke('exit_app') } catch (e) { console.warn(e) }
}

const trayUnsubs = []

onMounted(async () => {
  window.addEventListener('keydown', onGlobalKeydown)
  // 启动即加载真实录像列表，并校正录制目标素材集
  refreshAssets()
  if (!targetCollectionId.value) targetCollectionId.value = builtinCollectionId()
  // 托盘菜单/图标事件 → 前端动作（录制状态只有本层掌握）
  trayUnsubs.push(await listen('tray://toggle-recording', toggleRecordingFromTray))
  trayUnsubs.push(await listen('tray://show-window', showMainWindow))
  trayUnsubs.push(await listen('tray://hide-window', hideMainWindow))
  trayUnsubs.push(await listen('app://close-requested', () => { closeDialog.value = true }))
  await onBarCommands()
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onGlobalKeydown)
  trayUnsubs.forEach((fn) => fn && fn())
})

/** 带次级状态跳转（如首页「打开项目」/「导入录制」→ #/open/project、#/open/recording） */
function onNavigateSub(payload) {
  currentView.value = payload.view
  currentSub.value = payload.sub || ''
}

/** 普通跳转：离开打开页时清掉次级状态，避免 URL 残留 #/home/recording 这类噪音 */
function onNavigate(view) {
  currentView.value = view
  if (view !== 'open') currentSub.value = ''
}
</script>

<template>
  <div class="app-shell" :class="{ fullscreen: currentView === 'editor' }">
    <!-- 窗口标题栏（编辑器全屏模式下隐藏） -->
    <header v-if="currentView !== 'editor'" class="titlebar">
      <div class="titlebar-left" data-tauri-drag-region>
        <div class="brand" data-tauri-drag-region>
          <span class="brand-mark">
            <AppIcon name="record" :size="17" />
          </span>
          <span class="brand-name font-heading">Recordly</span>
          <span class="brand-tag font-data">RUST EDITION</span>
        </div>
      </div>
      <div class="titlebar-drag" data-tauri-drag-region></div>
      <div class="titlebar-right">
        <span class="env-chip"><i class="dot-ok"></i> FFmpeg 就绪</span>
        <WindowControls />
      </div>
    </header>

    <!-- 编辑器隐藏标题栏，但窗口仍需可关闭/最小化/最大化 -->
    <WindowControls v-if="currentView === 'editor'" class="floating-window-controls" />

    <!-- 录制开始后主窗口会真正隐藏，控制交给独立的 recorder-bar 窗口 -->
    <div class="body-row">
      <!-- 侧边导航 -->
      <nav v-if="currentView !== 'editor'" class="sidebar" :class="{ collapsed: sidebarCollapsed }">
        <!-- 折叠切换按钮 -->
        <button
          class="collapse-btn"
          :title="sidebarCollapsed ? '展开导航栏 (Ctrl+B)' : '收起导航栏 (Ctrl+B)'"
          :aria-label="sidebarCollapsed ? '展开导航栏' : '收起导航栏'"
          :aria-expanded="!sidebarCollapsed"
          @click="toggleSidebar"
        >
          <AppIcon :name="sidebarCollapsed ? 'chevronRight' : 'chevronDown'" :size="15" />
        </button>

        <div class="nav-list">
          <button
            v-for="item in navItems"
            :key="item.id"
            class="nav-item"
            :class="{ active: currentView === item.id }"
            :aria-label="item.label"
            @click="currentView = item.id"
          >
            <span class="nav-icon"><AppIcon :name="item.icon" :size="21" /></span>
            <span class="nav-text">
              <span class="nav-label">{{ item.label }}</span>
            </span>
            <span v-if="currentView === item.id" class="nav-indicator"></span>
            <!-- 折叠态自定义提示（比原生 title 更快更原生） -->
            <span v-if="sidebarCollapsed" class="nav-tip">{{ item.label }}</span>
          </button>
        </div>

        <div class="sidebar-bottom">
          <!-- 主题切换器 -->
          <div class="theme-switcher">
            <button
              class="theme-current"
              :title="sidebarCollapsed ? currentThemeLabel : ''"
              @click="themeMenuOpen = !themeMenuOpen"
            >
              <AppIcon :name="themes.find((t) => t.id === theme)?.icon || 'sun'" :size="17" />
              <span class="theme-current-label">{{ currentThemeLabel }}</span>
              <AppIcon name="chevronDown" :size="14" class="chev" :class="{ open: themeMenuOpen }" />
            </button>
            <transition name="pop">
              <div v-if="themeMenuOpen" class="theme-menu card">
                <div class="theme-menu-title section-title">外观主题</div>
                <button
                  v-for="t in themes"
                  :key="t.id"
                  class="theme-option"
                  :class="{ selected: theme === t.id }"
                  @click="theme = t.id; themeMenuOpen = false"
                >
                  <span class="theme-option-icon"><AppIcon :name="t.icon" :size="16" /></span>
                  <span class="theme-option-text">
                    <span class="theme-option-name">{{ t.name }}</span>
                    <span class="theme-option-desc">{{ t.desc }}</span>
                  </span>
                  <span v-if="theme === t.id" class="theme-check"><AppIcon name="check" :size="14" /></span>
                </button>
              </div>
            </transition>
          </div>
          <div class="sidebar-status font-data">
            <span class="dot-ok"></span> LOCAL MODE
          </div>
        </div>
      </nav>

      <!-- 内容区 -->
      <main class="content">
        <component
          :is="activeComponent"
          :tab="currentSub"
          @navigate="onNavigate"
          @navigate-sub="onNavigateSub"
          @openLibrary="onNavigate('library')"
          @back="onNavigate('home')"
        />
      </main>
    </div>

    <!-- 全局完成通知：在编辑器等非录制页停止录制时也能看到素材登记结果 -->
    <transition name="toast">
      <div v-if="registeredAsset" class="global-toast">
        <span class="gt-check"><AppIcon name="check" :size="14" /></span>
        <span class="gt-text">
          <b>录制已归档到「{{ collections.find(c => c.id === registeredAsset.collectionId)?.name }}」</b>
          <em class="font-data selectable">{{ registeredAsset.name }}</em>
        </span>
        <button class="gt-link" @click="onNavigate('library')">去素材库 →</button>
        <button class="gt-close" @click="clearRegistered()" aria-label="关闭">✕</button>
      </div>
    </transition>

    <!-- 关闭确认：保留托盘 or 直接退出，由用户决定 -->
    <transition name="pop">
      <div v-if="closeDialog" class="close-dialog-mask" @click.self="closeDialog = false">
        <div class="close-dialog card">
          <span class="cd-icon"><AppIcon name="warn" :size="22" /></span>
          <h3>关闭 Recordly</h3>
          <p>
            关闭主窗口后，你希望程序继续留在系统托盘，还是完全退出？
            <template v-if="recState === 'recording'"><br />当前正在录制，退出会先保存视频文件。</template>
          </p>
          <div class="cd-actions">
            <button class="btn btn-primary" @click="keepInTray">保留托盘程序</button>
            <button class="btn btn-ghost" @click="exitApplication">直接退出</button>
            <button class="btn btn-ghost" @click="closeDialog = false">取消</button>
          </div>
        </div>
      </div>
    </transition>
  </div>
</template>

<style scoped>
.app-shell {
  height: 100%;
  display: flex;
  flex-direction: column;
  background: var(--surface-app);
}

/* ---------- 标题栏 ---------- */
.titlebar {
  height: 44px;
  flex: 0 0 44px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 0 0 16px;
  background: var(--color-bg);
  backdrop-filter: blur(14px);
  border-bottom: 1px solid var(--border-color);
}
.titlebar-left,
.titlebar-right,
.brand {
  display: flex;
  align-items: center;
}
/* 无系统标题栏（decorations:false）：空白区可拖拽窗口，按钮区不参与拖拽 */
.titlebar-drag { flex: 1; height: 100%; }
.titlebar-right { height: 100%; }
.floating-window-controls {
  position: fixed;
  top: 0;
  right: 0;
  height: 44px;
  z-index: 300;
  background: var(--color-bg);
  border-bottom: 1px solid var(--border-color);
}
.brand-mark {
  width: 26px;
  height: 26px;
  border-radius: 7px;
  background: var(--color-primary);
  color: var(--text-on-primary);
  display: grid;
  place-items: center;
  margin-right: 9px;
}
.brand-name {
  font-size: 19px;
  color: var(--text-strong);
  font-weight: 700;
}
.brand-tag {
  font-size: 10px;
  color: var(--color-primary);
  margin-left: 9px;
  padding: 2px 6px;
  border: 1px solid var(--color-indicator);
  border-radius: 4px;
}
.titlebar-right {
  margin-left: auto;
}
.env-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 11px;
  color: var(--text-muted);
  padding: 4px 9px;
  border-radius: 999px;
  background: var(--surface-panel-2);
  border: 1px solid var(--border-color);
}
.dot-ok {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--color-success);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--color-success) 18%, transparent);
  display: inline-block;
}

/* ---------- 主体 ---------- */
.body-row {
  flex: 1;
  display: flex;
  min-height: 0;
}
.sidebar {
  /* 侧边栏尺寸与标签显隐由变量驱动：
     手动折叠 (.collapsed) 与窄窗口 (@media) 共用同一套规则 */
  --sb-width: clamp(148px, 12vw, 190px);
  --sb-pad-x: 10px;
  --sb-align: flex-start;
  --sb-pad-y: 11px 12px;
  --label-display: flex;
  --menu-width: 100%;
  --menu-left: 0;
  --menu-right: auto;
  --menu-bottom: calc(100% + 8px);
  --indicator-left: -10px;

  width: var(--sb-width);
  flex: 0 0 var(--sb-width);
  background: var(--color-bg);
  backdrop-filter: blur(14px);
  border-right: 1px solid var(--border-color);
  display: flex;
  flex-direction: column;
  padding: clamp(10px, 1vh, 16px) var(--sb-pad-x);
  position: relative;
  /* 必须高于内容区：backdrop-filter 会创建层叠上下文，
     若不设 z-index，侧边栏内的弹出菜单会被内容区的定位元素盖住 */
  z-index: 30;
  transition: background var(--transition), width var(--transition), flex-basis var(--transition);
}

/* 折叠态：仅保留图标。主题菜单改为向右侧弹出，避免向左溢出屏幕 */
.sidebar.collapsed {
  --sb-width: 58px;
  --sb-pad-x: 7px;
  --sb-align: center;
  --sb-pad-y: 11px 0;
  --label-display: none;
  --menu-width: 190px;
  --menu-left: calc(100% + 12px);
  --menu-right: auto;
  --menu-bottom: -4px;
  --indicator-left: -7px;
}

.nav-list {
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.nav-item {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: var(--sb-align);
  gap: 12px;
  width: 100%;
  padding: var(--sb-pad-y);
  border-radius: var(--radius-md);
  color: var(--text-muted);
  text-align: left;
  transition: all var(--transition);
}
.nav-item:hover {
  background: var(--surface-hover);
  color: var(--text-base);
}
.nav-item.active {
  background: var(--surface-active);
  color: var(--color-selected);
}
.nav-icon {
  display: grid;
  place-items: center;
  width: 22px;
}
.nav-text {
  display: var(--label-display);
  flex-direction: column;
  line-height: 1.2;
}
.nav-label {
  font-size: 14px;
  font-weight: 600;
}
.nav-indicator {
  position: absolute;
  left: var(--indicator-left);
  top: 50%;
  transform: translateY(-50%);
  width: 3px;
  height: 22px;
  border-radius: 0 3px 3px 0;
  background: var(--color-selected);
}

/* 折叠态自定义提示条 */
.nav-tip {
  position: absolute;
  left: calc(100% + 12px);
  top: 50%;
  transform: translateY(-50%) translateX(-4px);
  padding: 5px 10px;
  border-radius: var(--radius-sm);
  background: var(--surface-inset);
  border: 1px solid var(--border-strong);
  color: var(--text-strong);
  font-size: 11px;
  font-weight: 600;
  white-space: nowrap;
  opacity: 0;
  pointer-events: none;
  z-index: 30;
  box-shadow: var(--shadow-panel);
  transition: opacity 120ms ease, transform 120ms ease;
}
.nav-item:hover .nav-tip {
  opacity: 1;
  transform: translateY(-50%) translateX(0);
}

/* 折叠/展开切换按钮：贴在侧边栏右缘 */
.collapse-btn {
  position: absolute;
  top: 50%;
  right: -11px;
  transform: translateY(-50%);
  width: 22px;
  height: 34px;
  border-radius: 6px;
  display: grid;
  place-items: center;
  background: var(--surface-panel);
  border: 1px solid var(--border-color);
  color: var(--text-muted);
  z-index: 20;
  transition: all var(--transition);
  box-shadow: var(--shadow-panel);
}
.collapse-btn:hover {
  color: var(--color-selected);
  border-color: var(--color-indicator);
  background: var(--surface-panel-2);
}
.collapse-btn svg { transition: transform var(--transition); }
/* 展开态箭头指向左（收起），折叠态指向右（展开） */
.sidebar:not(.collapsed) .collapse-btn svg { transform: rotate(-90deg); }
.sidebar.collapsed .collapse-btn svg { transform: rotate(90deg); }

.sidebar-bottom {
  margin-top: auto;
}
.theme-switcher {
  position: relative;
}
.theme-current {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: var(--sb-align);
  gap: 8px;
  padding: 9px var(--sb-pad-x);
  border-radius: var(--radius-md);
  background: var(--surface-panel-2);
  border: 1px solid var(--border-color);
  color: var(--text-base);
  font-size: 12px;
}
.theme-current:hover { border-color: var(--color-indicator); }
.theme-current-label { flex: 1; text-align: left; display: var(--label-display); }
.chev { transition: transform var(--transition); display: var(--label-display); }
.chev.open { transform: rotate(180deg); }
.theme-menu {
  position: absolute;
  bottom: var(--menu-bottom);
  left: var(--menu-left);
  right: var(--menu-right);
  width: var(--menu-width);
  padding: 8px;
  z-index: 40;
}
.theme-menu-title {
  font-size: 13px;
  padding: 4px 6px 8px;
  display: var(--label-display);
}
.theme-option {
  display: flex;
  align-items: center;
  gap: 9px;
  width: 100%;
  padding: 7px 6px;
  border-radius: var(--radius-sm);
  text-align: left;
  transition: background var(--transition);
}
.theme-option:hover { background: var(--surface-hover); }
.theme-option.selected { background: var(--surface-active); }
.theme-option-icon { color: var(--color-primary); display: grid; place-items: center; }
.theme-option-text { display: flex; flex-direction: column; flex: 1; }
.theme-option-name { font-size: 12px; color: var(--text-strong); font-weight: 600; }
.theme-option-desc { font-size: 10px; color: var(--text-muted); }
.theme-check { color: var(--color-selected); display: grid; place-items: center; }
.sidebar-status {
  display: var(--label-display);
  align-items: center;
  gap: 6px;
  font-size: 9px;
  color: var(--text-muted);
  margin-top: 12px;
  padding: 0 4px;
}
.pop-enter-active, .pop-leave-active { transition: all 160ms ease; }
.pop-enter-from, .pop-leave-to { opacity: 0; transform: translateY(8px); }

.content {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  display: flex;
}

/* ---------- 全局提示 ---------- */
.global-toast {
  position: fixed;
  right: 18px;
  bottom: 18px;
  z-index: 210;
  display: flex;
  align-items: center;
  gap: 10px;
  max-width: 460px;
  padding: 12px 14px;
  border-radius: var(--radius-md);
  background: var(--surface-panel);
  border: 1px solid color-mix(in srgb, var(--color-success) 32%, var(--border-color));
  box-shadow: 0 12px 36px rgba(0, 0, 0, 0.22);
}
.gt-check { width: 24px; height: 24px; border-radius: 50%; background: var(--color-success); color: #fff; display: grid; place-items: center; flex: 0 0 auto; }
.gt-text { flex: 1; min-width: 0; display: flex; flex-direction: column; line-height: 1.45; }
.gt-text b { font-size: 12px; color: var(--text-strong); }
.gt-text em { font-size: 10px; color: var(--text-muted); font-style: normal; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.gt-link { font-size: 11px; font-weight: 600; color: var(--color-selected); white-space: nowrap; }
.gt-link:hover { text-decoration: underline; }
.gt-close { width: 20px; height: 20px; border-radius: 5px; color: var(--text-muted); font-size: 11px; flex: 0 0 auto; }
.gt-close:hover { background: var(--surface-hover); color: var(--color-danger); }
.toast-enter-active, .toast-leave-active { transition: opacity 200ms ease, transform 200ms cubic-bezier(.4,0,.2,1); }
.toast-enter-from, .toast-leave-to { opacity: 0; transform: translateY(14px); }

/* ---------- 关闭确认弹窗 ---------- */
.close-dialog-mask {
  position: fixed;
  inset: 0;
  z-index: 500;
  display: grid;
  place-items: center;
  background: rgba(4, 8, 18, 0.55);
  backdrop-filter: blur(3px);
}
.close-dialog {
  width: 400px;
  max-width: calc(100vw - 40px);
  padding: 24px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  text-align: center;
}
.cd-icon {
  width: 44px;
  height: 44px;
  border-radius: 12px;
  display: grid;
  place-items: center;
  background: color-mix(in srgb, var(--color-primary) 13%, transparent);
  color: var(--color-primary);
}
.close-dialog h3 { margin: 0; font-size: 18px; color: var(--text-strong); }
.close-dialog p { margin: 0; font-size: 12px; color: var(--text-muted); line-height: 1.7; }
.cd-actions { display: flex; gap: 8px; flex-wrap: wrap; justify-content: center; margin-top: 8px; }

/* 编辑器全屏：进入时轻微淡入 */
.app-shell.fullscreen .editor { animation: editorIn 220ms ease; }
@keyframes editorIn { from { opacity: 0; } to { opacity: 1; } }

/* ---------- 托盘模式占位 ---------- */
.tray-placeholder {
  flex: 1;
  display: grid;
  place-items: center;
  padding: 24px;
  background:
    radial-gradient(circle at 50% 30%, color-mix(in srgb, var(--color-primary) 9%, transparent), transparent 55%),
    var(--surface-app);
}
.tray-card {
  max-width: 460px;
  padding: 30px 32px;
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: 10px;
}
.tray-icon {
  width: 54px;
  height: 54px;
  border-radius: 14px;
  display: grid;
  place-items: center;
  background: color-mix(in srgb, var(--color-primary) 13%, transparent);
  color: var(--color-primary);
  margin-bottom: 4px;
}
.tray-card .section-title { font-size: 20px; }
.tray-sub { font-size: 12px; color: var(--text-muted); line-height: 1.75; }
.tray-time {
  font-size: 32px;
  color: var(--color-badge);
  font-weight: 700;
  letter-spacing: 1px;
  margin: 4px 0;
}
.tray-actions { display: flex; gap: 9px; margin-top: 8px; flex-wrap: wrap; justify-content: center; }
.tray-hint {
  font-size: 10px;
  color: var(--text-muted);
  margin-top: 10px;
  padding-top: 12px;
  border-top: 1px solid var(--border-color);
  width: 100%;
}
.tray-hint kbd {
  display: inline-block;
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--surface-panel-2);
  border: 1px solid var(--border-color);
  font-size: 9px;
  color: var(--text-base);
}

/* ============================================================
   窄窗口降级：侧边栏强制收成纯图标条
   （复用折叠态的同一组变量，与手动折叠行为一致）
   ============================================================ */
@media (max-width: 1080px) {
  .sidebar {
    --sb-width: 58px;
    --sb-pad-x: 7px;
    --sb-align: center;
    --sb-pad-y: 11px 0;
    --label-display: none;
    --menu-width: 190px;
    --menu-left: calc(100% + 12px);
    --menu-right: auto;
    --menu-bottom: -4px;
    --indicator-left: -7px;
  }
  /* 窄窗口下已是图标态，隐藏切换按钮避免无效操作 */
  .collapse-btn { display: none; }
}

/* 超窄窗口：标题栏隐藏右侧状态芯片 */
@media (max-width: 720px) {
  .brand-tag { display: none; }
  .env-chip { display: none; }
}
</style>
