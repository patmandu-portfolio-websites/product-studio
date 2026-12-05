import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import VideoMixer from "../app/VideoMixer";
import type { MediaAsset } from "../app/MediaPreview";

function asset(kind: string, duration: number): MediaAsset {
  return { blob: new Blob([kind], { type: kind === "video" ? "video/mp4" : "audio/mpeg" }), url: `blob:${kind}`, label: kind, duration };
}

function checkbox(root: ReactTestInstance, text: string) {
  const label = root.findAllByType("label").find((item) => item.children.some((child) => typeof child === "string" && child.includes(text)));
  assert.ok(label, `Missing checkbox: ${text}`);
  return label.findByType("input");
}

function combineButton(root: ReactTestInstance) {
  return root.findByType("button");
}

async function render(t: TestContext, video: MediaAsset, music: MediaAsset | null, voice: MediaAsset | null) {
  const previous = Reflect.get(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  let renderer: ReactTestRenderer | undefined;
  await act(async () => { renderer = create(<VideoMixer video={video} music={music} voice={voice} />); });
  assert.ok(renderer);
  const view = renderer;
  t.after(async () => {
    await act(async () => { view.unmount(); });
    if (previous === undefined) Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
    else Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", previous);
  });
  return view;
}

test("mix UI requires trim consent and final review, is audible, and invalidates downloads when volume changes", async (t) => {
  const video = asset("video", 2);
  const music = asset("music", 3);
  const voice = asset("voice", 4);
  t.mock.method(globalThis, "fetch", async (_url: string | URL | Request, init?: RequestInit) => {
    assert.ok(init?.body instanceof FormData);
    assert.ok(init.body.get("video") instanceof Blob);
    assert.ok(init.body.get("music") instanceof Blob);
    assert.ok(init.body.get("voice") instanceof Blob);
    const settings: { trimVoice: boolean; ducking: boolean; musicVolume: number; voiceVolume: number } = JSON.parse(String(init.body.get("settings")));
    assert.equal(settings.trimVoice, true);
    assert.equal(settings.ducking, true);
    assert.equal(settings.musicVolume, 0.3);
    assert.equal(settings.voiceVolume, 1);
    return new Response(new Blob(["mp4 test fixture"], { type: "video/mp4" }));
  });
  const revoke = URL.revokeObjectURL.bind(URL);
  const revoked = t.mock.method(URL, "revokeObjectURL", (url: string) => revoke(url));
  const view = await render(t, video, music, voice);
  assert.equal(combineButton(view.root).props.disabled, true);
  await act(async () => { checkbox(view.root, "The voice-over is longer").props.onChange({ target: { checked: true } }); });
  assert.equal(combineButton(view.root).props.disabled, false);
  await act(async () => { await combineButton(view.root).props.onClick(); });
  const preview = view.root.findByType("video");
  assert.notEqual(preview.props.muted, true, "The final mix must be audible");
  assert.equal(view.root.findByType("a").props.href, undefined);
  await act(async () => { checkbox(view.root, "I reviewed this").props.onChange({ target: { checked: true } }); });
  const url: string = view.root.findByType("a").props.href;
  assert.ok(url.startsWith("blob:"));
  assert.equal(view.root.findByType("a").props.download, "product-video-with-audio.mp4");
  await act(async () => { view.root.findByProps({ id: "mix-music-volume" }).props.onChange({ target: { value: "20" } }); });
  assert.equal(view.root.findAllByType("video").length, 0);
  assert.equal(view.root.findAllByType("a").length, 0);
  assert.ok(revoked.mock.calls.some((call) => call.arguments[0] === url));
  assert.ok(!revoked.mock.calls.some((call) => [video.url, music.url, voice.url].includes(String(call.arguments[0]))), "Original media must not be revoked by mixing");
});

test("a source changed during export cannot produce a stale approved mix", async (t) => {
  const video = asset("video", 2);
  const voice = asset("voice", 0.5);
  let finish: ((response: Response) => void) | undefined;
  const response = new Promise<Response>((resolve) => { finish = resolve; });
  t.mock.method(globalThis, "fetch", async () => response);
  const view = await render(t, video, null, voice);
  let operation: Promise<void> | undefined;
  await act(async () => { operation = combineButton(view.root).props.onClick(); });
  assert.equal(combineButton(view.root).props.disabled, true);
  await act(async () => { view.update(<VideoMixer video={{ ...video, url: "blob:new-video" }} music={null} voice={voice} />); });
  assert.ok(finish);
  const resolve = finish;
  await act(async () => { resolve(new Response(new Blob(["mp4"], { type: "video/mp4" }))); await operation; });
  assert.equal(view.root.findAllByType("video").length, 0);
  assert.ok(view.root.findByProps({ role: "alert" }).children.some((child) => typeof child === "string" && child.includes("source or mix setting changed")));
});

test("mixing failures surface an error without showing a success preview or retrying", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => Response.json({ error: "Video mixing is busy. Please try again shortly." }, { status: 503 }));
  const view = await render(t, asset("video", 2), asset("music", 3), null);
  await act(async () => { await combineButton(view.root).props.onClick(); });
  assert.equal(view.root.findAllByType("video").length, 0);
  assert.ok(view.root.findByProps({ role: "alert" }).children.some((child) => typeof child === "string" && child.includes("mixing is busy")));
  assert.equal(fetch.mock.callCount(), 1);
});
