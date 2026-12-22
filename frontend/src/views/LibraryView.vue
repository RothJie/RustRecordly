<script setup>
import { ref, computed } from 'vue'
import AppIcon from '../components/AppIcon.vue'
import AssetLibrary from '../components/AssetLibrary.vue'
import CollectionPicker from '../components/CollectionPicker.vue'
import { collections, collectionStats, totalAssetCount, importRecordingFromDisk } from '../stores/assets.js'

/**
 * 素材库页面（模块 24 项目素材库与复用）
 * 全局素材集的浏览入口：查看各素材集统计、进入素材集筛选、管理素材集
 */
const showManage = ref(false)
const activeCollection = ref(null)

/** 真实导入：原生文件选择器 → 后端登记 */
async function importAsset() {
  await importRecordingFromDisk()
}

const stats = computed(() =>
  collections.value.map((c) => ({ col: c, ...collectionStats(c.id) })),
)

const totalSize = computed(() =>
  stats.value.reduce((s, x) => s + x.size, 0).toFixed(1),
)
</script>

<template>
  <div class="view-scroll">
    <div class="view-inner">
      <div class="page-head">
        <div>
          <h1 class="section-title page-title">素材库</h1>
          <p class="page-desc">所有录制与导入素材的归档中心，跨项目复用。</p>
        </div>
        <div class="head-actions">
          <button class="btn btn-ghost btn-sm" @click="showManage = true">
            <AppIcon name="settings" :size="15" /> 管理素材集
          </button>
          <button class="btn btn-primary btn-sm" @click="importAsset">
            <AppIcon name="plus" :size="15" /> 导入素材
          </button>
        </div>
      </div>

      <!-- 概览 -->
      <div class="overview">
        <div class="ov-card card">
          <span class="ov-num font-data">{{ totalAssetCount }}</span>
          <span class="ov-label">素材总数</span>
        </div>
        <div class="ov-card card">
          <span class="ov-num font-data">{{ collections.length }}</span>
          <span class="ov-label">素材集</span>
        </div>
        <div class="ov-card card">
          <span class="ov-num font-data">{{ totalSize }}<em> MB</em></span>
          <span class="ov-label">占用空间</span>
        </div>
        <div class="ov-card card" :class="{ warn: stats.some(s => s.missing > 0) }">
          <span class="ov-num font-data">{{ stats.reduce((s, x) => s + x.missing, 0) }}</span>
          <span class="ov-label">缺失待定位</span>
        </div>
      </div>

      <!-- 素材集 -->
      <section class="col-section">
        <h2 class="section-title sec-title">素材集</h2>
        <div class="col-grid">
          <button
            v-for="s in stats"
            :key="s.col.id"
            class="col-card card"
            @click="activeCollection = s.col.id"
          >
            <div class="col-card-head">
              <span class="cc-icon"><AppIcon name="layers" :size="17" /></span>
              <span class="cc-name ellipsis">{{ s.col.name }}</span>
              <span v-if="s.col.builtin" class="cc-tag font-data">DEFAULT</span>
            </div>
            <p class="cc-desc ellipsis selectable">{{ s.col.desc || '暂无说明' }}</p>
            <div class="cc-stats font-data">
              <span>{{ s.count }} 项</span>
              <span v-if="s.video">{{ s.video }} 视频</span>
              <span v-if="s.audio">{{ s.audio }} 音频</span>
              <span v-if="s.missing" class="cc-missing">{{ s.missing }} 缺失</span>
            </div>
            <div class="cc-bar">
              <span class="cc-bar-v" :style="{ width: Math.min(100, (s.count / Math.max(1, totalAssetCount)) * 100 * 3) + '%' }"></span>
            </div>
          </button>
        </div>
      </section>

      <!-- 素材浏览 -->
      <section class="browse-section">
        <h2 class="section-title sec-title">
          {{ activeCollection ? collections.find(c => c.id === activeCollection)?.name : '全部素材' }}
        </h2>
        <div class="browse-box card">
          <AssetLibrary :visible="true" mode="embedded" />
        </div>
      </section>
    </div>

    <CollectionPicker
      :visible="showManage"
      mode="manage"
      @cancel="showManage = false"
    />
  </div>
</template>

<style scoped>
.view-scroll { width: 100%; height: 100%; overflow-y: auto; }
.view-inner { padding: clamp(16px, 2.2vw, 32px) clamp(16px, 2.6vw, 40px) clamp(28px, 4vh, 48px); }
.page-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; margin-bottom: clamp(14px, 1.6vh, 20px); flex-wrap: wrap; }
.page-title { font-size: clamp(22px, 2vw, 28px); }
.page-desc { color: var(--text-muted); font-size: 12px; margin-top: 4px; }
.head-actions { display: flex; gap: 9px; flex-wrap: wrap; }

/* 概览 */
.overview { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(150px, 100%), 1fr)); gap: clamp(10px, 1vw, 14px); margin-bottom: clamp(18px, 2vh, 24px); }
.ov-card { padding: clamp(13px, 1.2vw, 17px); display: flex; flex-direction: column; gap: 3px; }
.ov-num { font-size: clamp(20px, 1.9vw, 26px); color: var(--text-strong); font-weight: 700; line-height: 1.1; }
.ov-num em { font-size: 12px; color: var(--text-muted); font-style: normal; }
.ov-label { font-size: 11px; color: var(--text-muted); }
.ov-card.warn .ov-num { color: var(--color-badge); }

/* 素材集 */
.sec-title { font-size: clamp(16px, 1.4vw, 19px); margin-bottom: clamp(10px, 1vw, 14px); }
.col-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(250px, 100%), 1fr)); gap: clamp(12px, 1.1vw, 16px); margin-bottom: clamp(18px, 2vh, 24px); }
.col-card { padding: clamp(13px, 1.2vw, 16px); text-align: left; transition: all var(--transition); display: flex; flex-direction: column; gap: 7px; }
.col-card:hover { transform: translateY(-2px); box-shadow: var(--shadow-panel); border-color: var(--color-indicator); }
.col-card-head { display: flex; align-items: center; gap: 8px; min-width: 0; }
.cc-icon { width: 28px; height: 28px; border-radius: 7px; flex: 0 0 auto; display: grid; place-items: center; background: color-mix(in srgb, var(--color-primary) 13%, transparent); color: var(--color-primary); }
.cc-name { font-size: 13px; font-weight: 600; color: var(--text-strong); flex: 1; min-width: 0; }
.cc-tag { font-size: 8px; color: var(--text-muted); border: 1px solid var(--border-strong); padding: 1px 5px; border-radius: 3px; flex: 0 0 auto; }
.cc-desc { font-size: 10px; color: var(--text-muted); }
.cc-stats { display: flex; flex-wrap: wrap; gap: 9px; font-size: 10px; color: var(--text-muted); }
.cc-missing { color: var(--color-badge); }
.cc-bar { height: 3px; border-radius: 2px; background: var(--surface-inset); overflow: hidden; }
.cc-bar-v { display: block; height: 100%; border-radius: 2px; background: var(--color-primary); }

/* 浏览 */
.browse-box { height: clamp(320px, 46vh, 480px); overflow: hidden; }
.browse-box .lib { height: 100%; }
</style>
