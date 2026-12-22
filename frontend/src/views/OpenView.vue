<script setup>
import { ref, computed, watch } from 'vue'
import AppIcon from '../components/AppIcon.vue'
import { recentProjects, openProject, createProjectFromRecording } from '../stores/project.js'
import {
  collections,
  recordingAssets,
  importRecordingFromDisk,
} from '../stores/assets.js'

/**
 * 打开 / 导入 页面
 * ------------------------------------------------------------
 * 首页的「打开项目」与「导入录制」指向同一个页面（文档 10.1 首页功能项）：
 *   页签「项目」→ ProjectService::open_project，选择项目文件加载快照
 *   页签「录制」→ 从已有录制创建新项目（M24「从已有录制创建新项目」）
 */
const props = defineProps({
  tab: { type: String, default: 'project' },
})
const emit = defineEmits(['navigate', 'back'])

const activeTab = ref(props.tab)
watch(() => props.tab, (v) => { activeTab.value = v })

const keyword = ref('')
const importing = ref('')

// ---------------- 项目 ----------------
const filteredProjects = computed(() => {
  const k = keyword.value.trim().toLowerCase()
  if (!k) return recentProjects.value
  return recentProjects.value.filter((p) => p.name.toLowerCase().includes(k))
})

function open(p) {
  openProject(p.id)
  emit('navigate', 'editor')
}

// ---------------- 录制 ----------------
const recordings = computed(() => {
  const k = keyword.value.trim().toLowerCase()
  const list = recordingAssets()
  if (!k) return list
  return list.filter((a) => a.name.toLowerCase().includes(k))
})

function collectionName(id) {
  return collections.value.find((c) => c.id === id)?.name || '未归档'
}

function createFrom(rec) {
  createProjectFromRecording(rec)
  emit('navigate', 'editor')
}

/** 从磁盘导入录制（原生文件选择器 + 后端探测） */
async function pickFromDisk() {
  const asset = await importRecordingFromDisk()
  if (asset) importing.value = asset.id
}
</script>

<template>
  <div class="view-scroll">
    <div class="view-inner">
      <!-- 工具行：返回 + 页签 + 搜索，合并为一行以压缩头部占用 -->
      <div class="head-row">
        <button class="back-btn" title="返回首页" @click="emit('back')">
          <AppIcon name="chevronRight" :size="16" class="back-icon" />
        </button>

        <div class="tabs">
          <button class="tab" :class="{ active: activeTab === 'project' }" @click="activeTab = 'project'">
            <AppIcon name="folder" :size="15" /> 项目
            <em class="font-data">{{ recentProjects.length }}</em>
          </button>
          <button class="tab" :class="{ active: activeTab === 'recording' }" @click="activeTab = 'recording'">
            <AppIcon name="record" :size="15" /> 录制
            <em class="font-data">{{ recordingAssets().length }}</em>
          </button>
        </div>

        <div class="search-row">
          <span class="search-icon"><AppIcon name="search" :size="14" /></span>
          <input
            v-model="keyword"
            class="input search-input"
            type="text"
            :placeholder="activeTab === 'project' ? '搜索项目名称…' : '搜索录制文件…'"
          />
        </div>
      </div>

      <!-- 页签一：项目 -->
      <section v-if="activeTab === 'project'" class="list-section">
        <div v-if="filteredProjects.length === 0" class="empty">
          <AppIcon name="folder" :size="26" />
          <span>没有匹配的项目</span>
          <em class="font-data">NO MATCHING PROJECT</em>
        </div>
        <button
          v-for="p in filteredProjects"
          :key="p.id"
          class="row"
          @click="open(p)"
        >
          <span class="row-thumb" :style="{ background: p.hue }">
            <span class="rt-play"><AppIcon name="play" :size="16" /></span>
            <span class="rt-tag font-data">{{ p.tag }}</span>
          </span>
          <span class="row-info">
            <span class="row-name ellipsis">{{ p.name }}</span>
            <span class="row-meta font-data ellipsis">{{ p.meta }}</span>
          </span>
          <span class="row-side">
            <span class="row-updated font-data">{{ p.updated }}</span>
            <span class="row-open">打开 →</span>
          </span>
        </button>
        <div class="foot-action">
          <button class="btn btn-ghost btn-sm" @click="activeTab = 'recording'">
            <AppIcon name="video" :size="15" /> 查看已有录制…
          </button>
          <span class="foot-note font-data">ProjectService::open_project</span>
        </div>
      </section>

      <!-- 页签二：录制 -->
      <section v-else class="list-section">
        <div v-if="recordings.length === 0" class="empty">
          <AppIcon name="record" :size="26" />
          <span>还没有可导入的录制</span>
          <em class="font-data">NO RECORDING AVAILABLE</em>
        </div>
        <div
          v-for="r in recordings"
          :key="r.id"
          class="row"
          :class="{ processing: r.status === 'processing' }"
        >
          <span class="row-thumb" :style="{ background: r.hue }">
            <img v-if="r.thumb" :src="r.thumb" class="row-thumb-img" alt="" @error="$event.target.style.display = 'none'" />
            <span v-else class="rt-play"><AppIcon name="play" :size="16" /></span>
            <span class="rt-tag font-data">{{ r.kind === 'audio' ? 'WAV' : 'MP4' }}</span>
          </span>
          <span class="row-info">
            <span class="row-name ellipsis">{{ r.name }}</span>
            <span class="row-meta font-data ellipsis">
              {{ r.status === 'processing' ? '正在探测媒体信息…' : `${r.meta} · ${r.size}` }}
            </span>
          </span>
          <span class="row-side">
            <span class="row-updated font-data">{{ collectionName(r.collectionId) }}</span>
            <button
              class="row-open as-btn"
              :disabled="r.status === 'processing'"
              @click="createFrom(r)"
            >创建项目</button>
          </span>
        </div>
        <div class="foot-action">
          <button class="btn btn-ghost btn-sm" @click="pickFromDisk">
            <AppIcon name="video" :size="15" /> 从磁盘导入录制…
          </button>
          <span class="foot-note font-data">AssetService::import_asset</span>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.view-scroll { width: 100%; height: 100%; overflow-y: auto; }
.view-inner { padding: clamp(14px, 1.8vw, 24px) clamp(16px, 2.6vw, 40px) clamp(24px, 3.4vh, 40px); }

/* 工具行：返回 + 页签 + 搜索合并一行 */
.head-row {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 14px;
  flex-wrap: wrap;
}
.back-btn {
  width: 30px; height: 30px; border-radius: 7px; flex: 0 0 auto;
  display: grid; place-items: center; color: var(--text-muted);
  background: var(--surface-panel-2); border: 1px solid var(--border-color);
  transition: all var(--transition);
}
.back-btn:hover { color: var(--color-primary); border-color: var(--color-indicator); }
.back-icon { transform: rotate(180deg); }

/* 页签 */
.tabs { display: flex; gap: 3px; border-bottom: 1px solid var(--border-color); flex: 0 0 auto; }
.tab {
  display: inline-flex; align-items: center; gap: 6px;
  padding: 7px 11px; font-size: 12px; font-weight: 600;
  color: var(--text-muted); border-bottom: 2px solid transparent;
  margin-bottom: -1px; transition: all var(--transition);
}
.tab:hover { color: var(--text-base); }
.tab.active { color: var(--color-selected); border-bottom-color: var(--color-selected); }
.tab em { font-style: normal; font-size: 9px; opacity: .7; }

/* 搜索：靠右 */
.search-row { position: relative; flex: 1 1 200px; max-width: 340px; margin-left: auto; }
.search-icon { position: absolute; left: 9px; top: 50%; transform: translateY(-50%); color: var(--text-muted); display: grid; place-items: center; }
.search-input { padding: 7px 10px 7px 29px; font-size: 12px; }

/* 列表 */
.list-section { display: flex; flex-direction: column; gap: 6px; }
.row {
  display: flex; align-items: center; gap: 12px;
  width: 100%; padding: 9px 11px; text-align: left;
  border-radius: var(--radius-md); border: 1px solid var(--border-color);
  background: var(--surface-panel); transition: all var(--transition);
}
button.row:hover { border-color: var(--color-indicator); background: var(--surface-hover); }
.row.processing { opacity: .6; }
.row-thumb {
  width: 58px; height: 36px; border-radius: 5px; flex: 0 0 auto;
  position: relative; display: grid; place-items: center; overflow: hidden;
}
.row-thumb-img {
  position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover;
}
.rt-play { color: rgba(255,255,255,.9); opacity: .85; }
.rt-tag {
  position: absolute; right: 3px; bottom: 2px;
  font-size: 7px; color: #fff; background: rgba(0,0,0,.45);
  padding: 0 3px; border-radius: 2px;
}
.row-info { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.row-name { font-size: 13px; font-weight: 600; color: var(--text-strong); }
.row-meta { font-size: 10px; color: var(--text-muted); }
.row-side { display: flex; align-items: center; gap: 12px; flex: 0 0 auto; }
.row-updated { font-size: 10px; color: var(--text-muted); }
.row-open { font-size: 11px; font-weight: 600; color: var(--color-selected); white-space: nowrap; }
.row-open.as-btn {
  padding: 5px 11px; border-radius: 6px;
  background: var(--surface-panel-2); border: 1px solid var(--border-color);
}
button.row-open.as-btn:hover:not(:disabled) { background: var(--color-selected); color: #fff; border-color: var(--color-selected); }
.row-open.as-btn:disabled { opacity: .5; cursor: not-allowed; }

/* 空态 */
.empty {
  display: flex; flex-direction: column; align-items: center; gap: 6px;
  padding: 44px 12px; color: var(--text-muted); font-size: 12px;
}
.empty em { font-size: 9px; opacity: .6; font-style: normal; }

/* 底部动作 */
.foot-action {
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  margin-top: 14px; padding-top: 14px; border-top: 1px solid var(--border-color);
  flex-wrap: wrap;
}
.foot-note { font-size: 9px; color: var(--text-muted); }
</style>
