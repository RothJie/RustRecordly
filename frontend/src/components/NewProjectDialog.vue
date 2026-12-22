<script setup>
import { ref, computed, watch, nextTick } from 'vue'
import AppIcon from './AppIcon.vue'

/**
 * 新建项目对话框
 * 对应后端契约：ProjectService::create_project(CreateProjectRequest) -> Project
 *   - name        : 用户填写
 *   - media_root  : 项目落盘根目录（决定 project.recordly / project.sqlite / media 等目录树位置）
 *   - ratio       : 画布宽高比（16:9 / 9:16 / 1:1），对应模块 16 背景与画布
 * 创建成功后由父组件跳转编辑器。
 */
const props = defineProps({
  visible: { type: Boolean, default: false },
})
const emit = defineEmits(['cancel', 'created'])

const name = ref('')
const mediaRoot = ref('')
const ratio = ref('16:9')
const nameInput = ref(null)
const creating = ref(false)

const RATIOS = [
  { id: '16:9', label: '16:9', desc: '横屏 · 1920×1080', w: 16, h: 9 },
  { id: '9:16', label: '9:16', desc: '竖屏 · 1080×1920', w: 9, h: 16 },
  { id: '1:1', label: '1:1', desc: '方形 · 1080×1080', w: 1, h: 1 },
]

const trimmedName = computed(() => name.value.trim())
const canCreate = computed(() => trimmedName.value.length > 0 && mediaRoot.value.trim().length > 0 && !creating.value)

// 打开时重置表单并聚焦名称输入框
watch(
  () => props.visible,
  async (v) => {
    if (!v) return
    name.value = ''
    ratio.value = '16:9'
    mediaRoot.value = 'D:/Recordly/Projects'
    creating.value = false
    await nextTick()
    nameInput.value?.focus()
  },
)

function confirm() {
  if (!canCreate.value) return
  creating.value = true
  // 模拟 Rust 侧 create_project 的异步落盘过程
  setTimeout(() => {
    creating.value = false
    emit('created', {
      name: trimmedName.value,
      mediaRoot: mediaRoot.value.trim(),
      ratio: ratio.value,
    })
  }, 700)
}

function pickFolder() {
  // 真实实现由 Rust 侧 rfd 打开原生目录选择器
  mediaRoot.value = 'D:/Recordly/Projects/' + (trimmedName.value || '未命名项目')
}

// 简易占位符弹层，便于原型演示
function openPicker() {
  const current = mediaRoot.value || 'D:/Recordly/Projects'
  const input = prompt('选择项目保存位置（原型演示，实际由原生目录选择器提供）', current)
  if (input && input.trim()) mediaRoot.value = input.trim()
}
</script>

<template>
  <transition name="dlg">
    <div v-if="visible" class="dlg-overlay" @click.self="emit('cancel')">
      <div class="dlg card" role="dialog" aria-modal="true">
        <div class="dlg-head">
          <span class="dlg-icon"><AppIcon name="plus" :size="19" /></span>
          <div class="dlg-head-text">
            <h2 class="section-title">新建项目</h2>
            <p class="dlg-sub">创建后立即进入编辑器，可在设置中随时调整</p>
          </div>
          <button class="icon-btn" @click="emit('cancel')" aria-label="关闭">✕</button>
        </div>

        <div class="dlg-body">
          <!-- 项目名称 -->
          <div class="field">
            <label class="field-label">项目名称 <span class="req">*</span></label>
            <input
              ref="nameInput"
              v-model="name"
              class="input"
              type="text"
              placeholder="例如：产品演示 Q4"
              maxlength="60"
              @keyup.enter="canCreate && confirm()"
            />
            <span class="field-hint">将作为项目文件名与最近项目列表中的标题</span>
          </div>

          <!-- 保存位置 -->
          <div class="field">
            <label class="field-label">保存位置 <span class="req">*</span></label>
            <div class="path-row">
              <div class="path-input font-data ellipsis selectable">
                <AppIcon name="folder" :size="14" />
                <span class="ellipsis">{{ mediaRoot || '尚未选择目录' }}</span>
              </div>
              <button class="btn btn-ghost btn-sm" @click="openPicker">浏览…</button>
            </div>
            <span class="field-hint">
              将在该目录下创建 <code class="font-data">project.recordly</code>、<code class="font-data">project.sqlite</code>
              及 media / cache / exports 子目录
            </span>
          </div>

          <!-- 画布比例 -->
          <div class="field">
            <label class="field-label">画布比例</label>
            <div class="ratio-grid">
              <button
                v-for="r in RATIOS"
                :key="r.id"
                class="ratio-card"
                :class="{ active: ratio === r.id }"
                @click="ratio = r.id"
              >
                <span class="ratio-box" :style="{ aspectRatio: `${r.w} / ${r.h}` }"></span>
                <span class="ratio-text">
                  <span class="ratio-label font-data">{{ r.label }}</span>
                  <span class="ratio-desc">{{ r.desc }}</span>
                </span>
                <span v-if="ratio === r.id" class="ratio-check"><AppIcon name="check" :size="12" /></span>
              </button>
            </div>
          </div>
        </div>

        <div class="dlg-foot">
          <span class="foot-note font-data">CREATE_PROJECT · SCHEMA v1</span>
          <div class="foot-actions">
            <button class="btn btn-ghost" @click="emit('cancel')" :disabled="creating">取消</button>
            <button class="btn btn-primary" @click="confirm" :disabled="!canCreate">
              <span v-if="creating" class="spinner"></span>
              <AppIcon v-else name="editor" :size="16" />
              {{ creating ? '创建中…' : '创建并打开' }}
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
  width: min(520px, 100%);
  max-height: calc(100vh - 48px);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  box-shadow: 0 24px 70px rgba(0, 0, 0, 0.35);
}
.dlg-head {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 18px 20px 14px;
  border-bottom: 1px solid var(--border-color);
}
.dlg-icon {
  width: 34px;
  height: 34px;
  border-radius: 9px;
  flex: 0 0 auto;
  display: grid;
  place-items: center;
  background: var(--color-primary);
  color: var(--text-on-primary);
}
.dlg-head-text { flex: 1; min-width: 0; }
.dlg-head-text .section-title { font-size: 19px; }
.dlg-sub { font-size: 11px; color: var(--text-muted); margin-top: 3px; }
.dlg-head .icon-btn { color: var(--text-muted); font-size: 13px; }
.dlg-head .icon-btn:hover { background: var(--surface-hover); color: var(--color-danger); }

.dlg-body {
  padding: 16px 20px;
  overflow-y: auto;
  flex: 1;
  min-height: 0;
}
.field { margin-bottom: 16px; }
.field:last-child { margin-bottom: 0; }
.field-label { display: block; font-size: 11px; font-weight: 600; color: var(--text-base); margin-bottom: 6px; }
.req { color: var(--color-badge); }
.field-hint { display: block; font-size: 10px; color: var(--text-muted); margin-top: 6px; line-height: 1.6; }
.field-hint code {
  background: var(--surface-inset);
  padding: 1px 5px;
  border-radius: 3px;
  font-size: 10px;
  color: var(--color-primary);
}
.path-row { display: flex; gap: 8px; align-items: stretch; }
.path-input { flex: 1; min-width: 0; display: flex; align-items: center; gap: 7px; padding: 8px 10px; border-radius: var(--radius-md); background: var(--surface-inset); border: 1px solid var(--border-color); font-size: 11px; color: var(--text-base); }

.ratio-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 9px; }
.ratio-card {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 7px;
  padding: 12px 8px 10px;
  border-radius: var(--radius-md);
  border: 1.5px solid var(--border-color);
  background: var(--surface-panel-2);
  transition: all var(--transition);
}
.ratio-card:hover { border-color: var(--color-indicator); }
.ratio-card.active { border-color: var(--color-selected); background: var(--surface-active); }
.ratio-box {
  width: 34px;
  max-height: 30px;
  border-radius: 4px;
  background: var(--color-indicator);
  opacity: .55;
  transition: all var(--transition);
}
.ratio-card.active .ratio-box { opacity: 1; background: var(--color-selected); }
.ratio-text { display: flex; flex-direction: column; align-items: center; line-height: 1.3; }
.ratio-label { font-size: 12px; font-weight: 700; color: var(--text-strong); }
.ratio-desc { font-size: 9px; color: var(--text-muted); white-space: nowrap; }
.ratio-check {
  position: absolute;
  top: 6px;
  right: 6px;
  width: 17px;
  height: 17px;
  border-radius: 50%;
  background: var(--color-selected);
  color: #fff;
  display: grid;
  place-items: center;
}

.dlg-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 13px 20px;
  border-top: 1px solid var(--border-color);
  background: var(--surface-panel-2);
}
.foot-note { font-size: 9px; color: var(--text-muted); }
.foot-actions { display: flex; gap: 9px; }
.btn:disabled { opacity: .5; cursor: not-allowed; }
.spinner {
  width: 13px;
  height: 13px;
  border: 2px solid rgba(255, 255, 255, 0.35);
  border-top-color: #fff;
  border-radius: 50%;
  animation: spin 0.7s linear infinite;
}
@keyframes spin { to { transform: rotate(360deg); } }

.dlg-enter-active, .dlg-leave-active { transition: opacity 180ms ease; }
.dlg-enter-active .dlg, .dlg-leave-active .dlg { transition: transform 180ms cubic-bezier(0.4, 0, 0.2, 1); }
.dlg-enter-from, .dlg-leave-to { opacity: 0; }
.dlg-enter-from .dlg, .dlg-leave-to .dlg { transform: translateY(14px) scale(0.97); }

@media (max-width: 560px) {
  .ratio-grid { grid-template-columns: 1fr; }
  .ratio-card { flex-direction: row; justify-content: flex-start; }
}
</style>
