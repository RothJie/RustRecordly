<script setup>
import { ref, computed } from 'vue'
import AppIcon from '../components/AppIcon.vue'
import AssetLibrary from '../components/AssetLibrary.vue'
import { currentProject } from '../stores/project.js'
import { assets as libraryAssets, ASSET_KINDS } from '../stores/assets.js'

const emit = defineEmits(['navigate'])

const leftTab = ref('media')
const playing = ref(false)
const playhead = ref(34) // 百分比
const selectedClip = ref('c1')
const zoom = ref(100)

// 素材库弹层开关
const showLibrary = ref(false)
// 本项目已引用的素材（refCount > 0 表示被项目引用）
const projectAssets = computed(() => libraryAssets.value.filter((a) => (a.refCount || 0) > 0))

function openLibrary() { showLibrary.value = true }
function onImported(ids) {
  showLibrary.value = false
  // 导入后自动选中第一个，便于在属性面板查看
  if (ids.length) selectedClip.value = ids[0]
}

// 当前打开的项目；未创建/未打开时回落到演示项目
const projectName = computed(() => currentProject.value?.name || '产品演示 · Q4 发布')
const isDirty = computed(() => currentProject.value?.dirty ?? true)

const leftTabs = [
  { id: 'media', icon: 'layers', label: '素材' },
  { id: 'caption', icon: 'text', label: '字幕' },
  { id: 'annotation', icon: 'effects', label: '标注' },
  { id: 'effect', icon: 'zoomIn', label: '效果' },
]

const tracks = [  { id: 'v1', kind: 'video', name: '视频 1', locked: false, muted: false, visible: true, clips: [
      { id: 'c1', label: 'screen_rec_01.mp4', start: 2, width: 30, color: 'var(--track-video)' },
      { id: 'c2', label: 'screen_rec_01.mp4', start: 33, width: 26, color: 'var(--track-video)' },
  ]},
  { id: 'cam', kind: 'camera', name: '摄像头', locked: false, muted: false, visible: true, clips: [
      { id: 'c3', label: 'camera_overlay', start: 2, width: 57, color: 'var(--track-camera)' },
  ]},
  { id: 'a1', kind: 'audio', name: '音频 1', locked: false, muted: false, visible: true, clips: [
      { id: 'c4', label: 'voiceover.mp3', start: 2, width: 36, color: 'var(--track-audio)' },
      { id: 'c5', label: 'voiceover.mp3', start: 39, width: 20, color: 'var(--track-audio)' },
  ]},
  { id: 'a2', kind: 'audio', name: '音乐', locked: true, muted: true, visible: true, clips: [
      { id: 'c6', label: 'bgm_lofi.mp3', start: 0, width: 62, color: 'var(--track-audio)' },
  ]},
  { id: 'cap', kind: 'caption', name: '字幕', locked: false, muted: false, visible: true, clips: [
      { id: 'c7', label: '01 欢迎观看本教程', start: 4, width: 14, color: 'var(--track-caption)' },
      { id: 'c8', label: '02 首先我们打开设置', start: 22, width: 18, color: 'var(--track-caption)' },
  ]},
]

const timeDisplay = computed(() => {
  const totalSec = Math.round((playhead.value / 100) * 62)
  const m = String(Math.floor(totalSec / 60)).padStart(2, '0')
  const s = String(totalSec % 60).padStart(2, '0')
  const f = String(Math.floor((playhead.value / 100) * 62 * 30) % 30).padStart(2, '0')
  return `${m}:${s}:${f}`
})

const selectedClipInfo = computed(() => {
  for (const t of tracks) {
    const c = t.clips.find(x => x.id === selectedClip.value)
    if (c) return { clip: c, track: t }
  }
  return null
})

function togglePlay() { playing.value = !playing.value }
function selectClip(id) { selectedClip.value = id }
function seek(e) {
  const rect = e.currentTarget.getBoundingClientRect()
  playhead.value = Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100))
}

// ---------- 发布面板 ----------
const showPublish = ref(false)
const publishMode = ref('device')   // 'share' 创建分享链接 | 'device' 保存到设备
const fmt = ref('MP4')              // 'MP4' | 'GIF'
const advanced = ref(true)          // 高级分辨率开关
const resolution = ref('FHD')       // HD | FHD | QHD | 4K
const fps = ref(30)                 // 24 | 30 | 60
const advRes = ref('original')      // 'original' 原始 | 'custom' 自定义
const customW = ref(1920)
const customH = ref(1080)
const encoder = ref('balanced')     // 'fast' | 'balanced' | 'quality'

const resolutions = [
  { id: 'HD', label: 'HD', size: '1280 × 720', advanced: false },
  { id: 'FHD', label: 'FHD', size: '1920 × 1080', advanced: false },
  { id: 'QHD', label: 'QHD', size: '2560 × 1440', advanced: true },
  { id: '4K', label: '4K', size: '3840 × 2160', advanced: true },
]
const visibleResolutions = computed(() => resolutions.filter(r => advanced.value || !r.advanced))

function togglePublish() { showPublish.value = !showPublish.value }
function closePublish() { showPublish.value = false }
function toggleAdvanced() {
  advanced.value = !advanced.value
  // 关闭高级后，若当前停在高级档位则回落到 FHD
  if (!advanced.value && resolutions.find(r => r.id === resolution.value)?.advanced) {
    resolution.value = 'FHD'
  }
}

// 导出状态模拟：idle -> running -> done
const exportState = ref('idle')     // idle | running | done | cancelled
const exportProgress = ref(0)
const shareLink = ref('')
const exportedPath = ref('')       // 导出完成后的产物路径（完成通知）
let exportTimer = null
let resetTimer = null

const publishSummary = computed(() => {
  const r = resolutions.find(x => x.id === resolution.value)
  const enc = { fast: '快速', balanced: '均衡', quality: '画质' }[encoder.value]
  const size = advRes.value === 'custom' ? `${customW.value} × ${customH.value}` : r.size
  return `${fmt.value} · ${size} · ${fps.value}fps · ${enc}`
})

/** 产物文件名与落盘路径 */
const outputName = computed(() => {
  const proj = (currentProject.value?.name || 'Untitled Project').replace(/[\\/:*?"<>|]/g, '_')
  const ext = fmt.value === 'GIF' ? 'gif' : 'mp4'
  return `${proj}_${resolution.value}_${fps.value}fps.${ext}`
})
const outputPath = computed(() => `D:/Recordly/Exports/${outputName.value}`)

function startExport() {
  // 运行中再次点击 = 取消（对应 M22「导出进度、取消和完成通知」）
  if (exportState.value === 'running') {
    cancelExport()
    return
  }
  clearTimeout(resetTimer)
  exportState.value = 'running'
  exportProgress.value = 0
  shareLink.value = ''
  exportedPath.value = ''
  exportTimer = setInterval(() => {
    exportProgress.value = Math.min(100, exportProgress.value + Math.random() * 16 + 6)
    if (exportProgress.value >= 100) {
      clearInterval(exportTimer)
      exportTimer = null
      exportProgress.value = 100
      exportState.value = 'done'
      if (publishMode.value === 'share') {
        shareLink.value = 'https://record.ly/s/' + Math.random().toString(36).slice(2, 8)
      } else {
        // 本地导出：记录产物路径，作为完成通知
        exportedPath.value = outputPath.value
      }
      // 按钮态复原，但产物路径保留在面板中
      resetTimer = setTimeout(() => {
        exportState.value = 'idle'
        exportProgress.value = 0
      }, 3200)
    }
  }, 140)
}

function cancelExport() {
  clearInterval(exportTimer)
  clearTimeout(resetTimer)
  exportTimer = null
  exportProgress.value = 0
  exportState.value = 'idle'
}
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
        <button class="icon-btn" title="撤销"><AppIcon name="undo" :size="17" /></button>
        <button class="icon-btn" title="重做"><AppIcon name="redo" :size="17" /></button>
        <span class="toolbar-divider"></span>
        <button class="toolbar-project" :title="currentProject?.mediaRoot || ''">
          <span class="proj-dot"></span>
          <span class="font-heading ellipsis">{{ projectName }}</span>
          <span v-if="isDirty" class="dirty-mark">•</span>
        </button>
      </div>
      <div class="toolbar-right">
        <span class="autosave font-data">自动保存 11:42</span>
        <button class="btn btn-ghost btn-sm"><AppIcon name="save" :size="15" /> 保存</button>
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
                <em>已复制</em>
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

              <!-- 高级分辨率（与参考图一致：位于帧率之后） -->
              <template v-if="advanced">
                <div class="pub-label">高级分辨率</div>
                <div class="pub-grid c2">
                  <button class="pub-cell" :class="{ active: advRes === 'original' }" @click="advRes = 'original'">
                    <b>原始</b>
                    <span class="font-data">1920 × 1080</span>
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

              <!-- 编码 -->
              <div class="pub-label">编码</div>
              <div class="pub-seg" :class="{ disabled: fmt === 'GIF' }">
                <button class="seg-btn" :class="{ active: encoder === 'fast' }" :disabled="fmt === 'GIF'" @click="encoder = 'fast'">快速</button>
                <button class="seg-btn" :class="{ active: encoder === 'balanced' }" :disabled="fmt === 'GIF'" @click="encoder = 'balanced'">均衡</button>
                <button class="seg-btn" :class="{ active: encoder === 'quality' }" :disabled="fmt === 'GIF'" @click="encoder = 'quality'">画质</button>
              </div>
              <div v-if="fmt === 'GIF'" class="pub-note">GIF 为动图格式，不含编码选项与音轨</div>
              </div>

              <!-- 导出（固定在面板底部，选项区独立滚动） -->
              <div class="pub-foot">
                <button
                  class="pub-export"
                  :class="{ running: exportState === 'running' }"
                  :title="exportState === 'running' ? '点击取消导出' : ''"
                  @click="startExport"
                >
                  <template v-if="exportState === 'idle'">
                    <AppIcon name="upload" :size="15" />
                    <span>{{ publishMode === 'share' ? '导出并创建链接' : '导出视频' }}</span>
                  </template>
                  <template v-else-if="exportState === 'running'">
                    <span class="pub-progress-track"><span class="pub-progress" :style="{ width: exportProgress + '%' }"></span></span>
                    <span class="pub-progress-text font-data">{{ Math.round(exportProgress) }}%</span>
                    <span class="pub-cancel">取消</span>
                  </template>
                  <template v-else>
                    <AppIcon name="check" :size="15" />
                    <span>{{ publishMode === 'share' ? '链接已创建' : '已导出到设备' }}</span>
                  </template>
                </button>
                <div class="pub-summary font-data">{{ publishSummary }}</div>
                <!-- 完成通知：产物落盘位置 -->
                <div v-if="exportedPath" class="pub-done">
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

    <!-- 发布面板遮罩：点击空白处关闭 -->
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
        <!-- 素材：内嵌素材库，【+】按钮即从素材集选取 -->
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
              draggable="true"
              @click="selectedClip = a.id"
            >
              <span class="asset-thumb" :class="a.kind">
                <AppIcon :name="ASSET_KINDS[a.kind]?.icon || 'video'" :size="16" />
              </span>
              <span class="asset-info">
                <span class="asset-name ellipsis selectable">{{ a.name }}</span>
                <span class="asset-meta font-data ellipsis selectable">{{ a.meta }}</span>
              </span>
              <span class="asset-ref font-data" :title="`被 ${a.refCount} 处引用`">&times;{{ a.refCount }}</span>
            </div>
          </div>
          <div v-else class="proj-empty">
            <span>本项目尚未引用素材</span>
            <em class="font-data">NO ASSET REFERENCED</em>
          </div>
          <div class="import-zone" @click="openLibrary">
            <AppIcon name="layers" :size="18" />
            <span>点击【+】从素材集选择</span>
            <span class="font-data">素材集 · 全局复用</span>
          </div>
        </div>

        <!-- 其它标签页占位 -->
        <div v-show="leftTab !== 'media'" class="left-content">
          <div class="left-head">
            <span class="font-data">{{ leftTabs.find(t=>t.id===leftTab)?.label.toUpperCase() }}</span>
          </div>
          <div class="proj-empty">
            <span>{{ leftTabs.find(t=>t.id===leftTab)?.label }}面板</span>
            <em class="font-data">PLACEHOLDER</em>
          </div>
        </div>
      </aside>

      <!-- 中央预览 -->
      <section class="center-stage">
        <div class="stage-canvas">
          <div class="canvas-video">
            <div class="video-scene">
              <div class="scene-glow"></div>
              <div class="scene-card">
                <div class="scene-head"><AppIcon name="settings" :size="13" /> Dashboard</div>
                <div class="scene-rows"><i></i><i></i><i></i></div>
              </div>
              <div class="scene-caption">欢迎观看本教程</div>
            </div>
            <div class="camera-pip"><AppIcon name="camera" :size="20" /></div>
          </div>
        </div>
        <div class="stage-controls">
          <div class="transport">
            <button class="icon-btn"><AppIcon name="stop" :size="14" /></button>
            <button class="play-btn" @click="togglePlay">
              <AppIcon :name="playing ? 'pause' : 'play'" :size="18" />
            </button>
            <button class="icon-btn"><AppIcon name="redo" :size="15" /></button>
            <span class="timecode font-data selectable">{{ timeDisplay }}</span>
            <span class="timecode-total font-data selectable">/ 01:02:00</span>
          </div>
          <div class="stage-right-tools">
            <button class="icon-btn sm" title="缩放"><AppIcon name="zoomIn" :size="16" /></button>
            <span class="font-data zoom-label">{{ zoom }}%</span>
            <button class="icon-btn sm" title="全屏"><AppIcon name="monitor" :size="16" /></button>
          </div>
        </div>
      </section>

      <!-- 右面板：属性检查器 -->
      <aside class="inspector">
        <div class="inspector-head">
          <span class="section-title">属性</span>
          <span class="font-data inspector-tag">CLIP</span>
        </div>
        <template v-if="selectedClipInfo">
          <div class="inspector-clipname font-data">{{ selectedClipInfo.clip.label }}</div>
          <div class="inspector-section">
            <div class="insp-section-title">变换</div>
            <div class="prop-grid">
              <div class="prop"><label>位置 X</label><input class="input font-data" value="120" /></div>
              <div class="prop"><label>位置 Y</label><input class="input font-data" value="80" /></div>
              <div class="prop"><label>缩放</label><input class="input font-data" value="100%" /></div>
              <div class="prop"><label>旋转</label><input class="input font-data" value="0°" /></div>
            </div>
          </div>
          <div class="inspector-section">
            <div class="insp-section-title">时间</div>
            <div class="prop-grid">
              <div class="prop"><label>入点</label><input class="input font-data" value="00:02:00" /></div>
              <div class="prop"><label>出点</label><input class="input font-data" value="00:32:00" /></div>
              <div class="prop"><label>速度</label><input class="input font-data" value="1.0x" /></div>
              <div class="prop"><label>时长</label><input class="input font-data" value="00:30:00" /></div>
            </div>
          </div>
          <div class="inspector-section">
            <div class="insp-section-title">效果</div>
            <div class="effect-chip"><AppIcon name="zoomIn" :size="14" /> 自动缩放 <span class="fx-on">ON</span></div>
            <div class="effect-chip"><AppIcon name="effects" :size="14" /> 鼠标高亮 <span class="fx-on">ON</span></div>
            <button class="add-effect"><AppIcon name="plus" :size="14" /> 添加效果</button>
          </div>
        </template>
        <div v-else class="inspector-empty">选择一个片段以查看属性</div>
      </aside>
    </div>

    <!-- 底部时间轴 -->
    <div class="timeline">
      <div class="timeline-toolbar">
        <div class="tl-left">
          <button class="icon-btn sm" title="分割"><AppIcon name="scissors" :size="15" /></button>
          <button class="icon-btn sm" title="删除"><AppIcon name="stop" :size="14" /></button>
          <span class="toolbar-divider"></span>
          <button class="icon-btn sm" title="撤销"><AppIcon name="undo" :size="15" /></button>
          <button class="icon-btn sm" title="重做"><AppIcon name="redo" :size="15" /></button>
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
            <span class="track-color" :style="{ background: `var(--track-${t.kind === 'camera' ? 'camera' : t.kind === 'caption' ? 'caption' : t.kind === 'audio' ? 'audio' : 'video'})` }"></span>
            <span class="track-name">{{ t.name }}</span>
            <span class="track-toggles">
              <button class="mini-toggle" :class="{ on: t.visible }" title="可见"><AppIcon :name="t.visible ? 'image' : 'effects'" :size="12" /></button>
              <button class="mini-toggle" :class="{ on: !t.muted }" title="静音"><AppIcon name="volume" :size="12" /></button>
              <button class="mini-toggle" :class="{ locked: t.locked }" title="锁定"><AppIcon :name="t.locked ? 'window' : 'editor'" :size="12" /></button>
            </span>
          </div>
        </div>

        <div class="tracks-area" @click="seek">
          <div class="ruler">
            <span v-for="n in 9" :key="n" class="ruler-mark font-data" :style="{ left: ((n-1)*12.5 + '%') }">{{ String(Math.floor((n-1)*8/60)).padStart(2,'0') }}:{{ String(((n-1)*8)%60).padStart(2,'0') }}</span>
          </div>
          <div class="tracks-lanes">
            <div v-for="t in tracks" :key="t.id" class="track-lane" :class="{ muted: t.muted }">
              <div
                v-for="c in t.clips" :key="c.id"
                class="clip" :class="{ selected: selectedClip === c.id }"
                :style="{ left: c.start + '%', width: c.width + '%', background: c.color }"
                @click.stop="selectClip(c.id)"
              >
                <span class="clip-label selectable">{{ c.label }}</span>
                <span class="clip-handle left"></span>
                <span class="clip-handle right"></span>
              </div>
            </div>
            <!-- 播放头 -->
            <div class="playhead" :style="{ left: playhead + '%' }">
              <div class="playhead-head"></div>
              <div class="playhead-line"></div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- 素材库弹层：左面板【+】按钮打开，可从素材集中选择素材 -->
    <transition name="dlg">
      <div v-if="showLibrary" class="lib-overlay" @click.self="showLibrary = false">
        <div class="lib-modal card">
          <div class="lib-modal-head">
            <span class="lm-icon"><AppIcon name="layers" :size="17" /></span>
            <div class="lm-text">
              <h2 class="section-title">从素材集添加素材</h2>
              <p class="lm-sub">选择素材集与素材，添加后仅建立项目引用，不移动源文件</p>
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
.toolbar-project { display: flex; align-items: center; gap: 8px; margin-left: 4px; color: var(--text-strong); font-size: 14px; max-width: 300px; min-width: 0; }
.proj-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--color-primary); }
.dirty-mark { color: var(--color-warning); font-size: 18px; line-height: 0; }

/* Toolbar */
.editor-toolbar { height: 50px; flex: 0 0 50px; display: flex; align-items: center; justify-content: space-between; padding: 0 16px; background: var(--color-bg); border-bottom: 1px solid var(--border-color); }
.toolbar-left, .toolbar-right { display: flex; align-items: center; gap: 6px; }
.toolbar-divider { width: 1px; height: 18px; background: var(--border-color); margin: 0 5px; }
.autosave { font-size: 10px; color: var(--text-muted); margin-right: 6px; }

/* Upper：三栏宽度随视口伸缩，两侧面板可压缩但不塌陷 */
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
.asset-thumb { width: 34px; height: 30px; border-radius: 5px; display: grid; place-items: center; flex: 0 0 auto; color: #fff; background: var(--track-video); }
.asset-thumb.audio { background: var(--track-audio); } .asset-thumb.camera { background: var(--track-camera); } .asset-thumb.image { background: var(--track-caption); } .asset-thumb.caption { background: var(--track-effect); }
.asset-info { display: flex; flex-direction: column; min-width: 0; flex: 1; }
.asset-name { font-size: 11px; color: var(--text-strong); }
.asset-meta { font-size: 9px; color: var(--text-muted); }
.asset-ref { font-size: 9px; color: var(--color-primary); flex: 0 0 auto; background: color-mix(in srgb, var(--color-primary) 12%, transparent); padding: 1px 5px; border-radius: 999px; }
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
.video-scene { position: absolute; inset: 0; background: linear-gradient(140deg,#182544,#0e1524); display: flex; align-items: center; justify-content: center; }
.scene-glow { position: absolute; width: 60%; height: 60%; background: radial-gradient(circle, color-mix(in srgb, var(--color-primary) 40%, transparent), transparent 70%); }
.scene-card { position: relative; width: 55%; background: rgba(255,255,255,.96); border-radius: 8px; padding: 14px; box-shadow: 0 10px 30px rgba(0,0,0,.4); }
.scene-head { display: flex; align-items: center; gap: 6px; font-size: 10px; color: #33415c; font-weight: 700; margin-bottom: 10px; }
.scene-rows { display: flex; flex-direction: column; gap: 6px; }
.scene-rows i { height: 7px; border-radius: 3px; background: #d8e0ee; }
.scene-rows i:nth-child(1) { width: 80%; background: #3363b6; } .scene-rows i:nth-child(2) { width: 95%; } .scene-rows i:nth-child(3) { width: 60%; }
.scene-caption { position: absolute; bottom: 12%; font-size: 13px; color: #fff; background: rgba(0,0,0,.55); padding: 4px 12px; border-radius: 4px; }
.camera-pip { position: absolute; right: 14px; bottom: 14px; width: 74px; height: 74px; border-radius: 50%; background: linear-gradient(135deg,#7b5ec4,#3363b6); border: 3px solid rgba(255,255,255,.7); display: grid; place-items: center; color: #fff; }
.stage-controls { height: 46px; flex: 0 0 46px; display: flex; align-items: center; justify-content: space-between; padding: 0 16px; background: var(--color-bg); border-top: 1px solid var(--border-color); }
.transport, .stage-right-tools { display: flex; align-items: center; gap: 8px; }
.play-btn { width: 32px; height: 32px; border-radius: 50%; display: grid; place-items: center; background: var(--color-primary); color: var(--text-on-primary); }
.play-btn:hover { background: var(--color-selected); }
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
.effect-chip { display: flex; align-items: center; gap: 7px; padding: 8px 10px; border-radius: 6px; background: var(--surface-panel-2); border: 1px solid var(--border-color); font-size: 11px; color: var(--text-base); margin-bottom: 6px; }
.fx-on { margin-left: auto; font-family: var(--font-data); font-size: 9px; color: var(--color-success); }
.add-effect { width: 100%; display: flex; align-items: center; justify-content: center; gap: 5px; padding: 8px; border: 1.5px dashed var(--border-strong); border-radius: 6px; color: var(--text-muted); font-size: 11px; }
.add-effect:hover { border-color: var(--color-indicator); color: var(--color-primary); }
.inspector-empty { padding: 30px 15px; text-align: center; color: var(--text-muted); font-size: 11px; }

/* Timeline */
.timeline { height: clamp(200px, 30vh, 280px); flex: 0 0 clamp(200px, 30vh, 280px); background: var(--surface-panel); border-top: 1px solid var(--border-color); display: flex; flex-direction: column; }
.timeline-toolbar { height: 38px; flex: 0 0 38px; display: flex; align-items: center; justify-content: space-between; padding: 0 12px; border-bottom: 1px solid var(--border-color); }
.tl-left, .tl-right { display: flex; align-items: center; gap: 4px; }
.zoom-range { width: 90px; accent-color: var(--color-selected); }
.timeline-body { flex: 1; display: flex; min-height: 0; overflow: hidden; }
/* 轨道标签列与轨道区均为纵向 flex，轨道行等分可用高度，保证左右严格对齐 */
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
.mini-toggle.locked { opacity: 1; color: var(--color-warning); }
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
.track-lane.muted { opacity: .5; }
.clip { position: absolute; top: 3px; bottom: 3px; height: auto; border-radius: 4px; display: flex; align-items: center; padding: 0 8px; overflow: hidden; color: rgba(255,255,255,.95); cursor: pointer; border: 1.5px solid transparent; transition: box-shadow var(--transition); }
.clip.selected { border-color: #fff; box-shadow: 0 0 0 2px var(--color-selected), var(--shadow-panel); z-index: 3; }
.clip-label { font-size: 10px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; text-shadow: 0 1px 2px rgba(0,0,0,.3); }
.clip-handle { position: absolute; top: 0; width: 6px; height: 100%; background: rgba(255,255,255,.25); }
.clip-handle.left { left: 0; } .clip-handle.right { right: 0; }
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
/* 选项区独立滚动 */
.pub-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  padding-right: 4px;
  margin-right: -4px;
  padding-bottom: 4px;
}
/* 底部固定区 */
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

/* 发布方式两卡 */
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

/* 分区标签 */
.pub-label { font-size: 11px; font-weight: 700; color: var(--text-strong); margin: 12px 0 7px; }
.pub-label-row { display: flex; align-items: center; justify-content: space-between; margin: 12px 0 7px; }
.pub-label-row .pub-label { margin: 0; }

/* 高级开关 */
.adv-toggle { display: flex; align-items: center; gap: 5px; cursor: pointer; }
.adv-track { width: 30px; height: 17px; border-radius: 999px; background: var(--surface-inset); border: 1px solid var(--border-color); position: relative; transition: all var(--transition); }
.adv-knob { position: absolute; top: 1.5px; left: 1.5px; width: 12px; height: 12px; border-radius: 50%; background: var(--text-muted); transition: all var(--transition); }
.adv-toggle.on .adv-track { background: var(--color-selected); border-color: var(--color-selected); }
.adv-toggle.on .adv-knob { left: calc(100% - 13.5px); background: #fff; }
.adv-text { font-size: 10px; color: var(--text-muted); }
.adv-toggle.on .adv-text { color: var(--color-selected); }

/* 分段选择 */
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

/* 分辨率网格 */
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

/* 导出按钮 */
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
.pub-export > span:not(.pub-progress-track):not(.pub-progress-text):not(.pub-cancel) {
  flex: 0 0 auto;
  line-height: 1;
}
.pub-export:hover:not(.running) { background: var(--color-selected); }
.pub-export.running { cursor: pointer; }
.pub-progress-track { flex: 1; height: 6px; margin: 0 12px; border-radius: 999px; background: rgba(255,255,255,.28); overflow: hidden; }
.pub-progress { height: 100%; border-radius: 999px; background: #fff; transition: width 120ms linear; }
.pub-progress-text { font-size: 11px; margin-right: 12px; color: #fff; flex: 0 0 auto; }
.pub-cancel { font-size: 11px; color: rgba(255,255,255,.85); flex: 0 0 auto; padding: 3px 8px; border-radius: 5px; border: 1px solid rgba(255,255,255,.35); }
.pub-cancel:hover { background: rgba(255,255,255,.16); }
.pub-summary { margin-top: 9px; text-align: center; font-size: 9px; color: var(--text-muted); }

/* 导出完成通知：产物路径 */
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
@media (max-width: 940px) {
  /* 窄窗口隐藏属性检查器，把空间让给预览与时间轴 */
  .editor-upper { grid-template-columns: 160px minmax(0, 1fr); }
  .inspector { display: none; }
}
@media (max-width: 700px) {
  .editor-upper { grid-template-columns: minmax(0, 1fr); }
  .left-panel { display: none; }
}
</style>
