import { ref, computed } from 'vue'
import { invoke, assetUrl, isTauri } from '../api'

/**
 * 图层编辑：字幕 / 标注 / 缩放片段
 *
 * 时间坐标均为「输出时间轴秒」，与 editor.js 的 clips 输出时间一致。
 * 字幕与标注用 Canvas 渲染成透明 PNG（本项目 ffmpeg 未启用 drawtext/libass），
 * 导出时交由后端 save_overlay_png + overlay 滤镜按时间区间合成。
 */

export const captions = ref([])
export const annotations = ref([])
export const zooms = ref([])

export const selectedOverlayId = ref(null)

let seq = 0
function newId(prefix) {
  seq += 1
  return `${prefix}_${Date.now().toString(36)}_${seq}`
}

const CAPTION_STYLE = {
  fontSize: 40, color: '#ffffff', bgColor: '#000000', bgOpacity: 0.55,
  animation: 'none', bottom: 0.12, maxWidth: 0.86,
}

export function addCaption(opts = {}) {
  const c = {
    id: newId('cap'),
    text: opts.text ?? '双击编辑字幕',
    start: opts.start ?? 0,
    end: opts.end ?? 2,
    style: { ...CAPTION_STYLE, ...(opts.style || {}) },
  }
  captions.value.push(c)
  selectedOverlayId.value = c.id
  return c
}

export function addAnnotation(opts = {}) {
  const a = {
    id: newId('ann'),
    type: opts.type || 'text', // text | arrow | image | blur
    start: opts.start ?? 0,
    end: opts.end ?? 3,
    x: opts.x ?? 0.5, y: opts.y ?? 0.3,
    w: opts.w ?? 0.3, h: opts.h ?? 0.12,
    text: opts.text ?? '标注文字',
    color: opts.color ?? '#ffd54a',
    fontSize: opts.fontSize ?? 36,
    direction: opts.direction ?? 'right',
    imagePath: opts.imagePath ?? '',
    blurStrength: opts.blurStrength ?? 12,
    maskStyle: opts.maskStyle ?? 'blur', // blur | pixelate | solid
  }
  annotations.value.push(a)
  selectedOverlayId.value = a.id
  return a
}

export function addZoom(opts = {}) {
  const z = {
    id: newId('zoom'),
    start: opts.start ?? 0,
    end: opts.end ?? 2,
    focusX: opts.focusX ?? 0.5,
    focusY: opts.focusY ?? 0.5,
    amount: opts.amount ?? 1.8,
  }
  zooms.value.push(z)
  selectedOverlayId.value = z.id
  return z
}

export function findOverlay(id) {
  return captions.value.find((c) => c.id === id)
    || annotations.value.find((a) => a.id === id)
    || zooms.value.find((z) => z.id === id)
    || null
}

export function removeOverlay(id) {
  const ci = captions.value.findIndex((c) => c.id === id)
  if (ci >= 0) captions.value.splice(ci, 1)
  const ai = annotations.value.findIndex((a) => a.id === id)
  if (ai >= 0) annotations.value.splice(ai, 1)
  const zi = zooms.value.findIndex((z) => z.id === id)
  if (zi >= 0) zooms.value.splice(zi, 1)
  if (selectedOverlayId.value === id) selectedOverlayId.value = null
}

export function resetOverlays() {
  captions.value = []
  annotations.value = []
  zooms.value = []
  selectedOverlayId.value = null
}

/** 序列化 / 恢复（项目文件） */
export function serializeOverlays() {
  return {
    captions: JSON.parse(JSON.stringify(captions.value)),
    annotations: JSON.parse(JSON.stringify(annotations.value)),
    zooms: JSON.parse(JSON.stringify(zooms.value)),
  }
}
export function restoreOverlays(data) {
  if (!data) return
  captions.value = Array.isArray(data.captions) ? data.captions : []
  annotations.value = Array.isArray(data.annotations) ? data.annotations : []
  zooms.value = Array.isArray(data.zooms) ? data.zooms : []
  selectedOverlayId.value = null
}

// ---------------- Canvas 渲染 ----------------

function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + rr, y)
  ctx.arcTo(x + w, y, x + w, y + h, rr)
  ctx.arcTo(x + w, y + h, x, y + h, rr)
  ctx.arcTo(x, y + h, x, y, rr)
  ctx.arcTo(x, y, x + w, y, rr)
  ctx.closePath()
}

/** 把一个字幕画到 ctx 上（全画幅坐标） */
function drawCaption(ctx, cap, W, H, t) {
  const s = cap.style || CAPTION_STYLE
  const text = String(cap.text || '')
  if (!text.trim()) return
  // 动画透明度
  let alpha = 1
  if (s.animation === 'fade') {
    const d = 0.35
    alpha = Math.min(1, (t - cap.start) / d, (cap.end - t) / d)
  } else if (s.animation === 'rise' || s.animation === 'pop') {
    alpha = Math.min(1, (t - cap.start) / 0.3, (cap.end - t) / 0.3)
  }
  alpha = Math.max(0, Math.min(1, alpha))
  if (alpha <= 0) return

  ctx.save()
  ctx.globalAlpha = alpha
  const fontSize = s.fontSize * (H / 1080)
  ctx.font = `600 ${fontSize}px "Microsoft YaHei", Arial, sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const maxW = W * (s.maxWidth || 0.86)
  // 简单折行
  const lines = []
  let cur = ''
  for (const ch of text) {
    const test = cur + ch
    if (ctx.measureText(test).width > maxW - 32 && cur) { lines.push(cur); cur = ch }
    else cur = test
  }
  if (cur) lines.push(cur)
  const lineH = fontSize * 1.28
  const boxH = lineH * lines.length + 24
  const cx = W / 2
  const cy = H - H * (s.bottom ?? 0.12) - boxH / 2
  if (s.bgOpacity > 0) {
    ctx.fillStyle = hexA(s.bgColor, (s.bgOpacity ?? 0.5) * alpha)
    roundRect(ctx, cx - maxW / 2, cy - boxH / 2, maxW, boxH, fontSize * 0.28)
    ctx.fill()
  }
  ctx.fillStyle = s.color || '#ffffff'
  lines.forEach((ln, i) => {
    let ly = cy + (i - (lines.length - 1) / 2) * lineH
    if (s.animation === 'rise') ly += (1 - alpha) * fontSize * 0.6
    if (s.animation === 'pop') {
      const sc = 0.85 + alpha * 0.15
      ctx.save()
      ctx.translate(cx, ly)
      ctx.scale(sc, sc)
      ctx.fillText(ln, 0, 0)
      ctx.restore()
    } else {
      ctx.fillText(ln, cx, ly)
    }
  })
  ctx.restore()
}

function hexA(hex, a) {
  const h = String(hex || '#000000').replace('#', '')
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h.padEnd(6, '0')
  const r = parseInt(full.slice(0, 2), 16) || 0
  const g = parseInt(full.slice(2, 4), 16) || 0
  const b = parseInt(full.slice(4, 6), 16) || 0
  return `rgba(${r},${g},${b},${a})`
}

/** 把一个标注画到 ctx 上 */
function drawAnnotation(ctx, ann, W, H, t, imageEl) {
  const alpha = Math.min(1, (t - ann.start) / 0.2, (ann.end - t) / 0.2)
  if (alpha <= 0) return
  ctx.save()
  ctx.globalAlpha = Math.max(0, alpha)
  const x = ann.x * W, y = ann.y * H, w = ann.w * W, h = ann.h * H
  if (ann.type === 'blur') {
    // 降级实现：半透明遮罩 + 斜纹示意遮挡（精确模糊需 backend boxblur 区域合成）
    ctx.fillStyle = 'rgba(120,130,145,0.72)'
    roundRect(ctx, x - w / 2, y - h / 2, w, h, 8)
    ctx.fill()
    ctx.strokeStyle = 'rgba(255,255,255,0.35)'
    ctx.lineWidth = 2
    ctx.stroke()
  } else if (ann.type === 'text') {
    const fs = ann.fontSize * (H / 1080)
    ctx.font = `700 ${fs}px "Microsoft YaHei", Arial, sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.lineWidth = fs * 0.16
    ctx.strokeStyle = 'rgba(0,0,0,0.75)'
    ctx.strokeText(String(ann.text || ''), x, y)
    ctx.fillStyle = ann.color || '#ffd54a'
    ctx.fillText(String(ann.text || ''), x, y)
  } else if (ann.type === 'arrow') {
    drawArrow(ctx, x, y, w, h, ann.direction, ann.color || '#ff5252')
  } else if (ann.type === 'image' && imageEl) {
    ctx.drawImage(imageEl, x - w / 2, y - h / 2, w, h)
  }
  ctx.restore()
}

function drawArrow(ctx, x, y, w, h, dir, color) {
  const cx = x, cy = y
  const len = Math.max(w, 90)
  let x1, y1, x2, y2
  switch (dir) {
    case 'left': x1 = cx + len / 2; y1 = cy; x2 = cx - len / 2; y2 = cy; break
    case 'up': x1 = cx; y1 = cy + len / 2; x2 = cx; y2 = cy - len / 2; break
    case 'down': x1 = cx; y1 = cy - len / 2; x2 = cx; y2 = cy + len / 2; break
    default: x1 = cx - len / 2; y1 = cy; x2 = cx + len / 2; y2 = cy; break
  }
  ctx.strokeStyle = color
  ctx.fillStyle = color
  ctx.lineWidth = 8
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.moveTo(x1, y1)
  ctx.lineTo(x2, y2)
  ctx.stroke()
  const ang = Math.atan2(y2 - y1, x2 - x1)
  const ah = 20
  ctx.beginPath()
  ctx.moveTo(x2, y2)
  ctx.lineTo(x2 - ah * Math.cos(ang - 0.5), y2 - ah * Math.sin(ang - 0.5))
  ctx.lineTo(x2 - ah * Math.cos(ang + 0.5), y2 - ah * Math.sin(ang + 0.5))
  ctx.closePath()
  ctx.fill()
}

/** 渲染某一时刻所有可见字幕+标注到 canvas（用于预览） */
export function renderPreview(ctx, W, H, t) {
  ctx.clearRect(0, 0, W, H)
  for (const cap of captions.value) {
    if (t >= cap.start && t <= cap.end) drawCaption(ctx, cap, W, H, t)
  }
  for (const ann of annotations.value) {
    if (t >= ann.start && t <= ann.end) drawAnnotation(ctx, ann, W, H, t, null)
  }
}

/**
 * 为导出准备叠加 PNG：为每个字幕/标注生成一张全画幅透明 PNG，
 * 调用后端保存并返回 [{path,start,end}]。
 * @param {number} W 输出宽 @param {number} H 输出高 @param {number} fps
 */
export async function prepareOverlays(W, H, fps) {
  if (!isTauri) return []
  const result = []
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')

  // 预加载标注图片
  const imgCache = {}
  for (const ann of annotations.value) {
    if (ann.type === 'image' && ann.imagePath && !imgCache[ann.imagePath]) {
      const img = new Image()
      img.src = assetUrl(ann.imagePath)
      try { await img.decode() } catch { /* ignore */ }
      imgCache[ann.imagePath] = img
    }
  }

  const items = [
    ...captions.value.map((c) => ({ kind: 'cap', data: c })),
    ...annotations.value.map((a) => ({ kind: 'ann', data: a })),
  ]
  for (let i = 0; i < items.length; i++) {
    const { kind, data } = items[i]
    ctx.clearRect(0, 0, W, H)
    if (kind === 'cap') drawCaption(ctx, data, W, H, (data.start + data.end) / 2)
    else drawAnnotation(ctx, data, W, H, (data.start + data.end) / 2, imgCache[data.imagePath])
    const dataUrl = canvas.toDataURL('image/png')
    const path = await invoke('save_overlay_png', { path: `${kind}_${i}_${data.id}`, dataUrl })
    if (path) result.push({ path, start: data.start, end: data.end })
  }
  return result
}

export function zoomItemsForExport() {
  return zooms.value
    .filter((z) => z.end > z.start)
    .map((z) => ({
      start: z.start, end: z.end,
      focus_x: z.focusX, focus_y: z.focusY, amount: z.amount,
    }))
}
