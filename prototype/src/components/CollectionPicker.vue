<script setup>
import { ref, computed, watch, nextTick } from 'vue'
import AppIcon from './AppIcon.vue'
import { collections, assetsOf, collectionStats, createCollection, renameCollection, deleteCollection } from '../stores/assets.js'

/**
 * 素材集选择器
 * 两种用法：
 *  1. mode="target" —— 录制前选择「录到哪个素材集」
 *  2. mode="manage" —— 素材集管理（新建/重命名/删除）
 */
const props = defineProps({
  visible: { type: Boolean, default: false },
  selectedId: { type: String, default: '' },
  mode: { type: String, default: 'target' },
})
const emit = defineEmits(['cancel', 'select', 'change'])

const editingId = ref(null)
const editName = ref('')
const showCreate = ref(false)
const newName = ref('')
const newDesc = ref('')
const nameInput = ref(null)

const selected = computed(() => collections.value.find((c) => c.id === props.selectedId) || null)

watch(
  () => props.visible,
  async (v) => {
    if (!v) return
    editingId.value = null
    showCreate.value = false
    newName.value = ''
    newDesc.value = ''
    await nextTick()
  },
)

function choose(col) {
  emit('select', col)
  emit('change', col.id)
  emit('cancel')
}

function startRename(col) {
  editingId.value = col.id
  editName.value = col.name
  nextTick(() => nameInput.value?.focus())
}
function commitRename() {
  if (editingId.value && editName.value.trim()) {
    renameCollection(editingId.value, editName.value)
  }
  editingId.value = null
}

function confirmCreate() {
  if (!newName.value.trim()) return
  const col = createCollection(newName.value, newDesc.value)
  showCreate.value = false
  newName.value = ''
  newDesc.value = ''
  choose(col)
}

function remove(col) {
  if (col.builtin) return
  if (!confirm(`删除素材集「${col.name}」？\n其中素材不会被删除，将移回默认素材集。`)) return
  deleteCollection(col.id)
  if (props.selectedId === col.id) emit('change', collections.value.find((c) => c.builtin)?.id)
}
</script>

<template>
  <transition name="dlg">
    <div v-if="visible" class="dlg-overlay" @click.self="emit('cancel')">
      <div class="dlg card">
        <div class="dlg-head">
          <span class="dlg-icon"><AppIcon name="layers" :size="18" /></span>
          <div class="dlg-head-text">
            <h2 class="section-title">素材集</h2>
            <p class="dlg-sub">
              {{ mode === 'target' ? '选择素材的归属集合，录制产物与导入文件都归档于此' : '管理素材集的归档结构' }}
            </p>
          </div>
          <button class="icon-btn" @click="emit('cancel')" aria-label="关闭">✕</button>
        </div>

        <div class="dlg-body">
          <!-- 新建 -->
          <div v-if="showCreate" class="create-box">
            <input
              v-model="newName"
              class="input"
              type="text"
              placeholder="素材集名称，如「产品演示素材」"
              maxlength="40"
              @keyup.enter="confirmCreate"
            />
            <input
              v-model="newDesc"
              class="input"
              type="text"
              placeholder="备注说明（可选）"
              maxlength="60"
              @keyup.enter="confirmCreate"
            />
            <div class="create-actions">
              <button class="btn btn-ghost btn-sm" @click="showCreate = false">取消</button>
              <button class="btn btn-primary btn-sm" :disabled="!newName.trim()" @click="confirmCreate">创建</button>
            </div>
          </div>

          <div class="col-list">
            <div
              v-for="col in collections"
              :key="col.id"
              class="col-item"
              :class="{ active: selectedId === col.id }"
              @click="!editingId && choose(col)"
            >
              <span class="col-radio"><i></i></span>
              <span class="col-main">
                <template v-if="editingId === col.id">
                  <input
                    ref="nameInput"
                    v-model="editName"
                    class="input input-inline"
                    type="text"
                    @click.stop
                    @keyup.enter="commitRename"
                    @keyup.esc="editingId = null"
                    @blur="commitRename"
                  />
                </template>
                <template v-else>
                  <span class="col-name">
                    {{ col.name }}
                    <span v-if="col.builtin" class="col-tag font-data">DEFAULT</span>
                  </span>
                  <span class="col-desc ellipsis selectable">{{ col.desc || '暂无说明' }}</span>
                </template>
              </span>
              <span class="col-stats font-data">
                <span class="stat-num">{{ collectionStats(col.id).count }}</span> 项
                <span v-if="collectionStats(col.id).missing" class="stat-missing">
                  · {{ collectionStats(col.id).missing }} 缺失
                </span>
              </span>
              <span class="col-actions" @click.stop>
                <button class="mini-icon" title="重命名" @click="startRename(col)">
                  <AppIcon name="text" :size="13" />
                </button>
                <button v-if="!col.builtin" class="mini-icon danger" title="删除" @click="remove(col)">
                  <AppIcon name="stop" :size="12" />
                </button>
              </span>
            </div>
          </div>
        </div>

        <div class="dlg-foot">
          <button class="btn btn-ghost btn-sm" @click="showCreate = true">
            <AppIcon name="plus" :size="14" /> 新建素材集
          </button>
          <div class="foot-actions">
            <button class="btn btn-ghost" @click="emit('cancel')">取消</button>
            <button class="btn btn-primary" :disabled="!selectedId" @click="selected && choose(selected)">
              确定
            </button>
          </div>
        </div>
      </div>
    </div>
  </transition>
</template>

<style scoped>
.dlg-overlay {
  position: fixed;
  inset: 0;
  z-index: 100;
  background: var(--backdrop);
  backdrop-filter: blur(3px);
  display: grid;
  place-items: center;
  padding: 24px;
}
.dlg {
  width: min(560px, 100%);
  max-height: calc(100vh - 48px);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  box-shadow: 0 24px 70px rgba(0, 0, 0, 0.35);
}
.dlg-head { display: flex; align-items: flex-start; gap: 12px; padding: 18px 20px 14px; border-bottom: 1px solid var(--border-color); }
.dlg-icon { width: 34px; height: 34px; border-radius: 9px; flex: 0 0 auto; display: grid; place-items: center; background: var(--color-primary); color: var(--text-on-primary); }
.dlg-head-text { flex: 1; min-width: 0; }
.dlg-head-text .section-title { font-size: 19px; }
.dlg-sub { font-size: 11px; color: var(--text-muted); margin-top: 3px; }
.dlg-head .icon-btn { color: var(--text-muted); font-size: 13px; }
.dlg-head .icon-btn:hover { background: var(--surface-hover); color: var(--color-danger); }

.dlg-body { padding: 16px 20px; overflow-y: auto; flex: 1; min-height: 0; }

.create-box { display: flex; flex-direction: column; gap: 8px; padding: 12px; margin-bottom: 14px; border-radius: var(--radius-md); background: var(--surface-panel-2); border: 1px solid var(--color-indicator); }
.create-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 2px; }
.btn:disabled { opacity: .5; cursor: not-allowed; }

.col-list { display: flex; flex-direction: column; gap: 6px; }
.col-item { display: flex; align-items: center; gap: 11px; padding: 10px 12px; border-radius: var(--radius-md); border: 1.5px solid var(--border-color); background: var(--surface-panel-2); cursor: pointer; transition: all var(--transition); }
.col-item:hover { border-color: var(--color-indicator); }
.col-item.active { border-color: var(--color-selected); background: var(--surface-active); }
.col-radio { width: 16px; height: 16px; border-radius: 50%; border: 2px solid var(--border-strong); flex: 0 0 auto; display: grid; place-items: center; }
.col-item.active .col-radio { border-color: var(--color-selected); }
.col-item.active .col-radio i { width: 8px; height: 8px; border-radius: 50%; background: var(--color-selected); }
.col-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.col-name { font-size: 13px; font-weight: 600; color: var(--text-strong); display: flex; align-items: center; gap: 7px; }
.col-tag { font-size: 8px; color: var(--text-muted); border: 1px solid var(--border-strong); padding: 1px 5px; border-radius: 3px; font-weight: 400; }
.col-desc { font-size: 10px; color: var(--text-muted); }
.input-inline { padding: 5px 8px; font-size: 12px; }
.col-stats { font-size: 10px; color: var(--text-muted); flex: 0 0 auto; }
.stat-num { color: var(--text-base); font-weight: 700; }
.stat-missing { color: var(--color-badge); }
.col-actions { display: flex; gap: 3px; opacity: 0; transition: opacity var(--transition); flex: 0 0 auto; }
.col-item:hover .col-actions { opacity: 1; }
.mini-icon { width: 22px; height: 22px; border-radius: 5px; display: grid; place-items: center; color: var(--text-muted); }
.mini-icon:hover { background: var(--surface-hover); color: var(--color-primary); }
.mini-icon.danger:hover { background: color-mix(in srgb, var(--color-badge) 14%, transparent); color: var(--color-badge); }

.dlg-foot { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 13px 20px; border-top: 1px solid var(--border-color); background: var(--surface-panel-2); }
.foot-actions { display: flex; gap: 9px; }

.dlg-enter-active, .dlg-leave-active { transition: opacity 180ms ease; }
.dlg-enter-active .dlg, .dlg-leave-active .dlg { transition: transform 180ms cubic-bezier(0.4, 0, 0.2, 1); }
.dlg-enter-from, .dlg-leave-to { opacity: 0; }
.dlg-enter-from .dlg, .dlg-leave-to .dlg { transform: translateY(14px) scale(0.97); }
</style>
