<script setup>
import { ref, computed, watch } from 'vue'
import AppIcon from './AppIcon.vue'
import {
  collections,
  assets,
  queryAssets,
  collectionStats,
  importAssetToProject,
  relinkAsset,
  ASSET_KINDS,
} from '../stores/assets.js'

/**
 * 素材库浏览器
 * 对应模块 24「项目素材库与复用」：浏览、搜索排序、重新使用素材、缺失素材定位
 * mode="embedded" 嵌入编辑器左面板 | mode="page" 独立页面
 */
const props = defineProps({
  visible: { type: Boolean, default: false },
  mode: { type: String, default: 'embedded' },
})
const emit = defineEmits(['cancel', 'imported', 'close'])

const keyword = ref('')
const kindFilter = ref(null)
const activeCollection = ref(null)
const selectedIds = ref(new Set())

watch(
  () => props.visible,
  (v) => {
    if (v) {
      keyword.value = ''
      kindFilter.value = null
      activeCollection.value = null
      selectedIds.value = new Set()
    }
  },
)

const list = computed(() =>
  queryAssets({
    collectionId: activeCollection.value,
    keyword: keyword.value,
    kind: kindFilter.value,
  }),
)

const kindOptions = computed(() => {
  const counts = {}
  for (const a of assets.value) counts[a.kind] = (counts[a.kind] || 0) + 1
  return Object.entries(ASSET_KINDS).map(([id, cfg]) => ({
    id,
    ...cfg,
    count: counts[id] || 0,
  }))
})

function toggle(id) {
  const s = new Set(selectedIds.value)
  s.has(id) ? s.delete(id) : s.add(id)
  selectedIds.value = s
}

function toggleAll() {
  if (selectedIds.value.size === list.value.length) {
    selectedIds.value = new Set()
  } else {
    selectedIds.value = new Set(list.value.map((a) => a.id))
  }
}

/** 选中素材：交给上层（编辑器）建立引用 */
function importSelected() {
  emit('imported', [...selectedIds.value])
  selectedIds.value = new Set()
}

function relink(asset) {
  if (asset.status === 'missing') {
    relinkAsset(asset.id)
  }
}

function fmtSize(size) {
  if (!size || size === '—') return '—'
  return size
}
</script>

<template>
  <div class="lib" :class="mode">
    <!-- 头部 -->
    <div class="lib-head">
      <div class="lib-head-row">
        <span class="lib-title">
          <AppIcon name="layers" :size="15" /> 素材库
          <em class="font-data">{{ list.length }} ITEMS</em>
        </span>
        <button v-if="mode === 'page'" class="icon-btn sm" @click="emit('close')" aria-label="关闭">✕</button>
      </div>
      <!-- 搜索 -->
      <div class="search-row">
        <span class="search-icon"><AppIcon name="search" :size="14" /></span>
        <input v-model="keyword" class="input search-input" type="text" placeholder="搜索素材名称…" />
      </div>
      <!-- 类型筛选 -->
      <div class="kind-row">
        <button class="kind-chip" :class="{ active: kindFilter === null }" @click="kindFilter = null">全部</button>
        <button
          v-for="k in kindOptions"
          :key="k.id"
          class="kind-chip"
          :class="{ active: kindFilter === k.id }"
          :disabled="k.count === 0"
          @click="kindFilter = kindFilter === k.id ? null : k.id"
        >
          {{ k.label }} <em class="font-data">{{ k.count }}</em>
        </button>
      </div>
      <!-- 素材集筛选 -->
      <div class="col-row">
        <button class="col-chip" :class="{ active: activeCollection === null }" @click="activeCollection = null">
          全部素材集
        </button>
        <button
          v-for="c in collections"
          :key="c.id"
          class="col-chip"
          :class="{ active: activeCollection === c.id }"
          @click="activeCollection = activeCollection === c.id ? null : c.id"
        >
          {{ c.name }} <em class="font-data">{{ collectionStats(c.id).count }}</em>
        </button>
      </div>
    </div>

    <!-- 素材列表 -->
    <div class="lib-list">
      <div v-if="list.length === 0" class="lib-empty">
        <AppIcon name="search" :size="24" />
        <span>没有匹配的素材</span>
        <em class="font-data">NO MATCHING ASSET</em>
      </div>

      <div
        v-for="a in list"
        :key="a.id"
        class="asset-row"
        :class="{ selected: selectedIds.has(a.id), missing: a.status === 'missing' }"
        @click="toggle(a.id)"
      >
        <span class="row-check">
          <AppIcon v-if="selectedIds.has(a.id)" name="check" :size="12" />
        </span>
        <span class="row-thumb" :style="{ background: a.hue }">
          <img v-if="a.thumb" :src="a.thumb" class="row-thumb-img" alt="" @error="$event.target.style.display = 'none'" />
          <AppIcon v-else :name="ASSET_KINDS[a.kind]?.icon || 'video'" :size="15" />
        </span>
        <span class="row-info">
          <span class="row-name ellipsis selectable">{{ a.name }}</span>
          <span class="row-meta font-data ellipsis selectable">{{ a.meta }}</span>
        </span>
        <span class="row-right">
          <span v-if="a.status === 'missing'" class="row-missing" title="文件丢失，点击重新定位">
            <AppIcon name="warn" :size="12" />
          </span>
          <span v-else class="row-size font-data">{{ fmtSize(a.size) }}</span>
          <span v-if="a.refCount > 0" class="row-ref font-data" :title="`被 ${a.refCount} 处引用`">
            ×{{ a.refCount }}
          </span>
        </span>
      </div>
    </div>

    <!-- 底部操作 -->
    <div v-if="mode === 'embedded'" class="lib-foot">
      <button class="lib-selectall" @click="toggleAll">
        {{ selectedIds.size === list.length && list.length > 0 ? '取消全选' : '全选' }}
      </button>
      <span class="lib-count font-data">{{ selectedIds.size }} 已选</span>
      <button class="btn btn-primary btn-sm" :disabled="selectedIds.size === 0" @click="importSelected">
        <AppIcon name="plus" :size="14" /> 添加到项目
      </button>
    </div>
  </div>
</template>

<style scoped>
.lib { display: flex; flex-direction: column; min-height: 0; height: 100%; background: var(--surface-panel); }
.lib.page { border-radius: var(--radius-lg); border: 1px solid var(--border-color); overflow: hidden; }

.lib-head { padding: 10px; border-bottom: 1px solid var(--border-color); flex: 0 0 auto; }
.lib-head-row { display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; }
.lib-title { display: flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 700; color: var(--text-strong); }
.lib-title em { font-size: 9px; color: var(--text-muted); font-style: normal; font-weight: 400; }

.search-row { position: relative; margin-bottom: 8px; }
.search-icon { position: absolute; left: 8px; top: 50%; transform: translateY(-50%); color: var(--text-muted); display: grid; place-items: center; }
.search-input { padding: 6px 8px 6px 27px; font-size: 11px; }

.kind-row, .col-row { display: flex; flex-wrap: wrap; gap: 4px; }
.col-row { margin-top: 5px; }
.kind-chip, .col-chip {
  padding: 3px 8px; border-radius: 999px; font-size: 10px;
  background: var(--surface-panel-2); border: 1px solid var(--border-color); color: var(--text-muted);
  transition: all var(--transition); white-space: nowrap;
}
.kind-chip:hover:not(:disabled), .col-chip:hover { border-color: var(--color-indicator); }
.kind-chip.active, .col-chip.active { background: var(--color-selected); color: #fff; border-color: var(--color-selected); }
.kind-chip em, .col-chip em { font-style: normal; opacity: .7; margin-left: 2px; }
.kind-chip:disabled { opacity: .35; cursor: not-allowed; }

.lib-list { flex: 1; overflow-y: auto; min-height: 0; padding: 6px; }
.lib-empty { display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 30px 12px; color: var(--text-muted); font-size: 11px; }
.lib-empty em { font-size: 8px; opacity: .6; font-style: normal; }

.asset-row { display: flex; align-items: center; gap: 7px; padding: 6px; border-radius: 6px; cursor: pointer; transition: background var(--transition); }
.asset-row:hover { background: var(--surface-hover); }
.asset-row.selected { background: var(--surface-active); }
.asset-row.missing { opacity: .62; }
.row-check { width: 15px; height: 15px; border-radius: 4px; border: 1.5px solid var(--border-strong); flex: 0 0 auto; display: grid; place-items: center; color: #fff; }
.asset-row.selected .row-check { background: var(--color-selected); border-color: var(--color-selected); }
.row-thumb { width: 30px; height: 26px; border-radius: 4px; flex: 0 0 auto; display: grid; place-items: center; color: #fff; opacity: .9; overflow: hidden; position: relative; }
.row-thumb-img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.row-info { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
.row-name { font-size: 11px; color: var(--text-strong); }
.row-meta { font-size: 9px; color: var(--text-muted); }
.row-right { display: flex; align-items: center; gap: 5px; flex: 0 0 auto; }
.row-size { font-size: 9px; color: var(--text-muted); }
.row-ref { font-size: 9px; color: var(--color-primary); background: color-mix(in srgb, var(--color-primary) 12%, transparent); padding: 1px 5px; border-radius: 999px; }
.row-missing { color: var(--color-badge); display: grid; place-items: center; cursor: pointer; }

.lib-foot { flex: 0 0 auto; display: flex; align-items: center; gap: 8px; padding: 8px 10px; border-top: 1px solid var(--border-color); background: var(--surface-panel-2); }
.lib-selectall { font-size: 10px; color: var(--color-selected); font-weight: 600; }
.lib-count { font-size: 10px; color: var(--text-muted); margin-left: auto; }
.btn:disabled { opacity: .45; cursor: not-allowed; }
.icon-btn { width: 24px; height: 24px; border-radius: 5px; display: grid; place-items: center; color: var(--text-muted); font-size: 12px; }
.icon-btn:hover { background: var(--surface-hover); color: var(--color-danger); }
</style>
