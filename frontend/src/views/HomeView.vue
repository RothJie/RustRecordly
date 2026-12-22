<script setup>
import { ref, computed } from 'vue'
import AppIcon from '../components/AppIcon.vue'
import NewProjectDialog from '../components/NewProjectDialog.vue'
import { recentProjects, createProject, openProject } from '../stores/project.js'
import { collections, collectionStats, totalAssetCount } from '../stores/assets.js'

const emit = defineEmits(['navigate', 'navigate-sub'])

const showNewDialog = ref(false)

/** 首页最多展示的项目数，其余通过「查看全部」进入打开页 */
const HOME_PROJECT_LIMIT = 5
const visibleProjects = computed(() => recentProjects.value.slice(0, HOME_PROJECT_LIMIT))

const envItems = [
  { label: 'FFmpeg', detail: 'v7.0.2 · h264_nvenc 可用', ok: true },
  { label: 'FFprobe', detail: 'v7.0.2 · 已就绪', ok: true },
  { label: '屏幕采集权限', detail: 'Windows Graphics Capture', ok: true },
  { label: '音频设备', detail: '麦克风 × 1 · 系统回环可用', ok: true },
]

const steps = [
  { no: '01', icon: 'record', label: '录制屏幕', desc: '全屏 / 窗口 / 区域' },
  { no: '02', icon: 'editor', label: '剪辑编排', desc: '多轨时间轴编辑' },
  { no: '03', icon: 'effects', label: '添加效果', desc: '缩放 / 标注 / 字幕' },
  { no: '04', icon: 'export', label: '导出成品', desc: 'MP4 / GIF' },
]

/** 新建项目：创建成功后跳转编辑器 */
function onCreated(req) {
  showNewDialog.value = false
  createProject(req)
  emit('navigate', 'editor')
}

/** 打开已有项目：加载快照后跳转编辑器 */
function onOpenProject(p) {
  openProject(p.id)
  emit('navigate', 'editor')
}

/**
 * 首页「打开项目」/「导入录制」/「查看全部」指向同一个页面（路由 #/open）
 * sub 用于指定初始页签：project | recording
 */
function goOpen(sub = 'project') {
  emit('navigate-sub', { view: 'open', sub })
}
</script>

<template>
  <div class="view-scroll">
    <div class="view-inner">
      <!-- 顶部欢迎 -->
      <section class="hero card">
        <div class="hero-glow"></div>
        <div class="hero-content">
          <div class="hero-kicker font-data">LOCAL-FIRST · CREATIVE STUDIO</div>
          <h1 class="hero-title font-heading">开始你的创作</h1>
          <p class="hero-sub">录制、剪辑、导出 —— 一切都在本地完成，无需登录，无需联网。</p>
          <div class="hero-actions">
            <button class="btn btn-primary" @click="showNewDialog = true">
              <AppIcon name="plus" :size="17" /> 新建项目
            </button>
            <button class="btn btn-ghost" @click="goOpen('project')">
              <AppIcon name="folder" :size="17" /> 打开项目
            </button>
            <button class="btn btn-ghost" @click="goOpen('recording')">
              <AppIcon name="video" :size="17" /> 导入录制
            </button>
          </div>
        </div>
        <div class="hero-art" aria-hidden="true">
          <div class="art-window">
            <div class="art-bar"><i></i><i></i><i></i></div>
            <div class="art-body">
              <div class="art-track main"></div>
              <div class="art-track a"></div>
              <div class="art-track b"></div>
            </div>
          </div>
          <div class="art-play"></div>
        </div>
      </section>

      <!-- 工作流概览 -->
      <section class="workflow">
        <div v-for="(s, i) in steps" :key="s.no" class="step-wrap">
          <div class="step card">
            <div class="step-icon"><AppIcon :name="s.icon" :size="22" /></div>
            <div class="step-text">
              <span class="step-no font-data">{{ s.no }}</span>
              <span class="step-label font-heading">{{ s.label }}</span>
              <span class="step-desc">{{ s.desc }}</span>
            </div>
          </div>
        </div>
      </section>

      <div class="columns">
        <!-- 最近项目 -->
        <section class="panel card">
          <div class="panel-head">
            <div>
              <h2 class="section-title">最近项目</h2>
              <span class="panel-sub font-data">{{ recentProjects.length }} PROJECTS</span>
            </div>
            <button class="link-btn" @click="goOpen('project')">
              查看全部 <AppIcon name="chevronRight" :size="14" />
            </button>
          </div>
          <div class="project-grid">
            <button
              v-for="p in visibleProjects"
              :key="p.id || p.name"
              class="project-card"
              :title="`打开「${p.name}」`"
              @click="onOpenProject(p)"
            >
              <div class="thumb" :style="{ '--hue': p.hue }">
                <img v-if="p.thumb" :src="p.thumb" class="thumb-img" alt="" @error="$event.target.style.display = 'none'" />
                <div class="thumb-play"><AppIcon name="play" :size="20" /></div>
                <span class="thumb-tag font-data">{{ p.tag }}</span>
                <div v-if="!p.thumb" class="thumb-lines"><i></i><i></i><i></i></div>
              </div>
              <div class="project-info">
                <div class="project-name ellipsis selectable">{{ p.name }}</div>
                <div class="project-meta font-data ellipsis selectable">{{ p.meta }}</div>
                <div class="project-updated"><AppIcon name="clock" :size="12" /> {{ p.updated }}</div>
              </div>
            </button>
          </div>
        </section>

        <!-- 环境检测 -->
        <section class="panel card env-panel">
          <div class="panel-head">
            <div>
              <h2 class="section-title">环境检测</h2>
              <span class="panel-sub font-data">ENVIRONMENT</span>
            </div>
            <button class="link-btn">重新检测</button>
          </div>
          <div class="env-list">
            <div v-for="e in envItems" :key="e.label" class="env-item">
              <span class="env-check"><AppIcon :name="e.ok ? 'check' : 'warn'" :size="14" /></span>
              <span class="env-text">
                <span class="env-label">{{ e.label }}</span>
                <span class="env-detail font-data selectable">{{ e.detail }}</span>
              </span>
              <span class="env-state" :class="{ ok: e.ok }">{{ e.ok ? 'OK' : 'MISS' }}</span>
            </div>
          </div>
          <div class="env-foot">
            <AppIcon name="check" :size="14" /> 所有核心能力就绪，可以开始创作
          </div>
        </section>

        <!-- 素材库入口 -->
        <section class="panel card lib-panel">
          <div class="panel-head">
            <div>
              <h2 class="section-title">素材库</h2>
              <span class="panel-sub font-data">ASSET LIBRARY</span>
            </div>
            <button class="link-btn" @click="emit('navigate', 'library')">进入 →</button>
          </div>
          <div class="lib-summary">
            <div class="ls-num font-data">{{ totalAssetCount }}</div>
            <span class="ls-label">项素材</span>
          </div>
          <div class="lib-cols">
            <button
              v-for="c in collections.slice(0, 3)"
              :key="c.id"
              class="lib-col-item"
              @click="emit('navigate', 'library')"
            >
              <span class="lc-name ellipsis">{{ c.name }}</span>
              <span class="lc-count font-data">{{ collectionStats(c.id).count }}</span>
            </button>
          </div>
          <div class="env-foot lib-foot">
            <AppIcon name="layers" :size="14" /> 录制产物自动归档，可跨项目复用
          </div>
        </section>
      </div>
    </div>

    <!-- 新建项目对话框 -->
    <NewProjectDialog :visible="showNewDialog" @cancel="showNewDialog = false" @created="onCreated" />
  </div>
</template>

<style scoped>
.view-scroll { width: 100%; height: 100%; overflow-y: auto; }
.view-inner { padding: clamp(16px, 2.2vw, 32px) clamp(16px, 2.6vw, 40px) clamp(28px, 4vh, 48px); }

/* Hero */
.hero {
  position: relative;
  overflow: hidden;
  padding: clamp(22px, 2.6vw, 38px) clamp(20px, 2.6vw, 38px);
  display: flex;
  align-items: center;
  gap: clamp(16px, 2vw, 32px);
  min-height: clamp(180px, 20vh, 220px);
}
.hero-glow {
  position: absolute;
  inset: 0;
  background: radial-gradient(circle at 78% 20%, color-mix(in srgb, var(--color-primary) 18%, transparent), transparent 55%),
              linear-gradient(120deg, color-mix(in srgb, var(--color-primary) 7%, transparent), transparent 60%);
  pointer-events: none;
}
.hero-content { position: relative; z-index: 2; flex: 1 1 380px; min-width: 0; }
.hero-kicker { font-size: clamp(10px, 0.85vw, 12px); color: var(--color-primary); letter-spacing: 2px; }
.hero-title { font-size: clamp(30px, 3.4vw, 46px); color: var(--text-strong); margin: 6px 0 6px; line-height: 1.05; }
.hero-sub { color: var(--text-muted); font-size: clamp(12px, 0.95vw, 14px); max-width: 560px; line-height: 1.7; }
.hero-actions { display: flex; flex-wrap: wrap; gap: 10px; margin-top: clamp(16px, 1.8vh, 22px); }

.hero-art { position: relative; flex: 0 1 clamp(200px, 26vw, 380px); height: clamp(120px, 15vh, 160px); z-index: 1; }
.art-window {
  position: absolute; inset: 12px 0 0 0;
  background: var(--surface-panel-2);
  border: 1px solid var(--border-color);
  border-radius: 10px;
  box-shadow: var(--shadow-panel);
  overflow: hidden;
  transform: rotate(-3deg);
}
.art-bar { height: 20px; display: flex; align-items: center; gap: 5px; padding: 0 9px; background: var(--surface-inset); }
.art-bar i { width: 6px; height: 6px; border-radius: 50%; background: var(--border-strong); }
.art-body { padding: 10px; display: flex; flex-direction: column; gap: 7px; }
.art-track { height: 20px; border-radius: 4px; opacity: .85; }
.art-track.main { background: var(--track-video); width: 92%; }
.art-track.a { background: var(--track-audio); width: 65%; }
.art-track.b { background: var(--track-caption); width: 78%; }
.art-play {
  position: absolute; left: 50%; top: 50%; transform: translate(-50%,-50%);
  width: 44px; height: 44px; border-radius: 50%;
  background: var(--color-bg);
  border: 2px solid var(--color-selected);
  color: var(--color-selected);
  display: grid; place-items: center;
  box-shadow: var(--shadow-panel); z-index: 3;
}

/* Workflow：步骤条按可用宽度自动换行/伸缩 */
.workflow {
  display: flex;
  align-items: stretch;
  flex-wrap: wrap;
  gap: 6px;
  margin: clamp(14px, 1.6vh, 20px) 0;
  /* 容器查询基准：用于判断四个步骤是否排成一行 */
  container-type: inline-size;
  container-name: workflow;
}
.step-wrap { display: flex; align-items: center; gap: 6px; flex: 1 1 210px; min-width: 0; position: relative; }
/* 连接线仅在单行排列（宽度足够容纳四步）时显示，换行时自动消失，避免悬空箭头 */
.step-wrap::after {
  content: '';
  display: none;
  position: absolute;
  right: -9px;
  top: 50%;
  width: 12px;
  height: 12px;
  border-top: 1.8px solid var(--border-strong);
  border-right: 1.8px solid var(--border-strong);
  transform: translateY(-50%) rotate(45deg);
}
@container workflow (min-width: 880px) {
  .step-wrap:not(:last-child)::after { display: block; }
}
.step { flex: 1; display: flex; align-items: center; gap: clamp(9px, 0.8vw, 13px); padding: clamp(11px, 1.1vw, 15px); min-width: 0; }
.step-icon {
  width: clamp(34px, 3vw, 42px); height: clamp(34px, 3vw, 42px); border-radius: 10px; flex: 0 0 auto;
  display: grid; place-items: center;
  background: color-mix(in srgb, var(--color-primary) 12%, transparent);
  color: var(--color-primary);
}
.step-text { display: flex; flex-direction: column; line-height: 1.3; min-width: 0; }
.step-no { font-size: 9px; color: var(--color-indicator); }
.step-label { font-size: clamp(13px, 1.05vw, 15px); color: var(--text-strong); }
.step-desc { font-size: 10px; color: var(--text-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

/* Columns：左中右三栏按比例伸缩 */
.columns { display: grid; grid-template-columns: minmax(0, 1.7fr) minmax(250px, 0.85fr) minmax(220px, 0.75fr); gap: clamp(14px, 1.4vw, 20px); align-items: start; }
.panel { padding: clamp(15px, 1.3vw, 20px); }
.panel-head { display: flex; align-items: flex-start; justify-content: space-between; margin-bottom: clamp(12px, 1.2vh, 16px); }
.panel-sub { font-size: 9px; color: var(--text-muted); letter-spacing: 1px; }
.link-btn {
  display: inline-flex; align-items: center; gap: 2px;
  font-size: 11px; color: var(--color-selected); font-weight: 600;
}
.link-btn:hover { text-decoration: underline; }

/* Project grid：列数随容器宽度自动增减 */
.project-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(215px, 100%), 1fr)); gap: clamp(12px, 1.1vw, 16px); }
.project-card { border-radius: var(--radius-md); overflow: hidden; border: 1px solid var(--border-color); transition: all var(--transition); min-width: 0; cursor: pointer; text-align: left; width: 100%; }
.project-card:hover { transform: translateY(-2px); box-shadow: var(--shadow-panel); border-color: var(--color-indicator); }
.thumb {
  height: clamp(78px, 8vw, 100px); position: relative; overflow: hidden;
  background: linear-gradient(135deg, var(--hue), color-mix(in srgb, var(--hue) 40%, #0d1830));
}
.thumb-img {
  position: absolute; inset: 0; width: 100%; height: 100%;
  object-fit: cover; z-index: 1;
}
.thumb::after {
  content: ''; position: absolute; inset: 0;
  background-image: linear-gradient(rgba(255,255,255,.08) 1px, transparent 1px);
  background-size: 100% 10px;
}
.thumb-play {
  position: absolute; left: 50%; top: 50%; transform: translate(-50%,-50%);
  width: 36px; height: 36px; border-radius: 50%; z-index: 2;
  background: rgba(255,255,255,.9); color: var(--hue);
  display: grid; place-items: center; opacity: 0; transition: opacity var(--transition);
}
.project-card:hover .thumb-play { opacity: 1; }
.thumb-tag {
  position: absolute; top: 7px; right: 7px; z-index: 2;
  font-size: 9px; background: rgba(0,0,0,.35); color: #fff;
  padding: 2px 6px; border-radius: 4px;
}
.thumb-lines { position: absolute; bottom: 8px; left: 8px; display: flex; gap: 4px; z-index: 2; }
.thumb-lines i { width: 22px; height: 4px; border-radius: 2px; background: rgba(255,255,255,.35); }
.project-info { padding: 10px 11px 12px; background: var(--surface-panel); }
.project-name { font-size: 13px; font-weight: 600; color: var(--text-strong); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.project-meta { font-size: 10px; color: var(--text-muted); margin-top: 4px; }
.project-updated { display: flex; align-items: center; gap: 4px; font-size: 10px; color: var(--text-muted); margin-top: 7px; }

/* Env */
.env-list { display: flex; flex-direction: column; gap: 4px; }
.env-item { display: flex; align-items: center; gap: 11px; padding: 9px 8px; border-radius: var(--radius-sm); }
.env-item:nth-child(odd) { background: var(--surface-panel-2); }
.env-check { color: var(--color-success); display: grid; place-items: center; }
.env-text { display: flex; flex-direction: column; flex: 1; line-height: 1.4; }
.env-label { font-size: 12px; color: var(--text-strong); font-weight: 600; }
.env-detail { font-size: 10px; color: var(--text-muted); }
.env-state { font-family: var(--font-data); font-size: 10px; color: var(--text-muted); }
.env-state.ok { color: var(--color-success); }
.env-foot {
  display: flex; align-items: center; gap: 7px; margin-top: 14px; padding: 11px 12px;
  border-radius: var(--radius-md); font-size: 11px;
  background: color-mix(in srgb, var(--color-success) 10%, transparent);
  color: var(--color-success); border: 1px solid color-mix(in srgb, var(--color-success) 25%, transparent);
}

/* 素材库入口 */
.lib-summary { display: flex; align-items: baseline; gap: 7px; margin-bottom: 12px; }
.ls-num { font-size: clamp(22px, 2vw, 28px); font-weight: 700; color: var(--color-primary); }
.ls-label { font-size: 11px; color: var(--text-muted); }
.lib-cols { display: flex; flex-direction: column; gap: 4px; }
.lib-col-item {
  display: flex; align-items: center; gap: 8px; width: 100%;
  padding: 8px 9px; border-radius: var(--radius-sm);
  background: var(--surface-panel-2); transition: all var(--transition); text-align: left;
}
.lib-col-item:hover { background: var(--surface-hover); }
.lc-name { flex: 1; min-width: 0; font-size: 11px; color: var(--text-base); }
.lc-count { font-size: 10px; color: var(--text-muted); }
.lib-foot {
  background: color-mix(in srgb, var(--color-primary) 9%, transparent);
  color: var(--color-primary);
  border-color: color-mix(in srgb, var(--color-primary) 24%, transparent);
}

@media (max-width: 1400px) {
  .columns { grid-template-columns: minmax(0, 1.6fr) minmax(250px, 1fr); }
  .lib-panel { grid-column: 1 / -1; }
}
@media (max-width: 1180px) {
  .columns { grid-template-columns: 1fr; }
  .lib-panel { grid-column: auto; }
}
@media (max-width: 860px) {
  .hero-art { display: none; }
}
@media (max-width: 620px) {
  .step-wrap { flex: 1 1 100%; }
  .hero-actions .btn { flex: 1 1 auto; }
}
</style>
