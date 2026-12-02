import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import sharp from "sharp";
import * as auth from "../app/api/auth/[action]/route";
import * as accounts from "../app/api/meta/accounts/route";
import * as connect from "../app/api/meta/connect/route";
import * as callback from "../app/api/meta/callback/route";
import * as media from "../app/api/meta/media/route";
import * as schedule from "../app/api/scheduled-posts/route";
import * as cron from "../app/api/cron/publish/route";
import { database } from "../lib/server/database";

test("owner can verify, connect, schedule, publish and reset with mocked providers", async (t) => {
  const db = new PGlite();
  for (const file of ["accounts.sql", "scheduling.sql", "meta.sql"]) {
    await db.exec(await readFile(new URL(`../db/${file}`, import.meta.url), "utf8"));
  }
  const socket = new PGLiteSocketServer({ db, host: "127.0.0.1", port: 0, maxConnections: 5 });
  await socket.start();
  process.env.DATABASE_URL = `postgresql://postgres:postgres@${socket.getServerConn()}/postgres?sslmode=disable`;
  process.env.APP_ORIGIN = "http://localhost:3000";
  process.env.OWNER_EMAIL = "owner@example.test";
  process.env.BREVO_API_KEY = "test-key";
  process.env.BREVO_SENDER_EMAIL = "sender@example.test";
  process.env.META_APP_ID = "123";
  process.env.META_APP_SECRET = "test-secret";
  process.env.META_TOKEN_KEY = randomBytes(32).toString("base64url");
  process.env.META_MEDIA_KEY = randomBytes(32).toString("base64url");
  process.env.CRON_SECRET = "test-secret-with-at-least-thirty-two-bytes";
  t.after(async () => { await database().end(); await socket.stop(); await db.close(); });

  const emails: string[] = [];
  let fetchedImages = 0;
  let emailStatus = 200;
  const validPage = {
    id: "12345", name: "Test Page", access_token: "mock-page-token", tasks: ["CREATE_CONTENT"],
    instagram_business_account: { id: "54321" },
  };
  let pageResults: unknown[] = [validPage];
  const mockFetch = t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    if (url.hostname === "api.brevo.com") {
      if (emailStatus !== 200) return new Response(null, { status: emailStatus });
      const body: unknown = JSON.parse(String(init?.body));
      assert.ok(body && typeof body === "object" && "textContent" in body && typeof body.textContent === "string");
      emails.push(body.textContent);
      return Response.json({ messageId: "test-mail" });
    }
    assert.equal(url.hostname, "graph.facebook.com");
    if (url.pathname.endsWith("/oauth/access_token")) return Response.json({ access_token: "mock-user-token" });
    if (url.pathname.endsWith("/me/accounts")) return Response.json({ data: pageResults });
    if (url.pathname.endsWith("/me/permissions")) return Response.json({ data: [
      { permission: "pages_show_list", status: "granted" },
      { permission: "pages_read_engagement", status: "declined" },
    ] });
    if (url.pathname.endsWith("/12345/photos") || url.pathname.endsWith("/54321/media")) {
      const body = new URLSearchParams(String(init?.body));
      const link = body.get("url") || body.get("image_url");
      assert.ok(link);
      assert.equal(body.get(url.pathname.endsWith("/photos") ? "message" : "caption"), "Reviewed caption");
      const image = await media.GET(new Request(link));
      assert.equal(image.status, 200);
      assert.equal(image.headers.get("content-type"), "image/jpeg");
      fetchedImages++;
      return Response.json(url.pathname.endsWith("/photos") ? { post_id: "facebook-post" } : { id: "777" });
    }
    if (url.pathname.endsWith("/777")) return Response.json({ status_code: "FINISHED" });
    if (url.pathname.endsWith("/54321/media_publish")) return Response.json({ id: "instagram-post" });
    throw new Error(`Unexpected mocked request: ${url.pathname}`);
  });
  t.after(() => mockFetch.mock.restore());

  const ctx = (action: string) => ({ params: Promise.resolve({ action }) });
  const req = (path: string, method: string, body?: object, cookie?: string, origin = "http://localhost:3000") =>
    new Request(`http://localhost:3000${path}`, {
      method,
      headers: { origin, ...(body ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });

  assert.equal((await accounts.GET(req("/api/meta/accounts", "GET"))).status, 401);
  assert.equal((await auth.POST(req("/api/auth/register", "POST", { email: "owner@example.test" }, undefined, "https://evil.test"), ctx("register"))).status, 403);
  assert.equal((await auth.POST(req("/api/auth/register", "POST", { email: "other@example.test" }), ctx("register"))).status, 200);
  assert.equal(emails.length, 0);
  const logged: unknown[][] = [];
  const log = t.mock.method(console, "error", (...args: unknown[]) => { logged.push(args); });
  try {
    emailStatus = 401;
    assert.equal((await auth.POST(req("/api/auth/register", "POST", { email: "owner@example.test" }), ctx("register"))).status, 503);
    assert.ok(logged.some((entry) => entry[0] === "Account request failed during:" && entry[1] === "sending verification email"));
    assert.ok(logged.some((entry) => entry[0] === "Brevo transactional email request failed with HTTP status:" && entry[1] === 401));
    assert.ok(!JSON.stringify(logged).includes("test-key"));
    assert.ok(!JSON.stringify(logged).includes("owner@example.test"));
  } finally {
    emailStatus = 200;
    log.mock.restore();
  }
  assert.equal((await auth.POST(req("/api/auth/register", "POST", { email: "owner@example.test" }), ctx("register"))).status, 200);
  const verifyToken = /token=([A-Za-z0-9_-]+)/.exec(emails[0])?.[1];
  assert.ok(verifyToken);
  const password = "a strong test passphrase";
  assert.equal((await auth.POST(req("/api/auth/verify", "POST", { token: verifyToken, password }), ctx("verify"))).status, 200);
  assert.equal((await auth.POST(req("/api/auth/verify", "POST", { token: verifyToken, password }), ctx("verify"))).status, 400);
  const login = await auth.POST(req("/api/auth/login", "POST", { email: "owner@example.test", password }), ctx("login"));
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie")?.split(";")[0];
  assert.ok(cookie);

  const warnings: unknown[][] = [];
  const warn = t.mock.method(console, "warn", (...args: unknown[]) => { warnings.push(args); });
  try {
    for (const result of [[], [{ ...validPage, tasks: ["ANALYZE"] }]]) {
      pageResults = result;
      const start = await connect.POST(req("/api/meta/connect", "POST", {}, cookie));
      const startJson: { url: string } = await start.json();
      const pendingState = new URL(startJson.url).searchParams.get("state");
      assert.ok(pendingState);
      const response = await callback.GET(req(`/api/meta/callback?state=${pendingState}&code=mock-code`, "GET", undefined, cookie));
      assert.match(response.headers.get("location") || "", /meta=no-pages/);
    }
    assert.deepEqual(warnings.filter((entry) => entry[0] === "Meta Page discovery found no publishable Pages:").map((entry) => entry[1]), [
      { returned: 0, withTasks: 0, withContentTask: 0, withToken: 0 },
      { returned: 1, withTasks: 1, withContentTask: 0, withToken: 1 },
    ]);
    assert.ok(warnings.some((entry) => entry[0] === "Meta Page permission status:" &&
      entry[1] === "pages_show_list: granted, pages_read_engagement: not granted, pages_manage_posts: not granted"));
    assert.ok(!JSON.stringify(warnings).includes("mock-page-token"));
    assert.ok(!JSON.stringify(warnings).includes("Test Page"));
  } finally {
    pageResults = [validPage];
    warn.mock.restore();
  }

  const connectResult = await connect.POST(req("/api/meta/connect", "POST", {}, cookie));
  assert.equal(connectResult.status, 200);
  const connectJson: { url: string } = await connectResult.json();
  const state = new URL(connectJson.url).searchParams.get("state");
  assert.ok(state);
  const callbackUrl = `/api/meta/callback?state=${state}&code=mock-code`;
  assert.match((await callback.GET(req(callbackUrl, "GET", undefined, cookie))).headers.get("location") || "", /meta=connected/);
  assert.match((await callback.GET(req(callbackUrl, "GET", undefined, cookie))).headers.get("location") || "", /meta=error/);
  const accountResponse = await accounts.GET(req("/api/meta/accounts", "GET", undefined, cookie));
  const accountJson: { accounts: { id: string; platform: string }[] } = await accountResponse.json();
  assert.deepEqual(accountJson.accounts.map((account) => account.platform).sort(), ["facebook", "instagram"]);
  const stored = await database().query<{ encrypted_token: string }>("SELECT encrypted_token FROM meta_connections");
  assert.equal(stored.rows.length, 2);
  assert.ok(stored.rows.every((row) => !row.encrypted_token.includes("mock-page-token")));

  const image = await sharp({ create: { width: 400, height: 400, channels: 3, background: "#ffffff" } }).png().toBuffer();
  const data = `data:image/png;base64,${image.toString("base64")}`;
  const future = new Date(Date.now() + 120000).toISOString();
  const bodies = accountJson.accounts.map((account) => ({
    accountId: account.id, requestKey: randomUUID(), caption: "Reviewed caption", image: data, scheduledAt: future, approved: true,
  }));
  for (const body of bodies) {
    assert.equal((await schedule.POST(req("/api/scheduled-posts", "POST", { ...body, approved: false }, cookie))).status, 400);
    assert.equal((await schedule.POST(req("/api/scheduled-posts", "POST", body, cookie))).status, 200);
  }
  assert.equal((await schedule.POST(req("/api/scheduled-posts", "POST", bodies[0], cookie))).status, 200);
  await database().query("UPDATE scheduled_posts SET scheduled_at = now() - interval '1 minute'");
  assert.equal((await cron.POST(req("/api/cron/publish", "POST"))).status, 401);
  for (let i = 0; i < 2; i++) {
    const run = await cron.POST(new Request("http://localhost:3000/api/cron/publish", {
      method: "POST", headers: { authorization: `Bearer ${process.env.CRON_SECRET}` },
    }));
    assert.equal(run.status, 200);
  }
  assert.equal(fetchedImages, 2);
  const list = await schedule.GET(req("/api/scheduled-posts", "GET", undefined, cookie));
  const listJson: { posts: { status: string; provider_post_id: string }[] } = await list.json();
  assert.equal(listJson.posts.length, 2);
  assert.ok(listJson.posts.every((post) => post.status === "published" && post.provider_post_id));

  assert.equal((await auth.POST(req("/api/auth/forgot", "POST", { email: "owner@example.test" }), ctx("forgot"))).status, 200);
  const resetToken = /token=([A-Za-z0-9_-]+)/.exec(emails[1])?.[1];
  assert.ok(resetToken);
  const pool = database();
  const originalQuery = pool.query;
  let releaseLogin!: () => void;
  let loginRead!: () => void;
  const loginPaused = new Promise<void>((resolve) => { loginRead = resolve; });
  const continueLogin = new Promise<void>((resolve) => { releaseLogin = resolve; });
  Object.defineProperty(pool, "query", {
    configurable: true, writable: true,
    value: async (...args: unknown[]) => {
      const result: unknown = await Reflect.apply(originalQuery, pool, args);
      if (typeof args[0] === "string" && args[0].startsWith("SELECT id, email, password_hash")) {
        loginRead();
        await continueLogin;
      }
      return result;
    },
  });
  try {
    const oldLogin = auth.POST(req("/api/auth/login", "POST", { email: "owner@example.test", password }), ctx("login"));
    await loginPaused;
    assert.equal((await auth.POST(req("/api/auth/reset", "POST", { token: resetToken, password: "a different secure passphrase" }), ctx("reset"))).status, 200);
    releaseLogin();
    assert.equal((await oldLogin).status, 401);
  } finally {
    releaseLogin();
    Object.defineProperty(pool, "query", { configurable: true, writable: true, value: originalQuery });
  }
  assert.equal((await accounts.GET(req("/api/meta/accounts", "GET", undefined, cookie))).status, 401);
});
