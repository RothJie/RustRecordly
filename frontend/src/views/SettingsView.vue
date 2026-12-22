<script setup>
import { ref, onMounted } from 'vue'
import AppIcon from '../components/AppIcon.vue'
import { theme as currentTheme } from '../stores/theme.js'
import { fps as recordFps } from '../stores/tray.js'
import { invoke } from '../api'

const activeGroup = ref('general')
const groups = [
  { id: 'general', icon: 'settings', label: '常规' },
  { id: 'record', icon: 'record', label: '录制' },
  { id: 'media', icon: 'video', label: '媒体' },
  { id: 'audio', icon: 'mic', label: '音频' },
  { id: 'hotkey', icon: 'editor', label: '快捷键' },
]

// 与 App.vue 共享主题：通过根元素 data-theme，这里直接读写
const themes = [
  { id: 'light', name: '浅色 · 规范', desc: '品牌蓝主主题', swatch: ['#ffffff', '#3363b6', '#006fd3', '#c73036'] },
  { id: 'dark', name: '深色', desc: '夜间护眼', swatch: ['#1a2231', '#5b8ce8', '#3d9bff', '#e04850'] },
  { id: 'midnight', name: '午夜蓝', desc: '高对比沉浸', swatch: ['#131c3a', '#4a7fd4', '#2f9be0', '#d9455f'] },
  { id: 'system', name: '跟随系统', desc: '自动匹配外观', swatch: ['linear-gradient(90deg,#ffffff 50%,#1a2231 50%)', '#5b8ce8', '#006fd3', '#c73036'] },
]
function chooseTheme(id) {
  currentTheme.value = id
}

// 真实保存目录（后端返回 recordings 目录）
const saveDir = ref('~/Recordly/recordings')
onMounted(async () => {
  const dirs = await invoke('get_storage_folders').catch(() => null)
  if (Array.isArray(dirs) && dirs[0]) saveDir.value = dirs[0]
})

// 持久化设置（本地 localStorage）
const toggles = ref(loadJSON('recordly:toggles', { autosave: true, crashRecovery: true, countdown: true, hardwareAccel: true, mic: true }))

const shortcuts = [
  { label: '播放 / 暂停', keys: 'Space' },
  { label: '在播放头处分割片段', keys: 'S' },
  { label: '删除选中对象', keys: 'Delete' },
  { label: '撤销 / 重做', keys: 'Ctrl+Z / Ctrl+Shift+Z' },
  { label: '复制片段', keys: 'Ctrl+D' },
  { label: '保存项目', keys: 'Ctrl+S' },
  { label: '逐秒定位播放头', keys: '← / →' },
  { label: '切换侧边栏', keys: 'Ctrl+B' },
  { label: '开始 / 停止录制', keys: 'Ctrl+Shift+R' },
]
const lang = ref(localStorage.getItem('recordly:lang') || '简体中文')
const startup = ref(localStorage.getItem('recordly:startup') || '打开首页')
const saved = ref(false)

function loadJSON(key, fallback) {
  try {
    const v = JSON.parse(localStorage.getItem(key) || 'null')
    return v && typeof v === 'object' ? v : fallback
  } catch {
    return fallback
  }
}

function saveSettings() {
  localStorage.setItem('recordly:toggles', JSON.stringify(toggles.value))
  localStorage.setItem('recordly:lang', lang.value)
  localStorage.setItem('recordly:startup', startup.value)
  localStorage.setItem('recordly:fps', String(recordFps.value))
  saved.value = true
  setTimeout(() => (saved.value = false), 2000)
}

function resetSettings() {
  toggles.value = { autosave: true, crashRecovery: true, countdown: true, hardwareAccel: true, mic: true }
  lang.value = '简体中文'
  startup.value = '打开首页'
  recordFps.value = 30
}
</script>

<template>
  <div class="view-scroll">
    <div class="view-inner">
      <div class="page-head">
        <h1 class="section-title page-title">偏好设置</h1>
        <p class="page-desc">配置保存在本地，重启后依然生效。</p>
      </div>

      <div class="settings-layout">
        <!-- 分组导航 -->
        <aside class="group-nav card">
          <button
            v-for="g in groups" :key="g.id"
            class="group-item" :class="{ active: activeGroup === g.id }"
            @click="activeGroup = g.id"
          >
            <AppIcon :name="g.icon" :size="17" /> {{ g.label }}
          </button>
        </aside>

        <!-- 设置内容 -->
        <div class="settings-content">
          <!-- 常规 -->
          <template v-if="activeGroup === 'general'">
            <section class="card settings-card">
              <h2 class="section-title card-title">外观主题</h2>
              <p class="card-desc">选择应用外观，主要主题严格遵循 UI 设计规范色彩体系。</p>
              <div class="theme-grid">
                <button
                  v-for="t in themes" :key="t.id"
                  class="theme-card" :class="{ active: currentTheme === t.id }"
                  @click="chooseTheme(t.id)"
                >
                  <div class="theme-preview" :style="{ background: t.swatch[0] }">
                    <div class="mini-titlebar"></div>
                    <div class="mini-body">
                      <span class="mini-side" :style="{ background: t.swatch[1] }"></span>
                      <span class="mini-main">
                        <i :style="{ background: t.swatch[1] }"></i>
                        <i :style="{ background: t.swatch[2] }"></i>
                        <i :style="{ background: t.swatch[3] }"></i>
                      </span>
                    </div>
                  </div>
                  <div class="theme-card-info">
                    <span class="theme-card-name">{{ t.name }}</span>
                    <span class="theme-card-desc">{{ t.desc }}</span>
                  </div>
                  <span v-if="currentTheme === t.id" class="theme-card-check"><AppIcon name="check" :size="13" /></span>
                </button>
              </div>

              <div class="spec-note">
                <div class="spec-note-head"><AppIcon name="effects" :size="15" /> 当前主主题 · 设计规范色板</div>
                <div class="swatches">
                  <div class="swatch"><span style="background:#3363b6"></span><b>主色</b><em class="font-data">#3363B6</em></div>
                  <div class="swatch"><span style="background:rgba(255,255,255,.9);border:1px solid #d8e0ee"></span><b>背景</b><em class="font-data">rgba(255,255,255,.9)</em></div>
                  <div class="swatch"><span style="background:#006fd3"></span><b>选中</b><em class="font-data">#006FD3</em></div>
                  <div class="swatch"><span style="background:#799bd4"></span><b>指示线</b><em class="font-data">#799BD4</em></div>
                  <div class="swatch"><span style="background:#c73036"></span><b>徽章</b><em class="font-data">#C73036</em></div>
                </div>
                <div class="font-specs">
                  <span><b>标题</b> Rajdhani + 微软雅黑</span>
                  <span><b>数据</b> Share Tech Mono</span>
                  <span><b>正文</b> 微软雅黑</span>
                </div>
              </div>
            </section>

            <section class="card settings-card">
              <h2 class="section-title card-title">语言与启动</h2>
              <div class="setting-row">
                <div class="setting-info"><span class="setting-label">界面语言</span><span class="setting-desc">应用显示语言</span></div>
                <select v-model="lang" class="select narrow"><option>简体中文</option><option>English</option><option>日本語</option></select>
              </div>
              <div class="setting-row">
                <div class="setting-info"><span class="setting-label">启动行为</span><span class="setting-desc">打开应用时显示的页面</span></div>
                <select v-model="startup" class="select narrow"><option>打开首页</option><option>新建项目</option><option>恢复上次项目</option></select>
              </div>
              <div class="setting-row">
                <div class="setting-info"><span class="setting-label">自动保存</span><span class="setting-desc">编辑时定期保存项目快照</span></div>
                <button class="switch" :class="{ on: toggles.autosave }" @click="toggles.autosave = !toggles.autosave"></button>
              </div>
              <div class="setting-row">
                <div class="setting-info"><span class="setting-label">崩溃恢复</span><span class="setting-desc">异常退出后提示恢复项目</span></div>
                <button class="switch" :class="{ on: toggles.crashRecovery }" @click="toggles.crashRecovery = !toggles.crashRecovery"></button>
              </div>
            </section>
          </template>

          <!-- 录制 -->
          <template v-else-if="activeGroup === 'record'">
            <section class="card settings-card">
              <h2 class="section-title card-title">录制设置</h2>
              <div class="setting-row">
                <div class="setting-info"><span class="setting-label">默认保存目录</span><span class="setting-desc">录制文件存放位置</span></div>
                <div class="path-input font-data selectable" :title="saveDir"><AppIcon name="folder" :size="14" /> <span class="ellipsis">{{ saveDir }}</span></div>
              </div>
              <div class="setting-row">
                <div class="setting-info"><span class="setting-label">倒计时</span><span class="setting-desc">录制开始前倒数 3 秒</span></div>
                <button class="switch" :class="{ on: toggles.countdown }" @click="toggles.countdown = !toggles.countdown"></button>
              </div>
              <div class="setting-row">
                <div class="setting-info"><span class="setting-label">默认帧率</span><span class="setting-desc">新建录制使用的帧率</span></div>
                <select v-model.number="recordFps" class="select narrow"><option :value="60">60 fps</option><option :value="30">30 fps</option><option :value="120">120 fps</option></select>
              </div>
            </section>
          </template>

          <!-- 媒体 -->
          <template v-else-if="activeGroup === 'media'">
            <section class="card settings-card">
              <h2 class="section-title card-title">媒体库</h2>
              <div class="setting-row">
                <div class="setting-info"><span class="setting-label">录制目录</span><span class="setting-desc">所有录制产物存放位置</span></div>
                <button class="btn btn-ghost btn-sm" @click="invoke('open_storage_folder', { kind: 'videos' })"><AppIcon name="folder" :size="14" /> 打开</button>
              </div>
              <div class="setting-row">
                <div class="setting-info"><span class="setting-label">缓存目录</span><span class="setting-desc">缩略图与导出叠加图</span></div>
                <button class="btn btn-ghost btn-sm" @click="invoke('open_storage_folder', { kind: 'cache' })"><AppIcon name="folder" :size="14" /> 打开</button>
              </div>
              <div class="setting-row">
                <div class="setting-info"><span class="setting-label">自动保存编辑项目</span><span class="setting-desc">导出或按 Ctrl+S 时保存时间轴</span></div>
                <button class="switch" :class="{ on: toggles.autosave }" @click="toggles.autosave = !toggles.autosave"></button>
              </div>
            </section>
          </template>

          <!-- 音频 -->
          <template v-else-if="activeGroup === 'audio'">
            <section class="card settings-card">
              <h2 class="section-title card-title">音频</h2>
              <div class="setting-row">
                <div class="setting-info"><span class="setting-label">麦克风</span><span class="setting-desc">录制时采集系统默认麦克风（可单独开启）</span></div>
                <button class="switch" :class="{ on: toggles.mic }" @click="toggles.mic = !toggles.mic"></button>
              </div>
              <div class="setting-row">
                <div class="setting-info"><span class="setting-label">系统音频</span><span class="setting-desc">当前采集后端暂不支持系统回环音频</span></div>
                <span class="badge-na font-data">不支持</span>
              </div>
              <div class="setting-row">
                <div class="setting-info"><span class="setting-label">片段音量</span><span class="setting-desc">在编辑器右侧属性面板逐片段调整（0–2×）</span></div>
                <span class="badge-ok font-data">编辑器内</span>
              </div>
            </section>
          </template>

          <!-- 快捷键 -->
          <template v-else-if="activeGroup === 'hotkey'">
            <section class="card settings-card">
              <h2 class="section-title card-title">键盘快捷键</h2>
              <div class="shortcut-row" v-for="s in shortcuts" :key="s.keys">
                <span class="shortcut-label">{{ s.label }}</span>
                <span class="shortcut-keys font-data"><kbd v-for="k in s.keys.split('+')" :key="k">{{ k }}</kbd></span>
              </div>
              <p class="card-desc shortcut-note">以上快捷键在编辑器中生效；录制快捷键为 Ctrl+Shift+R（开始/停止）、Ctrl+Shift+M（暂停/继续）。</p>
            </section>
          </template>

          <template v-else>
            <section class="card settings-card">
              <h2 class="section-title card-title">{{ groups.find(g=>g.id===activeGroup)?.label }}</h2>
              <p class="card-desc">更多设置将在后续版本接入。</p>
            </section>
          </template>

          <div class="settings-actions">
            <button class="btn btn-ghost" @click="resetSettings"><AppIcon name="undo" :size="15" /> 恢复默认设置</button>
            <button class="btn btn-primary" @click="saveSettings">
              <AppIcon :name="saved ? 'check' : 'save'" :size="15" /> {{ saved ? '已保存' : '保存更改' }}
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.view-scroll { width: 100%; height: 100%; overflow-y: auto; }
.view-inner { padding: clamp(16px, 2.2vw, 32px) clamp(16px, 2.6vw, 40px) clamp(28px, 4vh, 48px); }
.page-head { margin-bottom: clamp(14px, 1.6vh, 20px); }
.page-title { font-size: clamp(22px, 2vw, 28px); }
.page-desc { color: var(--text-muted); font-size: 12px; margin-top: 4px; }

.settings-layout { display: grid; grid-template-columns: clamp(150px, 14vw, 190px) minmax(0, 1fr); gap: clamp(14px, 1.4vw, 20px); align-items: start; }
.group-nav { padding: 10px; display: flex; flex-direction: column; gap: 3px; position: sticky; top: 0; }
.group-item { display: flex; align-items: center; gap: 10px; padding: 10px 12px; border-radius: var(--radius-md); font-size: 13px; color: var(--text-muted); text-align: left; transition: all var(--transition); }
.group-item:hover { background: var(--surface-hover); color: var(--text-base); }
.group-item.active { background: var(--surface-active); color: var(--color-selected); font-weight: 600; }

.settings-content { display: flex; flex-direction: column; gap: clamp(12px, 1.2vw, 16px); min-width: 0; }
.settings-card { padding: clamp(15px, 1.4vw, 22px); }
.card-title { font-size: clamp(17px, 1.4vw, 19px); margin-bottom: 4px; }
.card-desc { font-size: 11px; color: var(--text-muted); margin-bottom: clamp(13px, 1.3vw, 18px); }

/* Theme grid：列数随宽度自动增减 */
.theme-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(230px, 100%), 1fr)); gap: clamp(11px, 1vw, 14px); }
.theme-card { position: relative; border-radius: var(--radius-md); border: 2px solid var(--border-color); overflow: hidden; text-align: left; background: var(--surface-panel-2); transition: all var(--transition); }
.theme-card:hover { border-color: var(--color-indicator); transform: translateY(-2px); }
.theme-card.active { border-color: var(--color-selected); box-shadow: 0 0 0 3px color-mix(in srgb, var(--color-selected) 14%, transparent); }
.theme-preview { height: 92px; padding: 10px; display: flex; flex-direction: column; gap: 7px; }
.mini-titlebar { height: 8px; border-radius: 3px; background: rgba(128,128,128,.25); width: 40%; }
.mini-body { flex: 1; display: flex; gap: 6px; }
.mini-side { width: 22%; border-radius: 3px; opacity: .8; }
.mini-main { flex: 1; display: flex; flex-direction: column; gap: 5px; }
.mini-main i { height: 7px; border-radius: 3px; opacity: .8; }
.mini-main i:nth-child(1) { width: 70%; } .mini-main i:nth-child(2) { width: 90%; } .mini-main i:nth-child(3) { width: 50%; }
.theme-card-info { display: flex; flex-direction: column; padding: 9px 11px; }
.theme-card-name { font-size: 12px; font-weight: 600; color: var(--text-strong); }
.theme-card-desc { font-size: 10px; color: var(--text-muted); }
.theme-card-check { position: absolute; top: 8px; right: 8px; width: 22px; height: 22px; border-radius: 50%; background: var(--color-selected); color: #fff; display: grid; place-items: center; }

/* Spec note */
.spec-note { margin-top: 18px; padding: 15px; border-radius: var(--radius-md); background: var(--surface-panel-2); border: 1px solid var(--border-color); }
.spec-note-head { display: flex; align-items: center; gap: 7px; font-size: 12px; font-weight: 700; color: var(--color-primary); margin-bottom: 13px; }
.swatches { display: flex; flex-wrap: wrap; gap: 14px; }
.swatch { display: flex; flex-direction: column; align-items: center; gap: 4px; width: 92px; }
.swatch span { width: 100%; height: 30px; border-radius: 6px; box-shadow: inset 0 0 0 1px rgba(0,0,0,.05); }
.swatch b { font-size: 10px; color: var(--text-base); }
.swatch em { font-size: 9px; color: var(--text-muted); font-style: normal; }
.font-specs { display: flex; flex-wrap: wrap; gap: 18px; margin-top: 15px; padding-top: 13px; border-top: 1px solid var(--border-color); font-size: 11px; color: var(--text-base); }
.font-specs b { color: var(--color-primary); margin-right: 6px; }

/* Setting rows */
.setting-row { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 13px 0; }
.setting-row + .setting-row { border-top: 1px solid var(--border-color); }
.setting-info { display: flex; flex-direction: column; }
.setting-label { font-size: 13px; color: var(--text-strong); font-weight: 600; }
.setting-desc { font-size: 11px; color: var(--text-muted); margin-top: 2px; }
.select.narrow { width: 150px; }
.path-input { display: flex; align-items: center; gap: 7px; padding: 8px 10px; border-radius: var(--radius-md); background: var(--surface-inset); border: 1px solid var(--border-color); font-size: 11px; color: var(--text-base); width: 260px; }

.placeholder-box { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 30px; border-radius: var(--radius-md); background: var(--surface-panel-2); color: var(--color-primary); margin-bottom: 12px; }
.placeholder-box span { font-size: 13px; font-weight: 600; color: var(--text-strong); }
.placeholder-box em { font-size: 9px; color: var(--text-muted); font-style: normal; }

.settings-actions { display: flex; justify-content: flex-end; gap: 10px; flex-wrap: wrap; }

.badge-na, .badge-ok { font-size: 9px; padding: 3px 8px; border-radius: 4px; white-space: nowrap; }
.badge-na { color: var(--text-muted); background: var(--surface-panel-2); border: 1px solid var(--border-color); }
.badge-ok { color: var(--color-success); background: color-mix(in srgb, var(--color-success) 12%, transparent); border: 1px solid color-mix(in srgb, var(--color-success) 30%, transparent); }
.shortcut-row { display: flex; align-items: center; justify-content: space-between; padding: 9px 2px; border-bottom: 1px solid var(--border-color); }
.shortcut-row:last-of-type { border-bottom: 0; }
.shortcut-label { font-size: 12px; color: var(--text-base); }
.shortcut-keys { display: flex; gap: 4px; }
.shortcut-keys kbd { font-size: 10px; padding: 3px 7px; border-radius: 4px; background: var(--surface-panel-2); border: 1px solid var(--border-color); color: var(--text-strong); font-family: var(--font-data); }
.shortcut-note { margin-top: 10px; line-height: 1.6; }

@media (max-width: 900px) {
  .settings-layout { grid-template-columns: minmax(0, 1fr); }
  .group-nav {
    position: static;
    flex-direction: row;
    overflow-x: auto;
    gap: 5px;
  }
  .group-item { white-space: nowrap; flex: 0 0 auto; }
}
</style>
