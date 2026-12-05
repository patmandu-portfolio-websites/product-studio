import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { test, type TestContext } from "node:test";
import ffmpeg from "ffmpeg-static";
import { path as ffprobe } from "ffprobe-static";
import { POST } from "../app/api/video-mix/route";

const execute = promisify(execFile);
const origin = "http://localhost:3000";
const settings = { musicVolume: 0.7, voiceVolume: 1, ducking: true, trimVoice: false };

async function fixtures(t: TestContext) {
  assert.ok(ffmpeg, "FFmpeg must be installed for actual mixing validation");
  const directory = await mkdtemp(join(tmpdir(), "product-studio-mix-test-"));
  const previous = { ...process.env };
  process.env.AUTH_ENABLED = "false";
  process.env.APP_ORIGIN = origin;
  t.after(async () => {
    await rm(directory, { recursive: true, force: true });
    for (const key of ["AUTH_ENABLED", "APP_ORIGIN"]) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  });
  await execute(ffmpeg, ["-v", "error", "-f", "lavfi", "-i", "color=c=teal:s=160x96:r=24:d=2", "-c:v", "libx264", "-threads", "1", "-pix_fmt", "yuv420p", join(directory, "video.mp4")]);
  await execute(ffmpeg, ["-v", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=0.6", "-c:a", "libmp3lame", "-threads", "1", join(directory, "music.mp3")]);
  await execute(ffmpeg, ["-v", "error", "-f", "lavfi", "-i", "sine=frequency=880:duration=0.5", "-c:a", "libmp3lame", "-threads", "1", join(directory, "voice.mp3")]);
  return directory;
}

async function form(directory: string, options = settings, tracks = ["music", "voice"]) {
  const body = new FormData();
  for (const name of ["video", ...tracks]) {
    const video = name === "video";
    body.append(name, new Blob([new Uint8Array(await readFile(join(directory, `${name}.${video ? "mp4" : "mp3"}`)))],
      { type: video ? "video/mp4" : "audio/mpeg" }), `${name}.${video ? "mp4" : "mp3"}`);
  }
  body.append("settings", JSON.stringify(options));
  return body;
}

async function post(body: FormData, requestOrigin = origin) {
  const encoded = new Request(`${origin}/api/video-mix`, { method: "POST", headers: { origin: requestOrigin }, body });
  // Model wire bytes rather than Undici's lazy FormData encoder, which races cancellation.
  return POST(new Request(encoded.url, { method: "POST", headers: encoded.headers, body: await encoded.arrayBuffer() }));
}

async function saveResult(response: Response, path: string) {
  assert.equal(response.status, 200, JSON.stringify(response.status === 200 ? "" : await response.json()));
  assert.equal(response.headers.get("content-type"), "video/mp4");
  assert.equal(response.headers.get("cache-control"), "no-store");
  await writeFile(path, new Uint8Array(await response.arrayBuffer()));
}

async function pcm(path: string) {
  assert.ok(ffmpeg);
  const result = await execute(ffmpeg, ["-v", "error", "-i", path, "-map", "0:a:0", "-ac", "1", "-ar", "48000", "-f", "f32le", "pipe:1"],
    { encoding: "buffer", maxBuffer: 4 * 1024 * 1024 });
  return result.stdout;
}

function toneAmplitude(samples: Buffer, start: number, end: number, frequency: number) {
  let real = 0;
  let imaginary = 0;
  const first = Math.round(start * 48000);
  const last = Math.round(end * 48000);
  for (let index = first; index < last; index++) {
    const value = samples.readFloatLE(index * 4);
    real += value * Math.cos(2 * Math.PI * frequency * index / 48000);
    imaginary += value * Math.sin(2 * Math.PI * frequency * index / 48000);
  }
  return 2 * Math.hypot(real, imaginary) / (last - first);
}

test("actual MP4 mixing preserves frames and length, loops music, and ducks it only during narration", async (t) => {
  const directory = await fixtures(t);
  const duckedPath = join(directory, "ducked.mp4");
  const plainPath = join(directory, "plain.mp4");
  await saveResult(await post(await form(directory)), duckedPath);
  await saveResult(await post(await form(directory, { ...settings, ducking: false })), plainPath);
  const probe = await execute(ffprobe, ["-v", "error", "-show_streams", "-show_format", "-of", "json", duckedPath]);
  const result: { streams: { codec_type: string; codec_name: string; duration: string }[]; format: { duration: string } } = JSON.parse(probe.stdout);
  assert.ok(result.streams.some((stream) => stream.codec_type === "video" && stream.codec_name === "h264"));
  assert.ok(result.streams.some((stream) => stream.codec_type === "audio" && stream.codec_name === "aac"));
  assert.ok(Math.abs(Number(result.format.duration) - 2) < 0.05, `Unexpected finished duration: ${result.format.duration}`);
  const binary = ffmpeg;
  assert.ok(binary);
  const frames = async (path: string) => {
    const output = await execute(binary, ["-v", "error", "-i", path, "-map", "0:v:0", "-f", "framemd5", "pipe:1"]);
    return output.stdout.split("\n").filter((line) => line && !line.startsWith("#")).map((line) => line.split(",").at(-1)?.trim());
  };
  assert.deepEqual(await frames(duckedPath), await frames(join(directory, "video.mp4")));
  const ducked = await pcm(duckedPath);
  const plain = await pcm(plainPath);
  const during = toneAmplitude(ducked, 0.2, 0.35, 440) / toneAmplitude(plain, 0.2, 0.35, 440);
  const after = toneAmplitude(ducked, 1.5, 1.65, 440) / toneAmplitude(plain, 1.5, 1.65, 440);
  assert.ok(during < 0.65, `Music was not sufficiently ducked: ${during}`);
  assert.ok(after > 0.85, `Music did not recover after narration: ${after}`);
  assert.ok(toneAmplitude(ducked, 1.5, 1.65, 440) > 0.03, "Short music did not loop to the end of the video");
});

test("single-track mixes respect volume and voice trimming requires explicit confirmation", async (t) => {
  const directory = await fixtures(t);
  const low = join(directory, "low.mp4");
  const high = join(directory, "high.mp4");
  await saveResult(await post(await form(directory, { ...settings, musicVolume: 0.2 }, ["music"])), low);
  await saveResult(await post(await form(directory, { ...settings, musicVolume: 0.8 }, ["music"])), high);
  const ratio = toneAmplitude(await pcm(low), 0.2, 0.35, 440) / toneAmplitude(await pcm(high), 0.2, 0.35, 440);
  assert.ok(ratio > 0.2 && ratio < 0.3, `Volume did not follow the selected ratio: ${ratio}`);
  const voiceOnly = join(directory, "voice-only.mp4");
  await saveResult(await post(await form(directory, settings, ["voice"])), voiceOnly);
  const voiceAudio = await pcm(voiceOnly);
  assert.ok(toneAmplitude(voiceAudio, 0.2, 0.35, 880) > 0.08);
  assert.ok(toneAmplitude(voiceAudio, 1.5, 1.65, 880) < 0.001, "Short voice-over was looped instead of padded with silence");
  assert.ok(ffmpeg);
  await execute(ffmpeg, ["-v", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=880:duration=3", "-c:a", "libmp3lame", "-threads", "1", join(directory, "voice.mp3")]);
  assert.equal((await post(await form(directory, settings, ["voice"]))).status, 409);
  const trimmed = join(directory, "trimmed.mp4");
  await saveResult(await post(await form(directory, { ...settings, trimVoice: true }, ["voice"])), trimmed);
  const probe = await execute(ffprobe, ["-v", "error", "-show_format", "-of", "json", trimmed]);
  const result: { format: { duration: string } } = JSON.parse(probe.stdout);
  assert.ok(Math.abs(Number(result.format.duration) - 2) < 0.05, "Long narration extended the video");
  await execute(ffmpeg, ["-v", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=440:duration=3", "-c:a", "libmp3lame", "-threads", "1", join(directory, "music.mp3")]);
  const longMusic = join(directory, "long-music.mp4");
  await saveResult(await post(await form(directory, settings, ["music"])), longMusic);
  const musicProbe = await execute(ffprobe, ["-v", "error", "-show_format", "-of", "json", longMusic]);
  const musicResult: { format: { duration: string } } = JSON.parse(musicProbe.stdout);
  assert.ok(Math.abs(Number(musicResult.format.duration) - 2) < 0.05, "Long music extended the video");
});

test("mix uploads reject unauthenticated requests, invalid files/settings and oversized audio without hanging", async (t) => {
  const directory = await fixtures(t);
  assert.equal((await post(await form(directory), "https://evil.test")).status, 403);
  process.env.AUTH_ENABLED = "true";
  assert.equal((await post(await form(directory))).status, 401);
  process.env.AUTH_ENABLED = "false";
  assert.equal((await post(await form(directory, settings, []))).status, 400);
  assert.equal((await post(await form(directory, settings, ["music", "music"]))).status, 400);
  assert.equal((await post(await form(directory, { ...settings, musicVolume: 2 }))).status, 400);
  const malformed = new FormData();
  malformed.append("video", new Blob(["not a video"], { type: "video/mp4" }), "video.mp4");
  malformed.append("music", new Blob(["not audio"], { type: "audio/mpeg" }), "music.mp3");
  malformed.append("settings", JSON.stringify(settings));
  assert.equal((await post(malformed)).status, 400);
  const oversized = await form(directory, settings, []);
  oversized.append("music", new Blob([new Uint8Array(8 * 1024 * 1024 + 1)], { type: "audio/mpeg" }), "music.mp3");
  assert.equal((await post(oversized)).status, 413);
});
