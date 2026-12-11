//! Desktop export of the filtered clip sequence via the bundled minimal
//! ffmpeg sidecar (stream-copy only: no real encoders, decoders or filters).
//! Each interval is cut with `-ss/-t -c copy`, the segments are joined with
//! the concat demuxer and the result lands in the user's Downloads folder.
//! The action codes become a soft ASS subtitle track (bottom-left), muxed
//! without re-encoding (mov_text for mp4 outputs). Cuts align to the
//! previous keyframe; the actual segment durations are probed so the
//! subtitle timing follows the concatenated timeline, and the clip padding
//! absorbs the keyframe slack.

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, State};

const PROGRESS_EVENT: &str = "video-clip-export-progress";

#[derive(Default)]
pub struct ClipExportFlags {
  running: AtomicBool,
  cancelled: AtomicBool,
}

#[derive(Default)]
pub struct ClipExportState(pub Arc<ClipExportFlags>);

#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ClipIntervalArg {
  pub start_seconds: f64,
  pub end_seconds: f64,
  #[serde(default)]
  pub labels: Vec<ClipLabelArg>,
}

#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ClipLabelArg {
  pub start_seconds: f64,
  pub end_seconds: f64,
  pub text: String,
  /// "top-right" for the match line; absent for the action line (bottom-left).
  #[serde(default)]
  pub corner: Option<String>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ClipExportProgressEvent {
  clip_index: usize,
  clip_count: usize,
  fraction: f64,
}

fn ffmpeg_sidecar_path() -> Option<PathBuf> {
  crate::sidecar::sidecar_path("ovs-ffmpeg", "ovs-ffmpeg.exe")
}

#[tauri::command]
pub fn clip_export_available() -> bool {
  ffmpeg_sidecar_path().is_some()
}

#[tauri::command]
pub fn cancel_video_clip_export(state: State<'_, ClipExportState>) {
  state.0.cancelled.store(true, Ordering::SeqCst);
}

#[tauri::command]
pub async fn export_video_clips(
  app: AppHandle,
  state: State<'_, ClipExportState>,
  input_path: String,
  intervals: Vec<ClipIntervalArg>,
  output_base_name: String,
  force_mkv: Option<bool>,
  with_audio: Option<bool>,
  subtitle_scale: Option<f64>,
) -> Result<String, String> {
  let flags = state.0.clone();
  if flags.running.swap(true, Ordering::SeqCst) {
    return Err("export already running".into());
  }
  flags.cancelled.store(false, Ordering::SeqCst);

  let result = tauri::async_runtime::spawn_blocking({
    let flags = flags.clone();
    move || run_export(&app, &flags, &input_path, &intervals, &output_base_name, force_mkv.unwrap_or(false), with_audio.unwrap_or(true), subtitle_scale.unwrap_or(1.0))
  })
  .await
  .map_err(|error| error.to_string())
  .and_then(|inner| inner);

  flags.running.store(false, Ordering::SeqCst);
  result
}

fn run_export(
  app: &AppHandle,
  flags: &ClipExportFlags,
  input_path: &str,
  intervals: &[ClipIntervalArg],
  output_base_name: &str,
  force_mkv: bool,
  with_audio: bool,
  subtitle_scale: f64,
) -> Result<String, String> {
  let ffmpeg = ffmpeg_sidecar_path().ok_or("ffmpeg sidecar not found")?;
  let input = PathBuf::from(input_path);
  if !input.is_file() {
    return Err(format!("input video not found: {input_path}"));
  }
  let clips: Vec<ClipIntervalArg> = intervals
    .iter()
    .cloned()
    .filter(|clip| clip.end_seconds - clip.start_seconds > 0.05)
    .collect();
  if clips.is_empty() {
    return Err("no clips to export".into());
  }

  // Matroska keeps the styled subtitle track as it is (position of the lines), which a later pass can draw onto the picture.
  let extension = if force_mkv { "mkv" } else { output_extension(&input) };
  let cache_dir = app.path().app_cache_dir().map_err(|error| error.to_string())?;
  let work_dir = cache_dir.join(format!("clip-export-{}", std::process::id()));
  fs::create_dir_all(&work_dir).map_err(|error| error.to_string())?;

  let result = cut_and_concat(app, flags, &ffmpeg, &input, &clips, extension, &work_dir, output_base_name, with_audio, subtitle_scale);
  let _ = fs::remove_dir_all(&work_dir);
  result
}

#[allow(clippy::too_many_arguments)]
fn cut_and_concat(
  app: &AppHandle,
  flags: &ClipExportFlags,
  ffmpeg: &Path,
  input: &Path,
  clips: &[ClipIntervalArg],
  extension: &str,
  work_dir: &Path,
  output_base_name: &str,
  with_audio: bool,
  subtitle_scale: f64,
) -> Result<String, String> {
  // The concat pass counts as one extra step for the progress fraction.
  let step_count = clips.len() + 1;
  let mut concat_list = String::new();
  let mut subtitle_events = String::new();
  // Start of the current segment on the concatenated output timeline.
  let mut output_offset = 0.0_f64;

  for (index, clip) in clips.iter().enumerate() {
    if flags.cancelled.load(Ordering::SeqCst) {
      return Err("cancelled".into());
    }
    let requested_duration = clip.end_seconds - clip.start_seconds;
    let segment_name = format!("segment-{index:04}.{extension}");
    let segment = work_dir.join(&segment_name);
    let mut cut_args: Vec<String> = vec![
      "-ss".into(),
      format!("{:.3}", clip.start_seconds.max(0.0)),
      "-t".into(),
      format!("{:.3}", requested_duration),
      "-i".into(),
      input.to_string_lossy().into_owned(),
      "-c".into(),
      "copy".into(),
    ];
    // Without the sound the segment has no audio track at all.
    if !with_audio {
      cut_args.push("-an".into());
    }
    cut_args.extend([
      "-avoid_negative_ts".into(),
      "make_zero".into(),
      segment.to_string_lossy().into_owned(),
    ]);
    run_ffmpeg(ffmpeg, &cut_args)?;
    concat_list.push_str(&format!("file '{segment_name}'\n"));

    // Stream copy starts the segment at the keyframe before the requested
    // time: probe the real duration so the subtitle windows track the extra
    // footage at the head of the segment.
    let actual_duration = probe_duration_seconds(ffmpeg, &segment).unwrap_or(requested_duration);
    let keyframe_slack = (actual_duration - requested_duration).max(0.0);
    for label in &clip.labels {
      let event_start = output_offset + (label.start_seconds - clip.start_seconds).max(0.0) + keyframe_slack;
      let event_end = (output_offset + (label.end_seconds - clip.start_seconds) + keyframe_slack)
        .min(output_offset + actual_duration);
      if event_end > event_start {
        let style = if label.corner.as_deref() == Some("top-right") { "Info" } else { "Code" };
        subtitle_events.push_str(&format!(
          "Dialogue: 0,{},{},{},,0,0,0,,{}\n",
          format_ass_time(event_start),
          format_ass_time(event_end),
          style,
          sanitize_ass_text(&label.text).split('\n').collect::<Vec<_>>().join("\\N"),
        ));
      }
    }
    output_offset += actual_duration;

    emit_progress(app, index + 1, clips.len(), (index + 1) as f64 / step_count as f64);
  }

  if flags.cancelled.load(Ordering::SeqCst) {
    return Err("cancelled".into());
  }

  let list_path = work_dir.join("concat.txt");
  fs::write(&list_path, concat_list).map_err(|error| error.to_string())?;

  let downloads = app.path().download_dir().map_err(|error| error.to_string())?;
  let base_name = sanitize_base_name(output_base_name);
  let output = unique_output_path(&downloads, &base_name, extension);

  let mut args: Vec<String> = vec![
    "-f".into(),
    "concat".into(),
    "-safe".into(),
    "0".into(),
    "-i".into(),
    list_path.to_string_lossy().into_owned(),
  ];
  if subtitle_events.is_empty() {
    args.extend(["-c".into(), "copy".into()]);
  } else {
    let subs_path = work_dir.join("codes.ass");
    fs::write(&subs_path, ass_document(&subtitle_events, subtitle_scale)).map_err(|error| error.to_string())?;
    args.extend([
      "-i".into(),
      subs_path.to_string_lossy().into_owned(),
      "-map".into(),
      "0:v:0".into(),
      "-map".into(),
      "0:a?".into(),
      "-map".into(),
      "1:0".into(),
      "-c".into(),
      "copy".into(),
    ]);
    // mp4 cannot carry ASS: transcode the (tiny, text-only) track.
    if extension == "mp4" {
      args.extend(["-c:s".into(), "mov_text".into()]);
    }
  }
  args.push(output.to_string_lossy().into_owned());
  run_ffmpeg(ffmpeg, &args)?;

  emit_progress(app, clips.len(), clips.len(), 1.0);
  Ok(output.to_string_lossy().into_owned())
}

/// ASS document with a single bottom-left style (Alignment=1) drawn on an
/// opaque box (BorderStyle=3), so players render the codes like the burned-in
/// web overlay.
fn ass_document(events: &str, scale: f64) -> String {
  // 36 and 22 on a picture 720 high are 5% and 3.2% of its height: the sizes of the picture written by the web side.
  let scale = scale.clamp(0.4, 3.0);
  let code_size = (36.0 * scale).round() as u32;
  let info_size = (22.0 * scale).round() as u32;
  format!(
    "[Script Info]\n\
     ScriptType: v4.00+\n\
     PlayResX: 1280\n\
     PlayResY: 720\n\
     \n\
     [V4+ Styles]\n\
     Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n\
     Style: Code,Arial,{code_size},&H00FFFFFF,&H00FFFFFF,&H00000000,&HA0000000,1,0,0,0,100,100,0,0,3,4,0,1,24,24,24,1\n\
     Style: Info,Arial,{info_size},&H00FFFFFF,&H00FFFFFF,&H00000000,&HA0000000,0,0,0,0,100,100,0,0,3,4,0,9,24,24,24,1\n\
     \n\
     [Events]\n\
     Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n\
     {events}"
  )
}

fn format_ass_time(seconds: f64) -> String {
  let total_centiseconds = (seconds.max(0.0) * 100.0).round() as u64;
  let centiseconds = total_centiseconds % 100;
  let total_seconds = total_centiseconds / 100;
  format!(
    "{}:{:02}:{:02}.{:02}",
    total_seconds / 3600,
    (total_seconds % 3600) / 60,
    total_seconds % 60,
    centiseconds,
  )
}

/// Strip characters with ASS markup meaning; codes are plain ASCII anyway.
fn sanitize_ass_text(text: &str) -> String {
  text
    .chars()
    .filter(|character| !matches!(character, '{' | '}' | '\\' | '\r'))
    .collect()
}

/// Read a container duration by parsing `ffmpeg -i` stderr: the minimal
/// build has no ffprobe, but ffmpeg always prints the input summary.
fn probe_duration_seconds(ffmpeg: &Path, file: &Path) -> Option<f64> {
  let mut command = Command::new(ffmpeg);
  command.arg("-nostdin").arg("-hide_banner").arg("-i").arg(file);
  #[cfg(windows)]
  {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    command.creation_flags(CREATE_NO_WINDOW);
  }
  let output = command.output().ok()?;
  let stderr = String::from_utf8_lossy(&output.stderr);
  let line = stderr.lines().find(|line| line.trim_start().starts_with("Duration:"))?;
  let value = line.trim_start().strip_prefix("Duration:")?.trim().split(',').next()?.trim();
  let mut parts = value.split(':');
  let hours: f64 = parts.next()?.parse().ok()?;
  let minutes: f64 = parts.next()?.parse().ok()?;
  let seconds: f64 = parts.next()?.parse().ok()?;
  Some(hours * 3600.0 + minutes * 60.0 + seconds)
}

fn run_ffmpeg(ffmpeg: &Path, args: &[String]) -> Result<(), String> {
  let mut command = Command::new(ffmpeg);
  command
    .arg("-nostdin")
    .arg("-hide_banner")
    .arg("-loglevel")
    .arg("error")
    .arg("-y")
    .args(args);
  #[cfg(windows)]
  {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    command.creation_flags(CREATE_NO_WINDOW);
  }
  let output = command
    .output()
    .map_err(|error| format!("failed to run ffmpeg: {error}"))?;
  if output.status.success() {
    return Ok(());
  }
  let stderr = String::from_utf8_lossy(&output.stderr);
  let mut tail: Vec<&str> = stderr.lines().rev().take(5).collect();
  tail.reverse();
  Err(format!("ffmpeg failed: {}", tail.join("\n")))
}

fn emit_progress(app: &AppHandle, clip_index: usize, clip_count: usize, fraction: f64) {
  let _ = app.emit(
    PROGRESS_EVENT,
    ClipExportProgressEvent { clip_index, clip_count, fraction },
  );
}

/// Stream copy constrains the output container: mp4-family inputs stay mp4,
/// anything else goes to Matroska, which accepts nearly every codec.
fn output_extension(input: &Path) -> &'static str {
  match input
    .extension()
    .and_then(|extension| extension.to_str())
    .map(|extension| extension.to_ascii_lowercase())
  {
    Some(extension) if matches!(extension.as_str(), "mp4" | "m4v" | "mov") => "mp4",
    _ => "mkv",
  }
}

fn sanitize_base_name(value: &str) -> String {
  let safe: String = value
    .chars()
    .filter(|character| character.is_alphanumeric() || matches!(character, '-' | '_'))
    .collect();
  if safe.is_empty() { "clips".into() } else { safe }
}

fn unique_output_path(dir: &Path, base_name: &str, extension: &str) -> PathBuf {
  let mut candidate = dir.join(format!("{base_name}.{extension}"));
  let mut counter = 1;
  while candidate.exists() {
    candidate = dir.join(format!("{base_name}-{counter}.{extension}"));
    counter += 1;
  }
  candidate
}

// ── Smaller files with the ffmpeg installed on the computer ────────────────────
//
// The bundled sidecar only copies. Where the web view cannot encode video (Linux), a smaller file is
// made with the ffmpeg of the system, when there is one: the montage already saved in Downloads is
// converted to H.264 and AAC at the size asked, and replaces the big file.

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemFfmpegStatus {
  found: bool,
  can_encode: bool,
  /// True when ffmpeg can draw the subtitle track onto the picture (the `subtitles` filter, libass).
  can_burn: bool,
}

/// The ffmpeg of the system: the PATH first, then the places a program started from the desktop does
/// not always have in its PATH (macOS with Homebrew, Linux packages).
fn system_ffmpeg_path() -> Option<PathBuf> {
  let mut candidates: Vec<PathBuf> = vec![PathBuf::from("ffmpeg")];
  for fixed in ["/usr/bin/ffmpeg", "/usr/local/bin/ffmpeg", "/opt/homebrew/bin/ffmpeg", "/snap/bin/ffmpeg"] {
    candidates.push(PathBuf::from(fixed));
  }
  candidates.into_iter().find(|candidate| {
    let mut command = Command::new(candidate);
    command.arg("-version");
    #[cfg(windows)]
    {
      use std::os::windows::process::CommandExt;
      const CREATE_NO_WINDOW: u32 = 0x0800_0000;
      command.creation_flags(CREATE_NO_WINDOW);
    }
    command.output().map(|output| output.status.success()).unwrap_or(false)
  })
}

/// The H.264 encoder this ffmpeg has, if any (x264 is the usual one, OpenH264 the other).
fn h264_encoder(ffmpeg: &Path) -> Option<&'static str> {
  let mut command = Command::new(ffmpeg);
  command.arg("-hide_banner").arg("-encoders");
  #[cfg(windows)]
  {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    command.creation_flags(CREATE_NO_WINDOW);
  }
  let output = command.output().ok()?;
  let listing = String::from_utf8_lossy(&output.stdout);
  ["libx264", "libopenh264"]
    .into_iter()
    .find(|name| listing.lines().any(|line| line.split_whitespace().nth(1) == Some(*name)))
}

fn has_subtitles_filter(ffmpeg: &Path) -> bool {
  let mut command = Command::new(ffmpeg);
  command.arg("-hide_banner").arg("-filters");
  #[cfg(windows)]
  {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    command.creation_flags(CREATE_NO_WINDOW);
  }
  match command.output() {
    Ok(output) => String::from_utf8_lossy(&output.stdout)
      .lines()
      .any(|line| line.split_whitespace().nth(1) == Some("subtitles")),
    Err(_) => false,
  }
}

#[tauri::command]
pub fn system_ffmpeg_status() -> SystemFfmpegStatus {
  match system_ffmpeg_path() {
    Some(path) => SystemFfmpegStatus {
      found: true,
      can_encode: h264_encoder(&path).is_some(),
      can_burn: has_subtitles_filter(&path),
    },
    None => SystemFfmpegStatus { found: false, can_encode: false, can_burn: false },
  }
}

/// A path inside a filter graph: the characters the graph reads as syntax are escaped.
fn escape_filter_path(path: &Path) -> String {
  path
    .to_string_lossy()
    .replace('\\', "/")
    .replace(':', "\\:")
    .replace('\'', "\\'")
    .replace(',', "\\,")
    .replace('[', "\\[")
    .replace(']', "\\]")
}

fn shrink_args(
  input: &Path,
  output: &Path,
  encoder: &str,
  max_height: Option<u32>,
  video_bits_per_second: u32,
  audio_bits_per_second: u32,
  with_subtitles: bool,
  burn_subtitles: bool,
) -> Vec<String> {
  let mut args: Vec<String> = vec![
    "-i".into(),
    input.to_string_lossy().into_owned(),
    "-map".into(),
    "0:v:0".into(),
    "-map".into(),
    "0:a?".into(),
  ];
  // Written onto the picture: the subtitle track is drawn first, then the picture is made smaller.
  if with_subtitles && !burn_subtitles {
    args.extend(["-map".into(), "0:s?".into(), "-c:s".into(), "mov_text".into()]);
  }
  let mut filters: Vec<String> = Vec::new();
  if burn_subtitles {
    filters.push(format!("subtitles='{}'", escape_filter_path(input)));
  }
  if let Some(height) = max_height {
    // Never enlarge a picture; even sides, as H.264 needs.
    filters.push(format!("scale=-2:'min(ih,{height})'"));
  }
  if !filters.is_empty() {
    args.extend(["-vf".into(), filters.join(",")]);
  }
  args.extend(["-c:v".into(), encoder.into()]);
  if video_bits_per_second == 0 {
    // The original size: constant quality instead of a bit rate.
    args.extend(["-crf".into(), "20".into()]);
  } else {
    args.extend([
      "-b:v".into(),
      video_bits_per_second.to_string(),
      "-maxrate".into(),
      (video_bits_per_second * 3 / 2).to_string(),
      "-bufsize".into(),
      (video_bits_per_second * 3).to_string(),
    ]);
  }
  args.extend(["-pix_fmt".into(), "yuv420p".into(), "-c:a".into(), "aac".into()]);
  if audio_bits_per_second > 0 {
    args.extend(["-b:a".into(), audio_bits_per_second.to_string()]);
  }
  args.extend([
    "-movflags".into(),
    "+faststart".into(),
    "-progress".into(),
    "pipe:1".into(),
    "-nostats".into(),
    output.to_string_lossy().into_owned(),
  ]);
  args
}

/// Runs one conversion and reports the progress; Err("cancelled") when the user cancels.
fn run_shrink(
  app: &AppHandle,
  flags: &ClipExportFlags,
  ffmpeg: &Path,
  args: &[String],
  duration: Option<f64>,
) -> Result<(), String> {
  use std::io::{BufRead, BufReader, Read};
  use std::process::Stdio;
  let mut command = Command::new(ffmpeg);
  command
    .arg("-nostdin")
    .arg("-hide_banner")
    .arg("-loglevel")
    .arg("error")
    .arg("-y")
    .args(args)
    .stdout(Stdio::piped())
    .stderr(Stdio::piped());
  #[cfg(windows)]
  {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    command.creation_flags(CREATE_NO_WINDOW);
  }
  let mut child = command.spawn().map_err(|error| format!("failed to run ffmpeg: {error}"))?;
  let stdout = child.stdout.take().ok_or("no ffmpeg output")?;
  let mut stderr = child.stderr.take().ok_or("no ffmpeg output")?;
  // Errors are read on their own thread so a full pipe never blocks ffmpeg.
  let errors = std::thread::spawn(move || {
    let mut text = String::new();
    let _ = stderr.read_to_string(&mut text);
    text
  });
  for line in BufReader::new(stdout).lines().map_while(Result::ok) {
    if flags.cancelled.load(Ordering::SeqCst) {
      let _ = child.kill();
      let _ = child.wait();
      return Err("cancelled".into());
    }
    if let (Some(total), Some(value)) = (duration, line.strip_prefix("out_time_us=")) {
      if let Ok(microseconds) = value.trim().parse::<f64>() {
        if total > 0.0 {
          emit_progress(app, 1, 1, (microseconds / 1_000_000.0 / total).clamp(0.0, 1.0));
        }
      }
    }
  }
  let status = child.wait().map_err(|error| error.to_string())?;
  let text = errors.join().unwrap_or_default();
  if status.success() {
    return Ok(());
  }
  let mut tail: Vec<&str> = text.lines().rev().take(5).collect();
  tail.reverse();
  Err(format!("ffmpeg failed: {}", tail.join("\n")))
}

/// Makes the exported file smaller with the ffmpeg of the system and puts the result where the big
/// file was (the big file goes away); returns the final path. The action codes stay as a subtitle
/// track when ffmpeg can carry them.
#[tauri::command]
pub async fn shrink_video_with_system_ffmpeg(
  app: AppHandle,
  state: State<'_, ClipExportState>,
  input_path: String,
  max_height: Option<u32>,
  video_bits_per_second: u32,
  audio_bits_per_second: u32,
  burn_subtitles: Option<bool>,
) -> Result<String, String> {
  let flags = state.0.clone();
  if flags.running.swap(true, Ordering::SeqCst) {
    return Err("export already running".into());
  }
  flags.cancelled.store(false, Ordering::SeqCst);
  let result = tauri::async_runtime::spawn_blocking({
    let flags = flags.clone();
    move || -> Result<String, String> {
      let ffmpeg = system_ffmpeg_path().ok_or("ffmpeg not found")?;
      let encoder = h264_encoder(&ffmpeg).ok_or("this ffmpeg has no H.264 encoder")?;
      let input = PathBuf::from(&input_path);
      if !input.is_file() {
        return Err(format!("input video not found: {input_path}"));
      }
      let directory = input.parent().ok_or("no folder")?.to_path_buf();
      let stem = input.file_stem().and_then(|stem| stem.to_str()).unwrap_or("clips").to_string();
      let temporary = directory.join(format!("{stem}.small-tmp.mp4"));
      let duration = probe_duration_seconds(&ffmpeg, &input);
      let burn = burn_subtitles.unwrap_or(false);
      let mut outcome = run_shrink(
        &app,
        &flags,
        &ffmpeg,
        &shrink_args(&input, &temporary, encoder, max_height, video_bits_per_second, audio_bits_per_second, true, burn),
        duration,
      );
      // A subtitle track that ffmpeg cannot carry must not lose the video: try again without it.
      if matches!(&outcome, Err(message) if message != "cancelled") {
        outcome = run_shrink(
          &app,
          &flags,
          &ffmpeg,
          &shrink_args(&input, &temporary, encoder, max_height, video_bits_per_second, audio_bits_per_second, false, false),
          duration,
        );
      }
      if let Err(message) = outcome {
        let _ = fs::remove_file(&temporary);
        return Err(message);
      }
      // Smaller only when it is: a file that is already small can come out larger.
      let before = fs::metadata(&input).map(|meta| meta.len()).unwrap_or(u64::MAX);
      let after = fs::metadata(&temporary).map(|meta| meta.len()).unwrap_or(u64::MAX);
      if !burn && after >= before {
        let _ = fs::remove_file(&temporary);
        return Ok(input_path);
      }
      let final_path = directory.join(format!("{stem}.mp4"));
      fs::remove_file(&input).map_err(|error| error.to_string())?;
      fs::rename(&temporary, &final_path).map_err(|error| error.to_string())?;
      Ok(final_path.to_string_lossy().into_owned())
    }
  })
  .await
  .map_err(|error| error.to_string())
  .and_then(|inner| inner);
  flags.running.store(false, Ordering::SeqCst);
  result
}

#[cfg(test)]
mod shrink_tests {
  use super::*;

  #[test]
  fn shrink_arguments_keep_the_size_down_and_never_enlarge() {
    let args = shrink_args(Path::new("in.mp4"), Path::new("out.mp4"), "libx264", Some(720), 1_200_000, 96_000, true, false);
    assert!(args.contains(&"scale=-2:'min(ih,720)'".to_string()));
    assert!(args.contains(&"libx264".to_string()));
    assert!(args.contains(&"mov_text".to_string()));
    let plain = shrink_args(Path::new("in.mp4"), Path::new("out.mp4"), "libx264", None, 600_000, 64_000, false, false);
    assert!(!plain.contains(&"-vf".to_string()));
    assert!(!plain.contains(&"mov_text".to_string()));
    let burned = shrink_args(Path::new("/a b/in.mkv"), Path::new("out.mp4"), "libx264", None, 0, 0, true, true);
    assert!(burned.iter().any(|arg| arg.starts_with("subtitles='")));
    assert!(burned.contains(&"-crf".to_string()));
    assert!(!burned.contains(&"mov_text".to_string()));
  }
}
