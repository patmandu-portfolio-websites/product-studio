import assert from "node:assert/strict";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test, type TestContext } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import sharp from "sharp";
import * as audio from "../app/api/product-audio/route";
import * as video from "../app/api/product-video/route";
import { tokenHash } from "../lib/server/auth";
import { database } from "../lib/server/database";

const origin = "http://localhost:3000";
const id = "gm3qorzdhgbfurvjtvhg6dckhu";
const apiKeys = ["AUTH_ENABLED", "APP_ORIGIN", "REPLICATE_API_TOKEN", "ELEVENLABS_API_KEY", "ELEVENLABS_VOICE_ID", "OPENAI_API_KEY", "DATABASE_URL", "OWNER_EMAIL"];

function configure(t: TestContext) {
  const previous = { ...process.env };
  process.env.AUTH_ENABLED = "false";
  process.env.APP_ORIGIN = origin;
  process.env.REPLICATE_API_TOKEN = "replicate-test-key";
  process.env.ELEVENLABS_API_KEY = "eleven-test-key";
  process.env.ELEVENLABS_VOICE_ID = "licensed-test-voice";
  process.env.OPENAI_API_KEY = "openai-test-key";
  t.after(() => {
    for (const key of apiKeys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  });
}

function req(path: string, body: object, requestOrigin = origin) {
  return new Request(`${origin}/api/product-${path}`, {
    method: "POST", headers: { origin: requestOrigin, "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
}

test("video jobs support prompt and image modes, status checks and scoped MP4 delivery", async (t) => {
  configure(t);
  const reference = `data:image/png;base64,${(await sharp({ create: { width: 500, height: 500, channels: 3, background: "#ffffff" } }).png().toBuffer()).toString("base64")}`;
  const mp4 = Buffer.from([0, 0, 0, 24, 102, 116, 121, 112, 105, 115, 111, 109]);
  const inputs: Record<string, unknown>[] = [];
  let status = "processing";
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string | URL | Request, init?: RequestInit) => {
    calls.push(String(url));
    if (String(url).endsWith("/models/google/veo-3.1-fast/predictions")) {
      const body: { input: Record<string, unknown> } = JSON.parse(String(init?.body));
      inputs.push(body.input);
      return Response.json({ id, status: "starting" });
    }
    if (String(url).endsWith(`/predictions/${id}`)) return Response.json({ id, status, output: status === "succeeded" ? "https://replicate.delivery/test/video.mp4" : null });
    assert.equal(String(url), "https://replicate.delivery/test/video.mp4");
    assert.equal(init?.headers, undefined, "API keys must not be sent to output hosts");
    assert.equal(init?.redirect, "error");
    return new Response(mp4);
  });
  let ticket = "";
  for (const image of ["", reference]) {
    const response = await video.POST(req("video", { action: "create", prompt: "Product on a table", image, seconds: 4, aspectRatio: "9:16" }));
    assert.equal(response.status, 202);
    const result: { ticket: string } = await response.json();
    ticket = result.ticket;
    assert.ok(ticket);
    assert.ok(!ticket.includes("replicate-test-key"));
  }
  assert.equal(inputs[0].image, undefined);
  assert.equal(inputs[1].generate_audio, false);
  assert.equal(inputs[1].duration, 4);
  assert.equal(inputs[1].aspect_ratio, "9:16");
  assert.equal(inputs[1].resolution, "720p");
  assert.equal(typeof inputs[1].image, "string");
  const info = await sharp(Buffer.from(String(inputs[1].image).split(",")[1], "base64")).metadata();
  assert.equal(info.width, 720);
  assert.equal(info.height, 1280);
  const progress = await video.POST(req("video", { action: "status", ticket }));
  assert.equal(progress.status, 200);
  assert.deepEqual(await progress.json(), { status: "processing" });
  assert.equal((await video.GET(new Request(`${origin}/api/product-video?ticket=${ticket}`))).status, 409);
  status = "succeeded";
  const download = await video.GET(new Request(`${origin}/api/product-video?ticket=${ticket}`));
  assert.equal(download.status, 200);
  assert.equal(download.headers.get("content-type"), "video/mp4");
  assert.equal(download.headers.get("content-disposition"), 'attachment; filename="post-video.mp4"');
  assert.equal(download.headers.get("cache-control"), "no-store");
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), mp4);
  assert.equal(calls.filter((url) => url.endsWith("/models/google/veo-3.1-fast/predictions")).length, 2);
});

test("media endpoints enforce origin, script approval, duration limits and valid scoped video tickets before provider calls", async (t) => {
  configure(t);
  const mock = t.mock.method(globalThis, "fetch", async () => { throw new Error("Provider must not be called."); });
  assert.equal((await audio.POST(req("audio", { kind: "music", text: "Acoustic", seconds: 15 }, "https://evil.test"))).status, 403);
  process.env.AUTH_ENABLED = "true";
  assert.equal((await audio.POST(req("audio", { kind: "music", text: "Acoustic", seconds: 15 }))).status, 401);
  assert.equal((await video.POST(req("video", { action: "status", ticket: "fake" }))).status, 401);
  process.env.AUTH_ENABLED = "false";
  assert.equal((await audio.POST(req("audio", { kind: "voice", text: "A product." }))).status, 400);
  assert.equal((await audio.POST(req("audio", { kind: "music", text: "Acoustic", seconds: 600 }))).status, 400);
  assert.equal((await audio.POST(req("audio", { kind: "script", text: "x".repeat(2001) }))).status, 400);
  for (const body of [
    { action: "create", prompt: "Scene", image: "", seconds: 12, aspectRatio: "9:16" },
    { action: "create", prompt: "Scene", image: "https://internal.test/photo", seconds: 4, aspectRatio: "9:16" },
    { action: "create", prompt: "Scene", image: "data:image/jpeg;base64,bm90LWEtcGhvdG8=", seconds: 4, aspectRatio: "9:16" },
  ]) assert.equal((await video.POST(req("video", body))).status, 400);
  function signedJob(user: string, expires: number) {
    const payload = Buffer.from(JSON.stringify({ id, user, expires })).toString("base64url");
    return `${payload}.${createHmac("sha256", "replicate-test-key").update(`product-video:${payload}`).digest("base64url")}`;
  }
  const valid = signedJob("development", Date.now() + 60000);
  for (const ticket of ["tampered", `${valid.slice(0, -5)}ABCDE`, signedJob("another-user", Date.now() + 60000), signedJob("development", Date.now() - 1)]) {
    assert.equal((await video.POST(req("video", { action: "status", ticket }))).status, 403);
  }
  assert.equal(mock.mock.callCount(), 0);
});

test("music and approved voice-over return separate MP3 files while script drafts remain text", async (t) => {
  configure(t);
  const mp3 = Buffer.from("ID3-test-audio");
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  t.mock.method(globalThis, "fetch", async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), body: JSON.parse(String(init?.body)) });
    return String(url).includes("/responses")
      ? Response.json({ output: [{ content: [{ type: "output_text", text: "Join our community garden workshop." }] }] })
      : new Response(mp3);
  });
  const music = await audio.POST(req("audio", { kind: "music", text: "Warm acoustic guitar", seconds: 15 }));
  const voice = await audio.POST(req("audio", { kind: "voice", text: "Meet our ceramic mug.", approved: true }));
  for (const response of [music, voice]) {
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "audio/mpeg");
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), mp3);
  }
  const script = await audio.POST(req("audio", { kind: "script", text: "Community garden workshop. Bring gardening gloves." }));
  assert.equal(script.status, 200);
  assert.deepEqual(await script.json(), { script: "Join our community garden workshop." });
  assert.equal(calls[0].url, "https://api.elevenlabs.io/v1/music?output_format=mp3_44100_128");
  assert.equal(calls[0].body.force_instrumental, true);
  assert.equal(calls[0].body.music_length_ms, 15000);
  assert.equal(calls[1].url, "https://api.elevenlabs.io/v1/text-to-speech/licensed-test-voice?output_format=mp3_44100_128");
  assert.equal(calls[1].body.text, "Meet our ceramic mug.");
  assert.equal(calls[2].body.store, false);
  assert.equal(calls[2].body.input, "Community garden workshop. Bring gardening gloves.");
  assert.match(String(calls[2].body.instructions), /voice-over script for a social post/);
  assert.match(String(calls[2].body.instructions), /do not assume it is a product/);
  assert.match(String(calls[2].body.instructions), /Use only the supplied facts/);
  assert.match(String(calls[2].body.instructions), /Do not invent dates, locations, participants/);
});

test("provider failures, invalid outputs and untrusted video output hosts fail explicitly without resubmitting jobs", async (t) => {
  configure(t);
  t.mock.method(console, "error", () => {});
  const mock = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 429 }));
  assert.equal((await audio.POST(req("audio", { kind: "music", text: "Acoustic", seconds: 15 }))).status, 502);
  assert.equal(mock.mock.callCount(), 1);
  assert.equal((await video.POST(req("video", { action: "create", prompt: "Product", image: "", seconds: 4, aspectRatio: "16:9" }))).status, 502);
  assert.equal(mock.mock.callCount(), 2);
  mock.mock.restore();
  let output = "http://127.0.0.1/private";
  let completed = false;
  const provider = t.mock.method(globalThis, "fetch", async (url: string | URL | Request) => {
    if (String(url).includes("api.elevenlabs.io")) return Response.json({ error: "Not audio" });
    return Response.json({ id, status: completed ? "succeeded" : "starting", output: completed ? output : null });
  });
  assert.equal((await audio.POST(req("audio", { kind: "voice", text: "Product", approved: true }))).status, 502);
  const created = await video.POST(req("video", { action: "create", prompt: "Product", image: "", seconds: 4, aspectRatio: "16:9" }));
  const { ticket }: { ticket: string } = await created.json();
  completed = true;
  for (const host of ["http://127.0.0.1/private", "https://replicate.delivery.evil.test/file", "https://user:password@replicate.delivery/file"]) {
    output = host;
    const response = await video.GET(new Request(`${origin}/api/product-video?ticket=${ticket}`));
    assert.equal(response.status, 502);
    const result: { error: string } = await response.json();
    assert.ok(!result.error.includes("replicate-test-key"));
  }
  assert.equal(provider.mock.callCount(), 5, "No fetch may follow an untrusted output URL");
  output = "https://replicate.delivery/test/video.mp4";
  assert.equal((await video.GET(new Request(`${origin}/api/product-video?ticket=${ticket}`))).status, 502, "Non-MP4 bytes must not produce a successful download");
  assert.equal(provider.mock.callCount(), 7);
});

test("authenticated video submissions are rate limited and tickets cannot move between owners", async (t) => {
  configure(t);
  const db = new PGlite();
  await db.exec(await readFile(new URL("../db/accounts.sql", import.meta.url), "utf8"));
  const socket = new PGLiteSocketServer({ db, host: "127.0.0.1", port: 0, maxConnections: 5 });
  await socket.start();
  process.env.DATABASE_URL = `postgresql://postgres:postgres@${socket.getServerConn()}/postgres?sslmode=disable`;
  process.env.AUTH_ENABLED = "true";
  process.env.OWNER_EMAIL = "owner@example.test";
  const pool = database();
  t.after(async () => { await pool.end(); await socket.stop(); await db.close(); });
  const ownerId = randomUUID();
  const token = randomBytes(32).toString("base64url");
  await database().query("INSERT INTO studio_users(id,email,verified) VALUES ($1,$2,true)", [ownerId, process.env.OWNER_EMAIL]);
  await database().query("INSERT INTO studio_sessions(token_hash,user_id,expires_at) VALUES ($1,$2,now()+interval '1 day')", [tokenHash(token), ownerId]);
  const mock = t.mock.method(globalThis, "fetch", async () => Response.json({ id, status: "starting" }));
  let ticket = "";
  for (let i = 0; i < 6; i++) {
    const request = req("video", { action: "create", prompt: "A product", image: "", seconds: 4, aspectRatio: "16:9" });
    request.headers.set("cookie", `studio_session=${token}`);
    const response = await video.POST(request);
    assert.equal(response.status, i < 5 ? 202 : 429);
    if (i === 0) {
      const result: { ticket: string } = await response.json();
      ticket = result.ticket;
    }
  }
  assert.equal(mock.mock.callCount(), 5);
  const otherId = randomUUID();
  const otherToken = randomBytes(32).toString("base64url");
  process.env.OWNER_EMAIL = "other-owner@example.test";
  await database().query("INSERT INTO studio_users(id,email,verified) VALUES ($1,$2,true)", [otherId, process.env.OWNER_EMAIL]);
  await database().query("INSERT INTO studio_sessions(token_hash,user_id,expires_at) VALUES ($1,$2,now()+interval '1 day')", [tokenHash(otherToken), otherId]);
  const request = req("video", { action: "status", ticket });
  request.headers.set("cookie", `studio_session=${otherToken}`);
  assert.equal((await video.POST(request)).status, 403);
  assert.equal(mock.mock.callCount(), 5);
});
