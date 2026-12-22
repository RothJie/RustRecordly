#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

//! RustRecordly 后端：FFmpeg 录制 / 探测 / 缩略图 / 导出（复用 legacy 逻辑，通过 Tauri 命令暴露）
use serde::Serialize;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder,
};

#[cfg(windows)]
use std::os::windows::process::CommandExt;
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

// WDA_EXCLUDEFROMCAPTURE：让悬浮录制条不出现在 GDI/DXGI 屏幕捕获（ffmpeg gdigrab）中
#[cfg(windows)]
const WDA_EXCLUDEFROMCAPTURE: u32 = 0x11;
#[cfg(windows)]
unsafe extern "system" {
    fn SetWindowDisplayAffinity(hwnd: *mut std::ffi::c_void, affinity: u32) -> bool;
}

fn no_window(cmd: &mut Command) {
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
}

// ---------- 基础路径 ----------
fn base_dir() -> PathBuf {
    std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|d| d.to_path_buf()))
        .unwrap_or_else(|| PathBuf::from("."))
}

fn videos_dir() -> PathBuf {
    let d = base_dir().join("videos");
    let _ = std::fs::create_dir_all(&d);
    d
}

fn cache_dir() -> PathBuf {
    let d = base_dir().join("cache");
    let _ = std::fs::create_dir_all(&d);
    d
}

pub fn find_ffmpeg() -> PathBuf {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join("tools/ffmpeg.exe"));
            candidates.push(dir.join("ffmpeg.exe"));
        }
    }
    candidates.push(PathBuf::from("tools/ffmpeg.exe"));
    candidates.push(PathBuf::from(
        r"E:\develop\recordly-windows\node_modules\ffmpeg-static\ffmpeg.exe",
    ));
    for path in candidates {
        if path.exists() {
            return path;
        }
    }
    PathBuf::from("ffmpeg")
}

// ---------- 录制器 ----------
enum RecordMode {
    Primary { width: u32, height: u32 },
    Region { x: i32, y: i32, w: u32, h: u32 },
    Full,
}

struct RecordConfig {
    mode: RecordMode,
    fps: u32,
    mic_device: Option<String>,
}

struct Recorder {
    child: Child,
    path: PathBuf,
}

impl Recorder {
    fn start(ffmpeg: &Path, output: &Path, cfg: &RecordConfig) -> Result<Self, String> {
        if let Some(parent) = output.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let mut cmd = Command::new(ffmpeg);
        cmd.arg("-y").arg("-hide_banner").arg("-loglevel").arg("error");

        cmd.arg("-f")
            .arg("gdigrab")
            .arg("-framerate")
            .arg(cfg.fps.to_string())
            .arg("-draw_mouse")
            .arg("1");
        match &cfg.mode {
            RecordMode::Primary { width, height } => {
                cmd.arg("-offset_x")
                    .arg("0")
                    .arg("-offset_y")
                    .arg("0")
                    .arg("-video_size")
                    .arg(format!("{width}x{height}"));
            }
            RecordMode::Region { x, y, w, h } => {
                cmd.arg("-offset_x")
                    .arg(x.to_string())
                    .arg("-offset_y")
                    .arg(y.to_string())
                    .arg("-video_size")
                    .arg(format!("{w}x{h}"));
            }
            RecordMode::Full => {}
        }
        cmd.arg("-i").arg("desktop");

        let has_mic = cfg.mic_device.is_some();
        if let Some(dev) = &cfg.mic_device {
            cmd.arg("-f").arg("dshow").arg("-i").arg(format!("audio={dev}"));
        }

        cmd.arg("-c:v")
            .arg("libx264")
            .arg("-preset")
            .arg("veryfast")
            .arg("-crf")
            .arg("20")
            .arg("-pix_fmt")
            .arg("yuv420p");
        if has_mic {
            cmd.arg("-c:a").arg("aac").arg("-b:a").arg("128k");
        }
        cmd.arg("-shortest");
        cmd.arg(output)
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        no_window(&mut cmd);
        let child = cmd
            .spawn()
            .map_err(|e| format!("无法启动 FFmpeg 录制：{e}"))?;
        Ok(Self {
            child,
            path: output.to_path_buf(),
        })
    }

    fn stop(mut self) -> Result<PathBuf, String> {
        // 先发 q 让 ffmpeg 优雅退出（写完 MP4 的 moov 索引）
        if let Some(stdin) = self.child.stdin.as_mut() {
            let _ = writeln!(stdin, "q");
            let _ = stdin.flush();
        }
        // 最多等 10 秒；超时强制结束进程，避免界面卡死（此时文件可能不完整）
        for _ in 0..100 {
            match self.child.try_wait() {
                Ok(Some(status)) => {
                    if !status.success() {
                        return Err(format!("FFmpeg 录制进程退出码：{status}"));
                    }
                    return Ok(self.path);
                }
                Ok(None) => std::thread::sleep(std::time::Duration::from_millis(100)),
                Err(e) => return Err(format!("等待录制进程结束失败：{e}")),
            }
        }
        let pid = self.child.id();
        let _ = Command::new("taskkill")
            .args(["/F", "/PID", &pid.to_string()])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn();
        let _ = self.child.wait();
        Err("录制进程超时被强制结束，文件可能不完整".into())
    }
}

// ---------- 探测 ----------
// 生成缩略图：先尝试 seek 处取帧，失败（如短视频 0.5s 处无帧）时退回第 0 帧
fn gen_thumbnail(ffmpeg: &Path, src: &Path, out: &Path, seek: Option<&str>) -> bool {
    let mut cmd = Command::new(ffmpeg);
    cmd.arg("-y")
        .arg("-hide_banner")
        .arg("-loglevel")
        .arg("error");
    if let Some(s) = seek {
        cmd.arg("-ss").arg(s);
    }
    cmd.arg("-i")
        .arg(src)
        .arg("-frames:v")
        .arg("1")
        .arg("-vf")
        .arg("scale=360:-2")
        .arg(out)
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    no_window(&mut cmd);
    cmd.status().map(|s| s.success()).unwrap_or(false) && out.exists()
}

fn probe_has_audio(ffmpeg: &Path, path: &Path) -> bool {
    let mut cmd = Command::new(ffmpeg);
    cmd.arg("-hide_banner")
        .arg("-i")
        .arg(path)
        .stdout(Stdio::null())
        .stderr(Stdio::piped());
    no_window(&mut cmd);
    if let Ok(out) = cmd.output() {
        String::from_utf8_lossy(&out.stderr)
            .lines()
            .any(|l| l.contains("Audio:"))
    } else {
        false
    }
}

fn parse_duration(text: &str) -> f64 {
    for line in text.lines() {
        if let Some(rest) = line.split("Duration:").nth(1) {
            let stamp = rest.trim().split(',').next().unwrap_or("");
            let parts: Vec<&str> = stamp.split(':').collect();
            if parts.len() == 3 {
                let h: f64 = parts[0].parse().unwrap_or(0.0);
                let m: f64 = parts[1].parse().unwrap_or(0.0);
                let s: f64 = parts[2].parse().unwrap_or(0.0);
                return h * 3600.0 + m * 60.0 + s;
            }
        }
    }
    0.0
}

fn probe_resolution(ffmpeg: &Path, path: &Path) -> (u32, u32) {
    let mut cmd = Command::new(ffmpeg);
    cmd.arg("-hide_banner")
        .arg("-i")
        .arg(path)
        .stdout(Stdio::null())
        .stderr(Stdio::piped());
    no_window(&mut cmd);
    if let Ok(out) = cmd.output() {
        let text = String::from_utf8_lossy(&out.stderr);
        for line in text.lines() {
            if line.contains("Video:") {
                for tok in line.split_whitespace() {
                    if let Some((w, h)) = tok.split_once('x') {
                        if let (Ok(w), Ok(h)) = (w.parse::<u32>(), h.parse::<u32>()) {
                            if w >= 320 && h >= 240 && tok.chars().all(|c| c.is_ascii_digit() || c == 'x') {
                                return (w, h);
                            }
                        }
                    }
                }
            }
        }
    }
    (0, 0)
}

// ---------- Tauri 命令状态 ----------
struct AppState {
    recorder: Mutex<Option<Recorder>>,
    ffmpeg: PathBuf,
}

#[derive(Serialize, Clone)]
struct VideoMeta {
    duration: f64,
    width: u32,
    height: u32,
    has_audio: bool,
}

#[derive(Serialize, Clone)]
struct RecordingMeta {
    path: String,
    name: String,
    duration: f64,
    thumb: String,
    modified: String,
    created: String,
    has_audio: bool,
}

#[tauri::command]
fn primary_resolution(state: State<AppState>) -> Vec<u32> {
    let ffmpeg = state.ffmpeg.clone();
    let mut cmd = Command::new(&ffmpeg);
    cmd.arg("-hide_banner")
        .arg("-f")
        .arg("gdigrab")
        .arg("-framerate")
        .arg("1")
        .arg("-i")
        .arg("desktop")
        .arg("-frames:v")
        .arg("1")
        .arg("-f")
        .arg("null")
        .arg("-");
    no_window(&mut cmd);
    cmd.stdout(Stdio::null()).stderr(Stdio::piped());
    if let Ok(out) = cmd.output() {
        let text = String::from_utf8_lossy(&out.stderr);
        for line in text.lines() {
            if line.contains("Video:") {
                for tok in line.split_whitespace() {
                    if let Some((w, h)) = tok.split_once('x') {
                        if let (Ok(w), Ok(h)) = (w.parse::<u32>(), h.parse::<u32>()) {
                            if w >= 640 && h >= 360 {
                                return vec![w, h];
                            }
                        }
                    }
                }
            }
        }
    }
    vec![1920, 1080]
}

#[tauri::command]
fn probe_video(path: String, state: State<AppState>) -> Option<VideoMeta> {
    let p = PathBuf::from(&path);
    if !p.exists() {
        return None;
    }
    let ffmpeg = state.ffmpeg.clone();
    // 首次探测偶发失败（文件刚写入/被占用等）时重试一次
    let mut duration = 0.0f64;
    let mut has_audio = false;
    for attempt in 0..2 {
        let mut cmd = Command::new(&ffmpeg);
        cmd.arg("-hide_banner")
            .arg("-i")
            .arg(&p)
            .stdout(Stdio::null())
            .stderr(Stdio::piped());
        no_window(&mut cmd);
        let out = cmd.output().ok()?;
        let text = String::from_utf8_lossy(&out.stderr);
        duration = parse_duration(&text);
        has_audio = text.lines().any(|l| l.contains("Audio:"));
        if duration > 0.0 || attempt == 1 {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(300));
    }
    let (w, h) = probe_resolution(&ffmpeg, &p);
    Some(VideoMeta {
        duration,
        width: w,
        height: h,
        has_audio,
    })
}

#[tauri::command]
fn make_thumbnail(path: String, id: String, state: State<AppState>) -> Option<String> {
    let out = cache_dir().join(format!("{id}.png"));
    let src = PathBuf::from(&path);
    if gen_thumbnail(&state.ffmpeg, &src, &out, Some("0.2"))
        || gen_thumbnail(&state.ffmpeg, &src, &out, None)
    {
        Some(out.to_string_lossy().into_owned())
    } else {
        None
    }
}

#[tauri::command]
fn list_recordings(state: State<AppState>) -> Vec<RecordingMeta> {
    let dir = videos_dir();
    let mut list = Vec::new();
    if let Ok(entries) = std::fs::read_dir(&dir) {
        for entry in entries.flatten() {
            let p = entry.path();
            let ext = p.extension().and_then(|e| e.to_str()).unwrap_or("");
            if !matches!(ext.to_ascii_lowercase().as_str(), "mp4" | "mkv" | "webm") {
                continue;
            }
            let meta = entry.metadata().ok();
            let modified = meta
                .as_ref()
                .and_then(|m| m.modified().ok())
                .map(|t| chrono::DateTime::<chrono::Local>::from(t).to_rfc3339())
                .unwrap_or_default();
            // 缩略图缓存（按文件名）；seek 取帧失败时退回第 0 帧（短视频兜底）
            let stem = p.file_stem().and_then(|s| s.to_str()).unwrap_or("v").to_owned();
            let thumb_path = cache_dir().join(format!("rec_{stem}.png"));
            if !thumb_path.exists() {
                if !gen_thumbnail(&state.ffmpeg, &p, &thumb_path, Some("0.5")) {
                    let _ = std::fs::remove_file(&thumb_path);
                    gen_thumbnail(&state.ffmpeg, &p, &thumb_path, None);
                }
            }
            // 一次 ffmpeg 调用同时解析时长与是否有音轨；失败时短暂重试一次
            let (duration, has_audio) = {
                let mut result = (0.0, false);
                for attempt in 0..2 {
                    let mut cmd = Command::new(&state.ffmpeg);
                    cmd.arg("-hide_banner")
                        .arg("-i")
                        .arg(&p)
                        .stdout(Stdio::null())
                        .stderr(Stdio::piped());
                    no_window(&mut cmd);
                    result = cmd
                        .output()
                        .map(|o| {
                            let err = String::from_utf8_lossy(&o.stderr);
                            (parse_duration(&err), err.contains("Audio:"))
                        })
                        .unwrap_or((0.0, false));
                    if result.0 > 0.0 || attempt == 1 {
                        break;
                    }
                    std::thread::sleep(std::time::Duration::from_millis(300));
                }
                result
            };
            let created = meta
                .as_ref()
                .and_then(|m| m.created().ok())
                .map(|t| chrono::DateTime::<chrono::Local>::from(t).to_rfc3339())
                .unwrap_or_default();
            list.push(RecordingMeta {
                path: p.to_string_lossy().into_owned(),
                name: p
                    .file_name()
                    .map(|s| s.to_string_lossy().into_owned())
                    .unwrap_or_default(),
                duration,
                thumb: thumb_path.to_string_lossy().into_owned(),
                modified,
                created,
                has_audio,
            });
        }
    }
    list
}

#[tauri::command]
fn pick_video() -> Option<String> {
    rfd::FileDialog::new()
        .add_filter("视频文件", &["mp4", "mkv", "webm", "avi", "mov"])
        .pick_file()
        .map(|p| p.to_string_lossy().into_owned())
}

#[tauri::command]
fn pick_save_mp4() -> Option<String> {
    rfd::FileDialog::new()
        .set_file_name("export.mp4")
        .add_filter("MP4 视频", &["mp4"])
        .save_file()
        .map(|p| p.to_string_lossy().into_owned())
}

/// 保存前端 Canvas 渲染的透明 PNG（字幕/标注/箭头），供导出时 overlay 合成
#[tauri::command]
fn save_overlay_png(path: String, data_url: String) -> Result<String, String> {
    use base64::Engine;
    let b64 = data_url
        .strip_prefix("data:image/png;base64,")
        .ok_or_else(|| "不是合法的 PNG data URL".to_owned())?;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(b64)
        .map_err(|e| format!("PNG 解码失败：{e}"))?;
    let safe_name: String = path
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '_' || c == '-' { c } else { '_' })
        .collect();
    let out = cache_dir().join(format!("overlay_{safe_name}.png"));
    std::fs::write(&out, &bytes).map_err(|e| format!("保存叠加图失败：{e}"))?;
    Ok(out.to_string_lossy().into_owned())
}

/// 保存标注图片（data URL）到缓存目录，返回可供 Canvas/导出使用的路径
#[tauri::command]
fn save_annotation_image(name: String, data_url: String) -> Result<String, String> {
    use base64::Engine;
    let comma = data_url.find(',').ok_or_else(|| "非法图片 data URL".to_owned())?;
    let mime = &data_url[..comma];
    let ext = if mime.contains("jpeg") { "jpg" }
        else if mime.contains("gif") { "gif" }
        else if mime.contains("webp") { "webp" }
        else { "png" };
    let b64 = &data_url[comma + 1..];
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(b64)
        .map_err(|e| format!("图片解码失败：{e}"))?;
    let safe_name: String = name
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '_' || c == '-' || c == '.' { c } else { '_' })
        .collect();
    let out = cache_dir().join(format!("ann_{safe_name}.{ext}"));
    std::fs::write(&out, &bytes).map_err(|e| format!("保存标注图片失败：{e}"))?;
    Ok(out.to_string_lossy().into_owned())
}

#[tauri::command]
fn reveal_path(path: String) {
    let p = PathBuf::from(&path);
    // 文件 → 打开所在文件夹并选中该文件；目录/URL → 直接打开
    if p.is_file() {
        let _ = Command::new("explorer.exe")
            .raw_arg(format!("/select,\"{}\"", p.display()))
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn();
    } else {
        let _ = Command::new("explorer.exe")
            .arg(&path)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn();
    }
}

#[tauri::command]
fn delete_recording(path: String) -> bool {
    let p = std::path::PathBuf::from(&path);
    // 安全检查：只允许删除 recordings 目录内的视频文件
    if !p.starts_with(videos_dir()) {
        return false;
    }
    let ext = p
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if !matches!(ext.as_str(), "mp4" | "mkv" | "webm") {
        return false;
    }
    std::fs::remove_file(&p).is_ok()
}

#[tauri::command]
fn rename_recording(path: String, new_name: String) -> Option<String> {
    let p = std::path::PathBuf::from(&path);
    if !p.starts_with(videos_dir()) || !p.is_file() {
        return None;
    }
    // 清理非法文件名字符
    let safe: String = new_name
        .chars()
        .filter(|c| !matches!(c, '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|'))
        .collect();
    let safe = safe.trim().to_string();
    if safe.is_empty() {
        return None;
    }
    let ext = p
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| format!(".{e}"))
        .unwrap_or_default();
    let target = videos_dir().join(format!("{safe}{ext}"));
    if target.exists() && target != p {
        return None;
    }
    std::fs::rename(&p, &target).ok()?;
    // 同步更新缩略图缓存名
    let old_stem = p.file_stem().and_then(|s| s.to_str()).unwrap_or("").to_owned();
    let new_stem = target.file_stem().and_then(|s| s.to_str()).unwrap_or("").to_owned();
    let old_thumb = cache_dir().join(format!("rec_{old_stem}.png"));
    if old_thumb.exists() {
        let _ = std::fs::rename(&old_thumb, cache_dir().join(format!("rec_{new_stem}.png")));
    }
    Some(target.to_string_lossy().into_owned())
}

#[tauri::command]
fn get_storage_folders() -> Vec<String> {
    vec![
        videos_dir().to_string_lossy().into_owned(),
        videos_dir()
            .join("Projects")
            .to_string_lossy()
            .into_owned(),
    ]
}

#[tauri::command]
fn open_storage_folder(kind: String) -> bool {
    let dir = if kind == "projects" {
        videos_dir().join("Projects")
    } else {
        videos_dir()
    };
    if !dir.exists() {
        let _ = std::fs::create_dir_all(&dir);
    }
    Command::new("explorer.exe")
        .arg(dir.to_string_lossy().into_owned())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .is_ok()
}

#[tauri::command]
fn choose_storage_folder(kind: String) -> Option<String> {
    // 录制/项目目录当前固定为应用数据目录，仅展示选择器供确认
    let _ = kind;
    rfd::FileDialog::new()
        .set_directory(videos_dir())
        .pick_folder()
        .map(|p| p.to_string_lossy().into_owned())
}

#[tauri::command]
fn start_recording(
    fps: u32,
    region_enabled: bool,
    region: Option<Vec<i32>>,
    mic: bool,
    state: State<AppState>,
) -> bool {
    let mode = if region_enabled {
        let r = region.unwrap_or_else(|| vec![0, 0, 1280, 720]);
        RecordMode::Region {
            x: r[0],
            y: r[1],
            w: r[2].max(2) as u32,
            h: r[3].max(2) as u32,
        }
    } else {
        let (w, h) = primary_resolution_impl(&state.ffmpeg);
        RecordMode::Primary { width: w, height: h }
    };
    let mic_device = if mic { list_mic_devices(&state.ffmpeg).into_iter().next() } else { None };
    let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S");
    let out = videos_dir().join(format!("recording-{stamp}.mp4"));
    let cfg = RecordConfig {
        mode,
        fps: fps.clamp(1, 120),
        mic_device,
    };
    match Recorder::start(&state.ffmpeg, &out, &cfg) {
        Ok(rec) => {
            let mut guard = state.recorder.lock().unwrap();
            // 若已有录制在进行，先优雅停止旧进程，避免泄漏孤儿 ffmpeg 和损坏文件
            if let Some(old) = guard.take() {
                let _ = old.stop();
            }
            *guard = Some(rec);
            true
        }
        Err(_) => false,
    }
}

fn primary_resolution_impl(ffmpeg: &Path) -> (u32, u32) {
    let mut cmd = Command::new(ffmpeg);
    cmd.arg("-hide_banner")
        .arg("-f")
        .arg("gdigrab")
        .arg("-framerate")
        .arg("1")
        .arg("-i")
        .arg("desktop")
        .arg("-frames:v")
        .arg("1")
        .arg("-f")
        .arg("null")
        .arg("-");
    no_window(&mut cmd);
    cmd.stdout(Stdio::null()).stderr(Stdio::piped());
    if let Ok(out) = cmd.output() {
        let text = String::from_utf8_lossy(&out.stderr);
        for line in text.lines() {
            if line.contains("Video:") {
                for tok in line.split_whitespace() {
                    if let Some((w, h)) = tok.split_once('x') {
                        if let (Ok(w), Ok(h)) = (w.parse::<u32>(), h.parse::<u32>()) {
                            if w >= 640 && h >= 360 {
                                return (w, h);
                            }
                        }
                    }
                }
            }
        }
    }
    (1920, 1080)
}

fn list_mic_devices(ffmpeg: &Path) -> Vec<String> {
    let mut cmd = Command::new(ffmpeg);
    cmd.arg("-hide_banner")
        .arg("-list_devices")
        .arg("true")
        .arg("-f")
        .arg("dshow")
        .arg("-i")
        .arg("dummy");
    no_window(&mut cmd);
    cmd.stdout(Stdio::null()).stderr(Stdio::piped());
    let mut devices = Vec::new();
    if let Ok(out) = cmd.output() {
        let text = String::from_utf8_lossy(&out.stderr);
        for line in text.lines() {
            if !line.contains("(audio)") {
                continue;
            }
            if let Some(idx) = line.find('"') {
                let rest = &line[idx + 1..];
                if let Some(end) = rest.find('"') {
                    devices.push(rest[..end].to_owned());
                }
            }
        }
    }
    devices
}

#[tauri::command(async)]
fn stop_recording(state: State<AppState>) -> Option<String> {
    let rec = state.recorder.lock().unwrap().take()?;
    rec.stop().ok().map(|p| p.to_string_lossy().into_owned())
}

// ---------- 导出 ----------
#[derive(Serialize, Clone, serde::Deserialize)]
struct Clip {
    id: String,
    path: String,
    name: String,
    duration: f64,
    trim_start: f64,
    trim_end: f64,
    speed: f64,
    muted: bool,
    #[serde(default = "default_volume")]
    volume: f64,
}

fn default_volume() -> f64 { 1.0 }

/// 字幕/标注叠加项：前端把内容渲染成透明 PNG，后端按输出时间区间 overlay
#[derive(Serialize, Clone, serde::Deserialize)]
struct OverlayItem {
    path: String,
    start: f64,
    end: f64,
    #[serde(default)]
    blur_region: Option<Vec<f64>>, // [x, y, w, h] 相对 0-1；有值则对该区域做局部模糊
}

/// 缩放片段：在时间区间内对画面做 zoompan
#[derive(Serialize, Clone, serde::Deserialize)]
struct ZoomItem {
    start: f64,
    end: f64,
    #[serde(default = "default_half")]
    focus_x: f64,
    #[serde(default = "default_half")]
    focus_y: f64,
    #[serde(default = "default_zoom_amount")]
    amount: f64,
}
fn default_half() -> f64 { 0.5 }
fn default_zoom_amount() -> f64 { 1.5 }

impl Clip {
    fn selected_duration(&self) -> f64 {
        (self.trim_end - self.trim_start).max(0.0)
    }
    fn output_duration(&self) -> f64 {
        self.selected_duration() / self.speed.max(0.01)
    }
}

#[derive(Serialize, Clone, serde::Deserialize)]
struct ExportSettings {
    width: u32,
    height: u32,
    fps: u32,
    format: String,
    background: String,
    padding: u32,
    blur: u32,
    shadow: bool,
    shadow_depth: u32,
    corner_radius: u32,
    output_path: String,
    #[serde(default)]
    overlays: Vec<OverlayItem>,
    #[serde(default)]
    zooms: Vec<ZoomItem>,
    #[serde(default)]
    background_image: Option<String>,
}

fn even(v: i64) -> i64 {
    (v / 2) * 2
}

fn safe_color(input: &str) -> String {
    let s = input.trim();
    if s.len() == 7 && s.starts_with('#') && s[1..].chars().all(|c| c.is_ascii_hexdigit()) {
        format!("0x{}", &s[1..])
    } else {
        "0xdbe7ff".to_owned()
    }
}

#[tauri::command]
async fn export_video(
    app: AppHandle,
    clips: Vec<Clip>,
    settings: ExportSettings,
    state: State<'_, AppState>,
) -> Result<serde_json::Value, String> {
    let ffmpeg = state.ffmpeg.clone();
    let handle = app.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        run_export(&ffmpeg, &clips, &settings, &handle)
    })
    .await
    .map_err(|e| format!("导出线程失败：{e}"))?;
    match result {
        Ok(path) => Ok(serde_json::json!({ "ok": true, "path": path })),
        Err(e) => Ok(serde_json::json!({ "ok": false, "error": e })),
    }
}

fn run_export(
    ffmpeg: &Path,
    clips: &[Clip],
    settings: &ExportSettings,
    app: &AppHandle,
) -> Result<String, String> {
    let total: f64 = clips.iter().map(|c| c.output_duration()).sum();
    if total <= 0.01 {
        return Err("时间线为空或片段长度无效".to_owned());
    }
    let output = PathBuf::from(&settings.output_path);
    let is_rel = !output.is_absolute();
    let output = if is_rel {
        base_dir().join(&settings.output_path)
    } else {
        output
    };
    if output.as_os_str().is_empty() {
        return Err("输出路径为空".to_owned());
    }
    if let Some(parent) = output.parent() {
        let _ = std::fs::create_dir_all(parent);
    }

    let w = settings.width.max(320) as i64;
    let h = settings.height.max(240) as i64;
    let pad = if settings.padding > 0 {
        settings.padding.min((w.min(h) / 2 - 8).max(0) as u32) as i64
    } else {
        0
    };
    let iw = even(w - 2 * pad).max(64);
    let ih = even(h - 2 * pad).max(64);
    let fps = settings.fps.clamp(1, 120);
    let bg = safe_color(&settings.background);
    let is_gif = settings.format.eq_ignore_ascii_case("gif");

    let has_audio: Vec<bool> = clips
        .iter()
        .map(|c| probe_has_audio(ffmpeg, Path::new(&c.path)))
        .collect();

    let mut cmd = Command::new(ffmpeg);
    cmd.arg("-y")
        .arg("-hide_banner")
        .arg("-nostdin")
        .arg("-loglevel")
        .arg("warning");

    for clip in clips {
        let dur = clip.selected_duration();
        cmd.arg("-ss")
            .arg(clip.trim_start.to_string())
            .arg("-t")
            .arg(dur.to_string())
            .arg("-i")
            .arg(&clip.path);
    }

    // 叠加图（字幕/标注 PNG）作为附加输入，索引紧随片段之后
    let overlay_base = clips.len();
    let mut valid_overlays: Vec<(usize, &OverlayItem)> = Vec::new();
    for (j, ov) in settings.overlays.iter().enumerate() {
        if Path::new(&ov.path).exists() {
            cmd.arg("-i").arg(&ov.path);
            valid_overlays.push((overlay_base + j, ov));
        }
    }

    // 背景图片作为叠加输入（铺满底板）
    let bg_image_idx = if let Some(img) = settings.background_image.as_ref() {
        if Path::new(img).exists() {
            let idx = overlay_base + settings.overlays.len();
            cmd.arg("-loop").arg("1").arg("-i").arg(img);
            Some(idx)
        } else { None }
    } else { None };

    let mut filters: Vec<String> = Vec::new();
    for (i, clip) in clips.iter().enumerate() {
        let speed = clip.speed.clamp(0.1, 16.0);
        filters.push(format!(
            "[{i}:v]fps={fps},format=rgba,scale={iw}:{ih}:force_original_aspect_ratio=decrease:flags=lanczos,pad={iw}:{ih}:(ow-iw)/2:(oh-ih)/2:0x00000000,setsar=1,setpts=(PTS-STARTPTS)/{speed}[v{i}]"
        ));
    }

    // 音频链：GIF 无需音频；有音频保留 + atempo 变速；无音频补静音
    let mut audio_labels: Vec<String> = Vec::new();
    if !is_gif {
        for (i, clip) in clips.iter().enumerate() {
            let speed = clip.speed.clamp(0.1, 16.0) as f64;
            if !has_audio[i] || clip.muted {
                let dur = clip.output_duration();
                filters.push(format!("anullsrc=r=48000:cl=stereo:d={dur:.3}[a{i}]"));
                audio_labels.push(format!("[a{i}]"));
            } else {
                // 变速链
                let mut chain = String::new();
                let mut remaining = speed;
                while remaining > 2.0 {
                    chain.push_str("atempo=2.0,");
                    remaining /= 2.0;
                }
                while remaining < 0.5 {
                    chain.push_str("atempo=0.5,");
                    remaining /= 0.5;
                }
                if (remaining - 1.0).abs() > 0.001 {
                    chain.push_str(&format!("atempo={remaining:.6},"));
                }
                let vol = clip.volume.clamp(0.0, 4.0);
                if (vol - 1.0).abs() > 0.001 {
                    chain.push_str(&format!("volume={vol:.4},"));
                }
                let chain = chain.trim_end_matches(',');
                let chain = if chain.is_empty() { String::new() } else { format!("{chain},") };
                filters.push(format!(
                    "[{i}:a]aformat=sample_rates=48000:channel_layouts=stereo,{chain}asetpts=PTS-STARTPTS[a{i}]"
                ));
                audio_labels.push(format!("[a{i}]"));
            }
        }
    }

    let video_label = if clips.len() == 1 {
        "[v0]".to_owned()
    } else {
        let labels: String = (0..clips.len()).map(|i| format!("[v{i}]")).collect();
        filters.push(format!("{labels}concat=n={}:v=1:a=0[vcat]", clips.len()));
        "[vcat]".to_owned()
    };

    let audio_label = if is_gif {
        String::new()
    } else if clips.len() == 1 {
        audio_labels[0].clone()
    } else {
        let labels: String = audio_labels.join("");
        filters.push(format!("{labels}concat=n={}:v=0:a=1[acat]", clips.len()));
        "[acat]".to_owned()
    };

    // 圆角蒙版
    let fg_label = if settings.corner_radius > 0 {
        let r = settings
            .corner_radius
            .min((iw / 2) as u32)
            .min((ih / 2) as u32)
            .max(1) as i64;
        let alpha = format!(
            "255*if(lt(X,{r})*lt(Y,{r}),lte(hypot(X-{r},Y-{r}),{r}),if(gt(X,{iw}-{r})*lt(Y,{r}),lte(hypot(X-({iw}-{r}),Y-{r}),{r}),if(lt(X,{r})*gt(Y,{ih}-{r}),lte(hypot(X-{r},Y-({ih}-{r})),{r}),if(gt(X,{iw}-{r})*gt(Y,{ih}-{r}),lte(hypot(X-({iw}-{r}),Y-({ih}-{r})),{r}),255))))"
        );
        let expr = format!("r=255:g=255:b=255:a='{alpha}'");
        filters.push(format!(
            "color=c=white:s={iw}x{ih}:r={fps}:d={total:.3},format=rgba,geq={expr}[mask]"
        ));
        let label = "[rounded]".to_owned();
        filters.push(format!("{video_label}[mask]alphamerge{label}"));
        label
    } else {
        video_label.clone()
    };

    // 缩放片段：zoompan 的 z 表达式不支持 `t`，改用输出帧号 `on`（on ≈ 时间×fps）
    // 在区间帧内从 1 平滑放大到 amount，区间外保持 1
    let mut zoom_label = fg_label.clone();
    let mut zoom_counter = 0;
    for z in settings.zooms.iter() {
        if z.end <= z.start { continue; }
        let amount = z.amount.clamp(1.01, 4.0);
        let start_frame = (z.start * fps as f64).round() as i64;
        let end_frame = (z.end * fps as f64).round() as i64;
        let ramp = 0.08_f64; // 每帧增量
        let fx = z.focus_x.clamp(0.0, 1.0);
        let fy = z.focus_y.clamp(0.0, 1.0);
        let out_lbl = format!("[zoom{zoom_counter}]");
        // 区间内：1 + (amount-1)*clamp((on-start)*ramp,0,1)；用 gte/lt 门控
        let gain = amount - 1.0;
        let zp = format!(
            "{zoom_label}zoompan=z='1+{gain:.4}*min(max((on-{start_frame})*{ramp}\\,0)\\,1)*gte(on\\,{start_frame})*lt(on\\,{end_frame})':x='(iw-iw/zoom)*{fx}':y='(ih-ih/zoom)*{fy}':d=1:s={iw}x{ih}:fps={fps}{out_lbl}"
        );
        filters.push(zp);
        zoom_label = out_lbl.clone();
        zoom_counter += 1;
    }

    // 背景 + 阴影 + 叠加
    let bg_filter = if let Some(idx) = bg_image_idx {
        // 图片背景：缩放铺满画布
        format!(
            "[{idx}:v]fps={fps},scale={w}:{h}:force_original_aspect_ratio=increase:flags=lanczos,crop={w}:{h},setsar=1,trim=duration={total:.3},setpts=PTS-STARTPTS[bg]"
        )
    } else if settings.blur > 0 {
        let radius = settings.blur.clamp(1, 40);
        format!(
            "color=c={bg}:s={w}x{h}:r={fps}:d={total:.3},boxblur=luma_radius={radius}:chroma_radius={radius}[bg]"
        )
    } else {
        format!("color=c={bg}:s={w}x{h}:r={fps}:d={total:.3}[bg]")
    };
    filters.push(bg_filter);
    if settings.shadow {
        filters.push(format!("{zoom_label}split=2[fgmain][fgshadow]"));
        filters.push(
            "[fgshadow]format=rgba,colorchannelmixer=aa=0.45,gblur=sigma=14[shblur]".to_owned(),
        );
        filters.push(format!(
            "[bg][shblur]overlay=(W-w)/2+10:(H-h)/2+14:shortest=1[bgshadow]"
        ));
        filters.push(format!(
            "[bgshadow][fgmain]overlay=(W-w)/2:(H-h)/2:shortest=1[outv]"
        ));
    } else {
        filters.push(format!(
            "[bg]{zoom_label}overlay=(W-w)/2:(H-h)/2:shortest=1[outv]"
        ));
    }

    // 字幕/标注叠加：透明 PNG 按时间区间 overlay 到成品画面
    let mut composed = "[outv]".to_owned();
    for (k, (idx, ov)) in valid_overlays.iter().enumerate() {
        let out_lbl = format!("[ov{k}]");
        filters.push(format!(
            "{composed}[{idx}:v]overlay=0:0:enable='between(t\\,{:.3}\\,{:.3})'{out_lbl}",
            ov.start, ov.end
        ));
        composed = out_lbl.clone();
    }
    if !valid_overlays.is_empty() {
        filters.push(format!("{composed}format=yuv420p[outfinal]"));
        composed = "[outfinal]".to_owned();
    }

    let final_video_label = if is_gif {
        filters.push(format!("{composed}split=2[ga][gb]"));
        filters.push("[ga]palettegen=max_colors=256[pal]".to_owned());
        filters.push("[gb][pal]paletteuse=dither=bayer[gifout]".to_owned());
        "[gifout]".to_owned()
    } else {
        composed.clone()
    };

    cmd.arg("-filter_complex")
        .arg(filters.join(";"))
        .arg("-map")
        .arg(final_video_label);
    if is_gif {
        cmd.arg("-loop").arg("0");
    } else {
        cmd.arg("-map")
            .arg(&audio_label)
            .arg("-c:v")
            .arg("libx264")
            .arg("-preset")
            .arg("veryfast")
            .arg("-crf")
            .arg("20")
            .arg("-pix_fmt")
            .arg("yuv420p")
            .arg("-c:a")
            .arg("aac")
            .arg("-b:a")
            .arg("128k")
            .arg("-movflags")
            .arg("+faststart");
    }
    cmd.arg("-progress")
        .arg("pipe:1")
        .arg("-shortest")
        .arg(&output)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    no_window(&mut cmd);

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("无法启动 FFmpeg 导出：{e}"))?;
    let stdout = child.stdout.take().ok_or("无法读取导出进度")?;
    let stderr = child.stderr.take().ok_or("无法读取导出日志")?;
    let log_thread = std::thread::spawn(move || {
        let mut s = String::new();
        let mut r = stderr;
        let _ = r.read_to_string(&mut s);
        s
    });

    let reader = BufReader::new(stdout);
    for line in reader.lines().map_while(Result::ok) {
        let value = line
            .strip_prefix("out_time_us=")
            .or_else(|| line.strip_prefix("out_time_ms="))
            .or_else(|| line.strip_prefix("out_time="));
        if let Some(v) = value {
            let secs = if v.contains(':') {
                let p: Vec<&str> = v.split(':').collect();
                p[0].parse::<f64>().unwrap_or(0.0) * 3600.0
                    + p[1].parse::<f64>().unwrap_or(0.0) * 60.0
                    + p[2].parse::<f64>().unwrap_or(0.0)
            } else {
                v.parse::<f64>().unwrap_or(0.0) / 1_000_000.0
            };
            let p = (secs / total).clamp(0.0, 1.0) as f32;
            let _ = app.emit("export-progress", p);
        }
    }
    let status = child
        .wait()
        .map_err(|e| format!("等待导出进程失败：{e}"))?;
    let log = log_thread.join().unwrap_or_default();
    if status.success() {
        Ok(output.to_string_lossy().into_owned())
    } else {
        let tail: String = log
            .chars()
            .rev()
            .take(1600)
            .collect::<Vec<_>>()
            .into_iter()
            .rev()
            .collect();
        Err(format!("FFmpeg 导出失败：\n{tail}"))
    }
}

// ---------- 系统托盘辅助 ----------
fn tray_hide_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.hide();
        // 同步前端的托盘占位 UI（悬浮控制条）
        let _ = app.emit("tray://hide-window", ());
    }
}

fn tray_show_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.set_focus();
        let _ = app.emit("tray://show-window", ());
    }
}

fn toggle_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        if window.is_visible().unwrap_or(true) {
            tray_hide_window(app);
        } else {
            tray_show_window(app);
        }
    }
}

/// 显示独立悬浮录制条：置顶、无边框、跳过任务栏，并排除屏幕捕获（录屏里看不到它）
#[tauri::command]
fn show_recorder_bar(app: AppHandle) -> Result<(), String> {
    // 进入录制：主窗口真正隐藏，显示已预创建的悬浮条
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.hide();
    }
    match app.get_webview_window("recorder-bar") {
        Some(bar) => {
            let _ = bar.show();
            Ok(())
        }
        None => Err("recorder-bar window not initialized".into()),
    }
}

/// 隐藏悬浮录制条（不销毁，下次显示复用）
#[tauri::command]
fn hide_recorder_bar(app: AppHandle) {
    if let Some(w) = app.get_webview_window("recorder-bar") {
        let _ = w.hide();
    }
    // 结束录制：恢复主窗口
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.show();
        let _ = main.set_focus();
    }
}

/// 用户确认「直接退出」：先优雅停止 ffmpeg（写完 MP4 索引），再退出进程
#[tauri::command]
fn exit_app(app: AppHandle, state: State<AppState>) {
    if let Some(rec) = state.recorder.lock().unwrap().take() {
        eprintln!("[exit] recording active, stopping gracefully");
        let _ = rec.stop();
    }
    app.exit(0);
}

fn main() {
    tauri::Builder::default()
        .manage(AppState {
            recorder: Mutex::new(None),
            ffmpeg: find_ffmpeg(),
        })
        .setup(|app| {
            // 初始窗口大小 = 所在屏幕的 80%（宽高均按显示器物理分辨率计算）
            if let Some(window) = app.get_webview_window("main") {
                let mon = window
                    .current_monitor()
                    .ok()
                    .flatten()
                    .or_else(|| window.primary_monitor().ok().flatten());
                match mon {
                    Some(monitor) => {
                        let size = monitor.size();
                        let scale = monitor.scale_factor();
                        eprintln!(
                            "[setup] monitor {}x{} scale={}",
                            size.width, size.height, scale
                        );
                        let w = (size.width as f64 * 0.8).round() as u32;
                        let h = (size.height as f64 * 0.8).round() as u32;
                        if w > 1024 {
                            let _ = window.set_size(tauri::PhysicalSize::new(w, h));
                            let _ = window.center();
                        }
                    }
                    None => eprintln!("[setup] no monitor found"),
                }
                // 关闭按钮 / Alt+F4：不直接退出，先交给前端弹窗让用户选择
                // 「最小化到托盘」还是「直接退出」，只有确认退出时才停止录制
                let win = window.clone();
                window.on_window_event(move |event| {
                    if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                        api.prevent_close();
                        let _ = win.emit("app://close-requested", ());
                    }
                });
            }

            // ---------- 系统托盘：显示/隐藏、录制开关、退出 ----------
            let item_toggle = MenuItem::with_id(app, "tray_toggle", "显示 / 隐藏主窗口", true, None::<&str>)?;
            let item_hide = MenuItem::with_id(app, "tray_hide", "最小化到托盘", true, None::<&str>)?;
            let item_record = MenuItem::with_id(app, "tray_record", "开始 / 停止录制", true, None::<&str>)?;
            let item_quit = MenuItem::with_id(app, "tray_quit", "退出 Recordly", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&item_toggle, &item_hide, &item_record, &item_quit])?;
            let icon = app
                .default_window_icon()
                .cloned()
                .expect("bundle icon is required for tray");

            // ---------- 悬浮录制条窗口：在 setup 主线程预创建，默认隐藏 ----------
            // （WebviewWindowBuilder::build 必须在主线程执行，放在 command 线程会死锁）
            match WebviewWindowBuilder::new(
                app,
                "recorder-bar",
                WebviewUrl::App("#/recorder-bar".into()),
            )
            .title("Recordly Recorder")
            .decorations(false)
            .transparent(true)
            .always_on_top(true)
            .skip_taskbar(true)
            .resizable(false)
            .visible(false)
            .inner_size(470.0, 54.0)
            .build()
            {
                Ok(bar) => {
                    if let Ok(Some(monitor)) = app.primary_monitor() {
                        let scale = monitor.scale_factor();
                        let area = monitor.work_area();
                        let ax = area.position.x as f64 / scale;
                        let ay = area.position.y as f64 / scale;
                        let aw = area.size.width as f64 / scale;
                        let ah = area.size.height as f64 / scale;
                        let _ = bar.set_position(tauri::LogicalPosition::new(
                            ax + (aw - 470.0) / 2.0,
                            ay + ah - 54.0 - 36.0,
                        ));
                    }
                    #[cfg(windows)]
                    match bar.hwnd() {
                        Ok(hwnd) => {
                            let ok = unsafe {
                                SetWindowDisplayAffinity(
                                    hwnd.0 as *mut std::ffi::c_void,
                                    WDA_EXCLUDEFROMCAPTURE,
                                )
                            };
                            eprintln!("[recorder-bar] SetWindowDisplayAffinity at setup: {}", ok);
                        }
                        Err(e) => eprintln!("[recorder-bar] hwnd error: {}", e),
                    }
                }
                Err(e) => eprintln!("[recorder-bar] build failed: {}", e),
            }

            let _tray = TrayIconBuilder::with_id("main")
                .icon(icon)
                .menu(&menu)
                .tooltip("Recordly · Rust Edition")
                // 左键点击直接切换窗口；右键呼出菜单（Windows 惯例）
                .show_menu_on_left_click(false)
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        toggle_main_window(tray.app_handle());
                    }
                })
                .on_menu_event(|tray, event| {
                    let app = tray.app_handle();
                    match event.id().as_ref() {
                        "tray_toggle" => toggle_main_window(app),
                        "tray_hide" => tray_hide_window(app),
                        "tray_record" => {
                            // 录制状态机在前端，托盘只发信号，由前端执行完整流程（含归档）
                            let _ = app.emit("tray://toggle-recording", ());
                        }
                        "tray_quit" => {
                            let state: State<AppState> = app.state();
                            if let Some(rec) = state.recorder.lock().unwrap().take() {
                                let _ = rec.stop();
                            }
                            app.exit(0);
                        }
                        _ => {}
                    }
                })
                .build(app)?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            primary_resolution,
            probe_video,
            make_thumbnail,
            list_recordings,
            pick_video,
            pick_save_mp4,
            save_overlay_png,
            save_annotation_image,
            reveal_path,
            start_recording,
            stop_recording,
            export_video,
            delete_recording,
            rename_recording,
            get_storage_folders,
            open_storage_folder,
            choose_storage_folder,
            exit_app,
            show_recorder_bar,
            hide_recorder_bar,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
