import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import sharp from "sharp";
import { POST } from "../app/api/product-image/route";

function configure(t: TestContext) {
  const previous = { ...process.env };
  process.env.OPENAI_API_KEY = "image-test-key";
  process.env.AUTH_ENABLED = "false";
  process.env.APP_ORIGIN = "http://localhost:3000";
  delete process.env.OPENAI_IMAGE_MODEL;
  t.after(() => {
    for (const key of ["OPENAI_API_KEY", "AUTH_ENABLED", "APP_ORIGIN", "OPENAI_IMAGE_MODEL"]) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  });
}

function request(body: object, origin = "http://localhost:3000") {
  return new Request("http://localhost:3000/api/product-image", {
    method: "POST", headers: { origin, "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
}

test("image generation uses separate generation and reference-edit endpoints and returns usable JPEGs", async (t) => {
  configure(t);
  const image = await sharp({ create: { width: 1024, height: 1024, channels: 3, background: "#ffffff" } }).jpeg().toBuffer();
  const reference = `data:image/jpeg;base64,${image.toString("base64")}`;
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  t.mock.method(globalThis, "fetch", async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), body: JSON.parse(String(init?.body)) });
    return Response.json({ data: [{ b64_json: image.toString("base64") }] });
  });
  for (const photo of ["", reference]) {
    const response = await POST(request({ prompt: "A community garden workshop scene", image: photo }));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    const result: { image: string } = await response.json();
    assert.match(result.image, /^data:image\/jpeg;base64,/);
    const info = await sharp(Buffer.from(result.image.split(",")[1], "base64")).metadata();
    assert.equal(info.width, 1024);
    assert.equal(info.height, 1024);
    assert.equal(info.format, "jpeg");
  }
  assert.equal(calls[0].url, "https://api.openai.com/v1/images/generations");
  assert.equal(calls[1].url, "https://api.openai.com/v1/images/edits");
  assert.equal(calls[0].body.images, undefined);
  assert.deepEqual(calls[1].body.images, [{ image_url: reference }]);
  assert.equal(calls[0].body.prompt, "A community garden workshop scene");
  assert.equal(typeof calls[1].body.prompt, "string");
  assert.match(String(calls[1].body.prompt), /social post.*supplied reference photo/);
  assert.match(String(calls[1].body.prompt), /Match the depicted subjects, shapes, colors and existing text/);
  assert.match(String(calls[1].body.prompt), /do not assume the subject is a product/);
  assert.match(String(calls[1].body.prompt), /Do not add unrequested claims or endorsement text/);
  assert.ok(String(calls[1].body.prompt).endsWith("A community garden workshop scene"));
});

test("image requests reject untrusted origins, missing sessions, invalid photos and oversized prompts before calling OpenAI", async (t) => {
  configure(t);
  const fetch = t.mock.method(globalThis, "fetch", async () => { throw new Error("Must not call OpenAI."); });
  assert.equal((await POST(request({ prompt: "Scene", image: "" }, "https://evil.test"))).status, 403);
  process.env.AUTH_ENABLED = "true";
  assert.equal((await POST(request({ prompt: "Scene", image: "" }))).status, 401);
  process.env.AUTH_ENABLED = "false";
  for (const body of [
    { prompt: "", image: "" },
    { prompt: "a".repeat(2001), image: "" },
    { prompt: "Scene", image: "https://example.test/photo.jpg" },
    { prompt: "Scene", image: "data:image/jpeg;base64,bm90LWEtcGhvdG8=" },
  ]) assert.equal((await POST(request(body))).status, 400);
  assert.equal(fetch.mock.callCount(), 0);
});

test("image provider errors and invalid output are explicit and never automatically retried", async (t) => {
  configure(t);
  t.mock.method(console, "error", () => {});
  const results = [
    new Response(null, { status: 429 }),
    Response.json({ data: [] }),
    Response.json({ data: [{ b64_json: "bm90LWEtcGhvdG8=" }] }),
  ];
  const fetch = t.mock.method(globalThis, "fetch", async () => {
    const response = results.shift();
    if (!response) throw new Error("Unexpected retry.");
    return response;
  });
  for (let i = 0; i < 3; i++) {
    const response = await POST(request({ prompt: "Scene", image: "" }));
    assert.equal(response.status, 502);
    const result: { error: string } = await response.json();
    assert.ok(result.error);
    assert.ok(!result.error.includes("image-test-key"));
  }
  assert.equal(fetch.mock.callCount(), 3);
});
