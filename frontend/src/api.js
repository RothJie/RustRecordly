// Tauri 桥接层：所有后端调用集中在这里；在浏览器 dev 模式下降级为 mock
let invokeFn = null;
let listenFn = null;
let emitFn = null;
let convertSrcFn = null;
try {
  const core = await import("@tauri-apps/api/core");
  invokeFn = core.invoke;
  convertSrcFn = core.convertFileSrc;
} catch {
  invokeFn = null;
}
try {
  const ev = await import("@tauri-apps/api/event");
  listenFn = ev.listen;
  emitFn = ev.emit;
} catch {
  listenFn = null;
  emitFn = null;
}

export const isTauri = !!invokeFn;

export async function invoke(cmd, args = {}) {
  if (!invokeFn) {
    console.warn(`[mock] invoke(${cmd})`, args);
    return null;
  }
  return invokeFn(cmd, args);
}

export async function listen(event, handler) {
  if (!listenFn) return () => {};
  return listenFn(event, handler);
}

export async function emit(event, payload) {
  if (!emitFn) return;
  return emitFn(event, payload);
}

/** 本地文件 → WebView 可访问的 URL */
export function assetUrl(path) {
  if (!path) return "";
  if (convertSrcFn) return convertSrcFn(path);
  return `file://${path.replace(/\\/g, "/")}`;
}
