<script setup>
import { ref, computed, onMounted } from 'vue'
import AppIcon from '../components/AppIcon.vue'
import CollectionPicker from '../components/CollectionPicker.vue'
import { collections, collectionStats } from '../stores/assets.js'
import { invoke } from '../api'
import {
  source, micOn, systemAudioOn, cameraOn, countdownSeconds, fps, quality,
  targetCollectionId, recState, marks, timeDisplay, lastError,
  startRecording, stopRecording, resetRecording, addMark, registeredAsset,
} from '../stores/tray.js'

const emit = defineEmits(['openLibrary'])

const mouseTrackOn = ref(true)
const showCollectionPicker = ref(false)

const targetCollection = computed(() => collections.value.find((c) => c.id === targetCollectionId.value) || null)

const sources = [
  { id: 'screen', icon: 'desktop', label: '全屏录制', desc: '主显示器 · Windows Graphics Capture', enabled: true },
  { id: 'window', icon: 'window', label: '窗口录制', desc: '即将支持', enabled: false },
  { id: 'region', icon: 'crop', label: '区域录制', desc: '即将支持', enabled: false },
]

// ---------------- 状态机（委托给全局托盘 store，真实 ffmpeg 后端） ----------------
const state = recState

const stateLabel = computed(() => ({
  idle: '待机', countdown: '倒计时', recording: '录制中',
  stopping: '封装中', done: '已完成',
})[state.value])

// 后端 ffmpeg 管线不支持系统回环音频与摄像头叠加
const systemAudioSupported = false
const cameraSupported = false

// 真实保存目录（后端返回 recordings 目录）
const saveDir = ref('~/Recordly/recordings')
onMounted(async () => {
  const dirs = await invoke('get_storage_folders').catch(() => null)
  if (Array.isArray(dirs) && dirs[0]) saveDir.value = dirs[0]
})

function start() { startRecording() }
function stop() { stopRecording() }
function reset() { resetRecording() }

</script>

<template>
  <div class="view-scroll">
    <div class="view-inner">
      <div class="page-head">
        <div>
          <h1 class="section-title page-title">录制中心</h1>
          <p class="page-desc">配置采集参数，开始录制后应用最小化到托盘，由悬浮控制条接管。</p>
        </div>
        <div class="state-chip" :class="state">
          <span class="state-dot"></span>
          <span class="font-data">{{ stateLabel }}</span>
        </div>
      </div>

      <div class="rec-layout">
        <!-- 左：核心操作 + 参数 -->
        <div class="rec-main">
          <!-- 开始录制 -->
          <section class="start-card card">
            <div class="start-info">
              <div class="start-title font-heading">
                {{ state === 'idle' ? '准备开始录制' : state === 'done' ? '录制已完成' : '录制进行中' }}
              </div>
              <div class="start-sub">
                <template v-if="state === 'idle'">
                  将录制 {{ sources.find(s => s.id === source)?.label }} ·
                  {{ fps }} FPS · {{ quality === 'high' ? 'CRF 18' : quality === 'standard' ? 'CRF 23' : 'CRF 28' }}
                </template>
                <template v-else-if="state === 'done'">
                  素材已归档到「{{ targetCollection?.name }}」
                </template>
                <template v-else>
                  录制时长 <b class="font-data">{{ timeDisplay }}</b>
                  <span v-if="marks.length" class="marks-count font-data">· {{ marks.length }} 个标记</span>
                </template>
              </div>
            </div>
            <div class="start-actions">
              <template v-if="state === 'idle' || state === 'done'">
                <button class="btn btn-primary start-btn" @click="start">
                  <span class="start-dot"></span> {{ state === 'done' ? '重新录制' : '开始录制' }}
                </button>
              </template>
              <template v-else>
                <button class="btn btn-danger" @click="stop" :disabled="state === 'stopping'">
                  <AppIcon name="stop" :size="14" /> {{ state === 'stopping' ? '封装中…' : '停止录制' }}
                </button>
              </template>
            </div>
          </section>

          <!-- 录制源 -->
          <section class="panel card">
            <h2 class="section-title panel-title">
              录制源
              <span class="panel-note">录屏就是录屏幕 —— 选一个来源</span>
            </h2>
            <div class="source-list">
              <button
                v-for="s in sources"
                :key="s.id"
                class="source-item"
                :class="{ active: source === s.id, off: !s.enabled }"
                :disabled="!s.enabled"
                :title="s.enabled ? s.label : '即将支持'"
                @click="s.enabled && (source = s.id)"
              >
                <span class="source-icon"><AppIcon :name="s.icon" :size="20" /></span>
                <span class="source-text">
                  <span class="source-label">{{ s.label }}</span>
                  <span class="source-desc font-data">{{ s.desc }}</span>
                </span>
                <span class="radio"></span>
              </button>
            </div>
          </section>

          <!-- 采集内容 -->
          <section class="panel card">
            <h2 class="section-title panel-title">采集内容</h2>
            <div class="toggle-list">
              <div class="toggle-row">
                <span class="toggle-icon"><AppIcon name="mic" :size="17" /></span>
                <span class="toggle-label">麦克风</span>
                <button class="switch" :class="{ on: micOn }" @click="micOn = !micOn"></button>
              </div>
              <div class="toggle-row">
                <span class="toggle-icon"><AppIcon name="volume" :size="17" /></span>
                <span class="toggle-label">系统音频 <em class="toggle-note">即将支持</em></span>
                <button class="switch" :class="{ on: systemAudioOn }" :disabled="!systemAudioSupported" @click="systemAudioOn = !systemAudioOn"></button>
              </div>
              <div class="toggle-row">
                <span class="toggle-icon"><AppIcon name="camera" :size="17" /></span>
                <span class="toggle-label">摄像头叠加 <em class="toggle-note">即将支持</em></span>
                <button class="switch" :class="{ on: cameraOn }" :disabled="!cameraSupported" @click="cameraOn = !cameraOn"></button>
              </div>
              <div class="toggle-row">
                <span class="toggle-icon"><AppIcon name="effects" :size="17" /></span>
                <span class="toggle-label">鼠标轨迹追踪</span>
                <button class="switch" :class="{ on: mouseTrackOn }" @click="mouseTrackOn = !mouseTrackOn"></button>
              </div>
            </div>
          </section>
        </div>

        <!-- 右：输出参数 -->
        <div class="rec-config">
          <section class="panel card">
            <h2 class="section-title panel-title">输出参数</h2>
            <div class="field">
              <label>帧率</label>
              <div class="seg">
                <button v-for="f in ['30', '60', '120']" :key="f" :class="{ active: fps === f }" @click="fps = f" class="font-data">{{ f }}</button>
              </div>
            </div>
            <div class="field">
              <label>画质预设</label>
              <select v-model="quality" class="select">
                <option value="high">高质量 · CRF 18</option>
                <option value="standard">标准 · CRF 23</option>
                <option value="draft">草稿 · CRF 28</option>
              </select>
            </div>
            <div class="field">
              <label>归属素材集 <span class="req">*</span></label>
              <button class="collection-select" @click="showCollectionPicker = true">
                <span class="cs-icon"><AppIcon name="layers" :size="15" /></span>
                <span class="cs-text">
                  <span class="cs-name">{{ targetCollection?.name || '未选择素材集' }}</span>
                  <span class="cs-meta font-data selectable">
                    {{ targetCollection ? collectionStats(targetCollection.id).count : 0 }} 项 · 录完可在此找到
                  </span>
                </span>
                <AppIcon name="chevronDown" :size="14" class="cs-chev" />
              </button>
              <span class="field-hint">录制产物会登记到这个素材集，录完可随时在素材库中找到并复用</span>
            </div>
            <div class="field">
              <label>保存目录</label>
              <div class="path-input font-data selectable" :title="saveDir">
                <AppIcon name="folder" :size="14" /> <span class="ellipsis">{{ saveDir }}</span>
              </div>
            </div>
            <div class="field">
              <label>倒计时</label>
              <div class="seg">
                <button
                  v-for="c in [0, 3, 5, 10]"
                  :key="c"
                  :class="{ active: countdownSeconds === c }"
                  @click="countdownSeconds = c"
                  class="font-data"
                >{{ c === 0 ? '关闭' : c + 's' }}</button>
              </div>
            </div>
          </section>

          <!-- 快捷键 -->
          <section class="panel card">
            <h2 class="section-title panel-title">全局快捷键</h2>
            <div class="hotkey-list font-data">
              <div class="hk-row"><span>开始 / 停止</span><span><kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>R</kbd></span></div>
              <div class="hk-row"><span>添加标记</span><span><kbd>M</kbd></span></div>
            </div>
          </section>

          <!-- 登记成功 -->
          <div v-if="registeredAsset" class="registered-toast">
            <span class="rt-check"><AppIcon name="check" :size="14" /></span>
            <span class="rt-text">
              <b>已登记到「{{ targetCollection?.name }}」</b>
              <em class="font-data">{{ registeredAsset.name }}</em>
            </span>
            <button class="rt-link" @click="emit('openLibrary')">去素材库 →</button>
          </div>
        </div>
      </div>
    </div>

    <CollectionPicker
      :visible="showCollectionPicker"
      :selected-id="targetCollectionId"
      mode="target"
      @cancel="showCollectionPicker = false"
      @change="targetCollectionId = $event"
    />
  </div>
</template>

<style scoped>
.view-scroll { width: 100%; height: 100%; overflow-y: auto; }
.view-inner { padding: clamp(16px, 2.2vw, 32px) clamp(16px, 2.6vw, 40px) clamp(28px, 4vh, 48px); }
.page-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; margin-bottom: clamp(14px, 1.6vh, 20px); flex-wrap: wrap; }
.page-title { font-size: clamp(22px, 2vw, 28px); }
.page-desc { color: var(--text-muted); font-size: 12px; margin-top: 4px; }
.state-chip {
  display: inline-flex; align-items: center; gap: 8px; padding: 7px 13px;
  border-radius: 999px; font-size: 11px; background: var(--surface-panel-2);
  border: 1px solid var(--border-color); color: var(--text-muted);
}
.state-dot { width: 8px; height: 8px; border-radius: 50%; background: var(--text-muted); }
.state-chip.recording .state-dot { background: var(--color-recording); animation: pulse 1.2s infinite; }
.state-chip.recording { color: var(--color-recording); border-color: var(--color-recording); }
.state-chip.paused .state-dot,
.state-chip.countdown .state-dot { background: var(--color-warning); }
.state-chip.done .state-dot { background: var(--color-success); }
@keyframes pulse { 50% { box-shadow: 0 0 0 5px color-mix(in srgb, var(--color-recording) 25%, transparent); } }

/* 两栏布局 */
.rec-layout { display: grid; grid-template-columns: minmax(0, 1.55fr) minmax(290px, 0.85fr); gap: clamp(14px, 1.4vw, 20px); align-items: start; }
.rec-main { display: flex; flex-direction: column; gap: clamp(12px, 1.2vh, 16px); min-width: 0; }
.rec-config { display: flex; flex-direction: column; gap: clamp(12px, 1.2vh, 16px); min-width: 0; }
.panel { padding: clamp(14px, 1.2vw, 18px); }
.panel-title { font-size: 16px; margin-bottom: 13px; display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; }
.panel-note { font-size: 10px; font-weight: 400; color: var(--text-muted); }

/* 开始卡片 */
.start-card { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: clamp(16px, 1.6vw, 22px); flex-wrap: wrap; }
.start-info { min-width: 0; }
.start-title { font-size: clamp(19px, 1.7vw, 23px); color: var(--text-strong); }
.start-sub { font-size: 12px; color: var(--text-muted); margin-top: 5px; }
.start-sub b { color: var(--color-selected); font-size: 13px; }
.marks-count { color: var(--color-warning); margin-left: 6px; }
.start-actions { display: flex; gap: 9px; flex-wrap: wrap; }
.start-btn { min-width: 148px; }
.start-dot { width: 11px; height: 11px; border-radius: 50%; background: currentColor; }

/* 录制源 */
.source-list { display: flex; flex-direction: column; gap: 7px; }
.source-item {
  display: flex; align-items: center; gap: 11px; padding: 10px 11px;
  border-radius: var(--radius-md); border: 1px solid var(--border-color);
  background: var(--surface-panel-2); text-align: left; transition: all var(--transition);
}
.source-item:hover { border-color: var(--color-indicator); }
.source-item.active { border-color: var(--color-selected); background: var(--surface-active); }
.source-icon { width: 34px; height: 34px; border-radius: 8px; display: grid; place-items: center; background: var(--surface-panel); color: var(--color-primary); flex: 0 0 auto; }
.source-item.active .source-icon { background: var(--color-primary); color: var(--text-on-primary); }
.source-text { display: flex; flex-direction: column; flex: 1; min-width: 0; }
.source-label { font-size: 13px; font-weight: 600; color: var(--text-strong); }
.source-desc { font-size: 10px; color: var(--text-muted); }
.radio { width: 15px; height: 15px; border-radius: 50%; border: 2px solid var(--border-strong); flex: 0 0 auto; }
.source-item.off { opacity: .45; cursor: not-allowed; }
.source-item.off:hover { border-color: var(--border-color); }
.source-item.off .source-icon { background: var(--surface-panel); color: var(--text-muted); }
.toggle-note { font-style: normal; font-size: 9px; color: var(--text-muted); border: 1px solid var(--border-strong); border-radius: 3px; padding: 0 4px; margin-left: 6px; }
.switch:disabled { opacity: .4; cursor: not-allowed; }
.source-item.active .radio { border-color: var(--color-selected); box-shadow: inset 0 0 0 3px var(--surface-panel-2); background: var(--color-selected); }

/* 开关 */
.toggle-list { display: flex; flex-direction: column; }
.toggle-row { display: flex; align-items: center; gap: 10px; padding: 8px 0; }
.toggle-row + .toggle-row { border-top: 1px solid var(--border-color); }
.toggle-icon { color: var(--color-primary); display: grid; place-items: center; }
.toggle-label { flex: 1; font-size: 12px; color: var(--text-base); }

/* 字段 */
.field { margin-bottom: 12px; }
.field:last-child { margin-bottom: 0; }
.field label { display: block; font-size: 11px; color: var(--text-muted); margin-bottom: 6px; }
.req { color: var(--color-badge); }
.field-hint { display: block; font-size: 10px; color: var(--text-muted); margin-top: 6px; line-height: 1.6; }
.seg { display: flex; gap: 5px; }
.seg button { flex: 1; padding: 7px; border-radius: 6px; background: var(--surface-panel-2); border: 1px solid var(--border-color); font-size: 12px; color: var(--text-base); }
.seg button.active { background: var(--color-primary); color: var(--text-on-primary); border-color: var(--color-primary); }
.path-input { display: flex; align-items: center; gap: 7px; padding: 8px 10px; border-radius: var(--radius-md); background: var(--surface-inset); border: 1px solid var(--border-color); font-size: 11px; color: var(--text-base); }

/* 素材集选择 */
.collection-select {
  width: 100%; display: flex; align-items: center; gap: 10px;
  padding: 8px 10px; border-radius: var(--radius-md);
  background: var(--surface-inset); border: 1px solid var(--border-color);
  transition: all var(--transition); text-align: left;
}
.collection-select:hover { border-color: var(--color-indicator); background: var(--surface-hover); }
.cs-icon { width: 26px; height: 26px; border-radius: 6px; flex: 0 0 auto; display: grid; place-items: center; background: var(--color-primary); color: var(--text-on-primary); }
.cs-text { flex: 1; min-width: 0; display: flex; flex-direction: column; line-height: 1.35; }
.cs-name { font-size: 12px; font-weight: 600; color: var(--text-strong); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cs-meta { font-size: 9px; color: var(--text-muted); }
.cs-chev { color: var(--text-muted); flex: 0 0 auto; }

/* 快捷键表 */
.hotkey-list { display: flex; flex-direction: column; gap: 2px; }
.hk-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 7px 0; font-size: 11px; color: var(--text-base); }
.hk-row + .hk-row { border-top: 1px solid var(--border-color); }
kbd { display: inline-block; padding: 1px 5px; border-radius: 4px; background: var(--surface-panel-2); border: 1px solid var(--border-color); font-family: var(--font-data); font-size: 10px; color: var(--text-base); }

/* 登记成功提示 */
.registered-toast {
  display: flex; align-items: center; gap: 10px;
  padding: 11px 14px; border-radius: var(--radius-md);
  background: color-mix(in srgb, var(--color-success) 10%, transparent);
  border: 1px solid color-mix(in srgb, var(--color-success) 28%, transparent);
}
.rt-check { width: 22px; height: 22px; border-radius: 50%; background: var(--color-success); color: #fff; display: grid; place-items: center; flex: 0 0 auto; }
.rt-text { flex: 1; min-width: 0; display: flex; flex-direction: column; line-height: 1.4; }
.rt-text b { font-size: 12px; color: var(--text-strong); }
.rt-text em { font-size: 9px; color: var(--text-muted); font-style: normal; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rt-link { font-size: 11px; font-weight: 600; color: var(--color-selected); white-space: nowrap; }
.rt-link:hover { text-decoration: underline; }

@media (max-width: 1180px) {
  .rec-layout { grid-template-columns: 1fr; }
}
</style>
