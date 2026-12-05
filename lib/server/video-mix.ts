import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import busboy from "busboy";
import ffmpeg from "ffmpeg-static";
import { path as ffprobe } from "ffprobe-static";
import { HttpError } from "./http";

type Track = "video" | "music" | "voice";
export type MixSettings = { musicVolume: number; voiceVolume: number; ducking: boolean; trimVoice: boolean };
export type MixFiles = Partial<Record<Track, string>>;

export async function readMixUpload(request: Request, directory: string) {
  const contentType = request.headers.get("content-type") || "";
  if (!contentType.startsWith("multipart/form-data;") || !request.body) throw new HttpError(415, "Send a video and selected audio as multipart form data.");
  let parser: ReturnType<typeof busboy>;
  // Busboy signals partsLimit when reaching it, not only when exceeding it.
  try { parser = busboy({ headers: { "content-type": contentType }, limits: { files: 3, fields: 1, parts: 5, fieldSize: 1024, fileSize: 50 * 1024 * 1024 } }); }
  catch { throw new HttpError(400, "Invalid multipart upload."); }
  const files: MixFiles = {};
  const writes: Promise<void>[] = [];
  let settings = "";
  let problem: unknown;
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(120000)]);
  parser.on("file", (name, file, info) => {
    if ((name !== "video" && name !== "music" && name !== "voice") || files[name] ||
        info.mimeType !== (name === "video" ? "video/mp4" : "audio/mpeg")) {
      problem = new HttpError(400, "Use one MP4 video and at most one MP3 per audio track.");
      file.resume();
      return;
    }
    const path = join(/* turbopackIgnore: true */ directory, `${name}.${name === "video" ? "mp4" : "mp3"}`);
    files[name] = path;
    let size = 0;
    file.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (name !== "video" && size > 8 * 1024 * 1024) parser.destroy(new HttpError(413, "Each audio track must be no larger than 8 MB."));
    });
    file.on("limit", () => { problem = new HttpError(413, "The video must be no larger than 50 MB."); });
    writes.push(pipeline(file, createWriteStream(path, { flags: "wx" }), { signal }).catch((error: unknown) => { problem = error; }));
  });
  parser.on("field", (name, value, info) => {
    if (name !== "settings" || settings || info.valueTruncated || info.nameTruncated) problem = new HttpError(400, "Invalid or duplicate mixing settings.");
    else settings = value;
  });
  for (const event of ["filesLimit", "fieldsLimit", "partsLimit"] as const) {
    parser.on(event, () => { problem = new HttpError(413, "Too many uploaded files or fields."); });
  }
  const body = request.body;
  async function* chunks() {
    const reader = body.getReader();
    let size = 0;
    const abort = () => { void reader.cancel(signal.reason).catch((error: unknown) => { problem = error; }); };
    signal.addEventListener("abort", abort, { once: true });
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 67 * 1024 * 1024) throw new HttpError(413, "The combined upload is too large.");
        yield value;
      }
    } finally { signal.removeEventListener("abort", abort); await reader.cancel(); reader.releaseLock(); }
  }
  let parseError: unknown;
  try { await pipeline(Readable.from(chunks()), parser, { signal }); }
  catch (error) { parseError = error; }
  await Promise.all(writes);
  if (signal.aborted) throw new HttpError(408, "The upload was interrupted or timed out.");
  if (problem) throw problem;
  if (parseError instanceof HttpError) throw parseError;
  if (parseError) throw new HttpError(400, "The multipart upload was incomplete or invalid.");
  if (!files.video || (!files.music && !files.voice)) throw new HttpError(400, "Choose a video and at least one audio track.");
  let value: unknown;
  try { value = JSON.parse(settings); }
  catch { throw new HttpError(400, "Invalid mixing settings."); }
  if (!value || typeof value !== "object" || !("musicVolume" in value) || typeof value.musicVolume !== "number" ||
      value.musicVolume < 0 || value.musicVolume > 1 || !("voiceVolume" in value) || typeof value.voiceVolume !== "number" ||
      value.voiceVolume < 0 || value.voiceVolume > 1 || !("ducking" in value) || typeof value.ducking !== "boolean" ||
      !("trimVoice" in value) || typeof value.trimVoice !== "boolean") throw new HttpError(400, "Choose volumes between 0 and 100 percent and valid mixing options.");
  return { files, settings: { musicVolume: value.musicVolume, voiceVolume: value.voiceVolume, ducking: value.ducking, trimVoice: value.trimVoice } };
}

export async function runMediaTool(binary: string, args: string[], signal?: AbortSignal) {
  return new Promise<string>((resolve, reject) => {
    const child = spawn(binary, args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
      signal: AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(90000)]) });
    let stdout = "";
    let processError: unknown;
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();
      if (stdout.length > 128 * 1024) child.kill();
    });
    child.stderr.resume();
    child.once("error", (error) => { processError = error; });
    child.once("close", (code) => {
      if (processError) reject(processError);
      else if (code !== 0 || stdout.length > 128 * 1024) reject(new HttpError(400, "The media files could not be processed. Use a valid MP4 video and MP3 audio."));
      else resolve(stdout);
    });
  });
}

async function duration(path: string, video: boolean, signal: AbortSignal) {
  const output = await runMediaTool(ffprobe, ["-v", "error", "-protocol_whitelist", "file,pipe", "-f", video ? "mov" : "mp3",
    "-show_streams", "-show_format", "-of", "json", path], signal);
  const value: unknown = JSON.parse(output);
  if (!value || typeof value !== "object" || !("streams" in value) || !Array.isArray(value.streams)) throw new HttpError(400, "The media file could not be inspected.");
  const stream: unknown = value.streams.find((item: unknown) => item && typeof item === "object" && "codec_type" in item && item.codec_type === (video ? "video" : "audio"));
  if (!stream || typeof stream !== "object") throw new HttpError(400, `The ${video ? "video" : "audio"} track is missing.`);
  const format: unknown = "format" in value ? value.format : undefined;
  const raw = "duration" in stream && typeof stream.duration === "string" ? stream.duration
    : !video && format && typeof format === "object" && "duration" in format ? format.duration : undefined;
  const seconds = Number(raw);
  if (!Number.isFinite(seconds) || seconds <= 0 || seconds > (video ? 30 : 600)) throw new HttpError(400, "Use a video up to 30 seconds and audio up to 10 minutes.");
  return seconds;
}

export async function mixVideo(files: MixFiles, settings: MixSettings, output: string, signal: AbortSignal) {
  if (!ffmpeg) throw new Error("FFmpeg is unavailable on this server platform.");
  if (!files.video || (!files.music && !files.voice)) throw new HttpError(400, "Choose a video and at least one audio track.");
  const seconds = await duration(files.video, true, signal);
  if (files.voice) {
    const voiceSeconds = await duration(files.voice, false, signal);
    if (voiceSeconds > seconds + 0.05 && !settings.trimVoice) throw new HttpError(409, "The voice-over is longer than the video. Confirm trimming it or use a shorter script.");
  }
  if (files.music) await duration(files.music, false, signal);
  const args = ["-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-protocol_whitelist", "file,pipe", "-f", "mov", "-i", files.video];
  const filter: string[] = [];
  const prepare = `aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo`;
  if (files.music) {
    args.push("-stream_loop", "-1", "-protocol_whitelist", "file,pipe", "-f", "mp3", "-i", files.music);
    filter.push(`[1:a]${prepare},volume=${settings.musicVolume},atrim=duration=${seconds},asetpts=PTS-STARTPTS[m]`);
  }
  if (files.voice) {
    const index = files.music ? 2 : 1;
    args.push("-protocol_whitelist", "file,pipe", "-f", "mp3", "-i", files.voice);
    filter.push(`[${index}:a]${prepare},volume=${settings.voiceVolume},apad,atrim=duration=${seconds},asetpts=PTS-STARTPTS[v]`);
  }
  let mixed = files.music ? "m" : "v";
  if (files.music && files.voice) {
    if (settings.ducking) {
      filter.push("[v]asplit=2[voice][side]", "[m][side]sidechaincompress=threshold=0.02:ratio=8:attack=15:release=250[ducked]",
        "[ducked][voice]amix=inputs=2:duration=longest:normalize=0[mixed]");
    } else filter.push("[m][v]amix=inputs=2:duration=longest:normalize=0[mixed]");
    mixed = "mixed";
  }
  filter.push(`[${mixed}]alimiter=limit=0.95:level=0:latency=1[a]`);
  args.push("-filter_complex_threads", "1", "-filter_complex", filter.join(";"), "-map", "0:v:0", "-map", "[a]",
    "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-ac", "2", "-ar", "48000", "-threads", "1",
    "-map_metadata", "-1", "-t", String(seconds), "-movflags", "+faststart", output);
  await runMediaTool(ffmpeg, args, signal);
}
