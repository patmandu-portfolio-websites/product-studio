import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import * as dashboard from "../app/api/dashboard/route";
import * as connect from "../app/api/meta/connect/route";
import { isDashboardOverview, isDashboardPage } from "../lib/dashboard";
import { database } from "../lib/server/database";
import { tokenHash } from "../lib/server/auth";
import { encryptToken, tokenContext } from "../lib/server/meta";

test("dashboard isolates owners, paginates complete activity, retrieves outside posts and preserves unavailable insights", async (t) => {
  const previous = { ...process.env };
  const keys = ["DATABASE_URL", "APP_ORIGIN", "OWNER_EMAIL", "META_APP_ID", "META_APP_SECRET", "META_TOKEN_KEY"];
  const origin = "http://localhost:3000";
  process.env.APP_ORIGIN = origin;
  process.env.OWNER_EMAIL = "dashboard-owner@example.test";
  process.env.META_APP_ID = "123";
  process.env.META_APP_SECRET = "synthetic-app-secret";
  process.env.META_TOKEN_KEY = randomBytes(32).toString("base64url");
  const db = new PGlite();
  for (const file of ["accounts", "meta", "scheduling"]) await db.exec(await readFile(new URL(`../db/${file}.sql`, import.meta.url), "utf8"));
  const socket = new PGLiteSocketServer({ db, host: "127.0.0.1", port: 0, maxConnections: 5 });
  await socket.start();
  process.env.DATABASE_URL = `postgresql://postgres:postgres@${socket.getServerConn()}/postgres?sslmode=disable`;
  const pool = database();
  t.after(async () => {
    await pool.end(); await socket.stop(); await db.close();
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key]; else process.env[key] = previous[key];
    }
  });
  const owner = randomUUID(), other = randomUUID(), facebook = randomUUID(), instagram = randomUUID(), foreign = randomUUID();
  const token = randomBytes(32).toString("base64url");
  await pool.query("INSERT INTO studio_users (id,email,verified) VALUES ($1,$2,true),($3,'other@example.test',true)", [owner, process.env.OWNER_EMAIL, other]);
  await pool.query("INSERT INTO studio_sessions(token_hash,user_id,expires_at) VALUES ($1,$2,now()+interval '1 day')", [tokenHash(token), owner]);
  for (const [id, user, platform, external] of [
    [facebook, owner, "facebook", "111"], [instagram, owner, "instagram", "222"], [foreign, other, "facebook", "333"],
  ]) await pool.query(
    "INSERT INTO meta_connections(id,owner_id,platform,external_id,name,encrypted_token) VALUES ($1,$2,$3,$4,$5,$6)",
    [id, user, platform, external, `${platform} test`, encryptToken("synthetic-page-token", tokenContext(user, platform, external))],
  );
  const now = new Date(), since = new Date(now.getTime() - 30 * 86400000).toISOString(), until = now.toISOString();
  const range = { since, until };
  for (let index = 0; index < 106; index++) {
    await pool.query(`INSERT INTO scheduled_posts(id,owner_id,request_key,request_hash,platform,account_id,caption,image,scheduled_at,status)
      VALUES ($1,$2,$3,'synthetic','facebook',$4,$5,$6,$7,'scheduled')`,
    [randomUUID(), index === 105 ? other : owner, randomUUID(), index === 105 ? foreign : facebook,
      "Queued test post", Buffer.from([0xff, 0xd8, 0xff, 0xd9]), new Date(now.getTime() + 86400000)]);
  }
  function req(body: object, authenticated = true, requestOrigin = origin) {
    return new Request(`${origin}/api/dashboard`, {
      method: "POST", headers: { "Content-Type": "application/json", origin: requestOrigin,
        ...(authenticated ? { cookie: `studio_session=${token}` } : {}) }, body: JSON.stringify({ ...range, ...body }),
    });
  }
  let insightsFail = false, pageFail = false;
  const fetch = t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    assert.equal(url.hostname, "graph.facebook.com");
    assert.equal(new Headers(init?.headers).get("authorization"), "Bearer synthetic-page-token");
    assert.equal(url.searchParams.has("access_token"), false);
    if (url.pathname.endsWith("/published_posts")) {
      if (pageFail) return Response.json({ error: { message: "synthetic-page-token" } }, { status: 403 });
      assert.equal(url.searchParams.get("limit"), "10");
      assert.equal(url.searchParams.get("since"), String(Math.floor(Date.parse(since) / 1000)));
      assert.equal(url.searchParams.get("until"), String(Math.floor(Date.parse(until) / 1000)));
      const after = url.searchParams.get("after");
      if (after) assert.equal(after, "SECOND_PAGE");
      return Response.json({
        data: [{ id: after ? "111_555" : "111_444", message: "Posted outside Product Studio", created_time: now.toISOString(),
          permalink_url: "https://www.facebook.com/posts/444", reactions: { summary: { total_count: 0 } },
          comments: { summary: { total_count: 3 } } }],
        ...(after ? {} : { paging: { next: "https://graph.facebook.com/page?access_token=synthetic-page-token", cursors: { after: "SECOND_PAGE" } } }),
      });
    }
    if (url.pathname.endsWith("/media")) return Response.json({ data: [
      { id: "888", caption: "External reel", media_product_type: "REELS", timestamp: now.toISOString(), like_count: 4, comments_count: 1, permalink: "https://www.instagram.com/reel/test/" },
      { id: "999", timestamp: new Date(now.getTime() - 60 * 86400000).toISOString(), permalink: "javascript:alert(1)" },
    ] });
    assert.ok(url.pathname.endsWith("/insights"));
    const metrics = url.searchParams.get("metric");
    assert.equal(metrics?.includes("impressions"), false, "Do not request deprecated reach/impression metrics");
    if (insightsFail) return Response.json({ error: { message: "synthetic-page-token" } }, { status: 400 });
    return Response.json({ data: metrics?.split(",").map((name, index) => ({
      name, ...(index === 0 ? { total_value: { value: 12 } } : { values: [{ value: index === 1 ? 7 : 2 }] }),
    })) });
  });

  await t.test("auth, origin and input validation happen before provider access", async () => {
    assert.equal((await dashboard.POST(req({ action: "overview" }, false))).status, 401);
    assert.equal((await dashboard.POST(req({ action: "overview" }, true, "https://evil.test"))).status, 403);
    for (const body of [
      { action: "unknown" }, { action: "overview", since: "invalid" }, { action: "overview", offset: -1 },
      { action: "posts", accountId: facebook, cursor: "https://evil.test" },
      { action: "overview", until: new Date(now.getTime() + 86400000).toISOString() },
      { action: "overview", since: "2026-02-30T00:00:00.000Z" },
    ]) assert.equal((await dashboard.POST(req(body))).status, 400);
    assert.equal((await dashboard.POST(req({ action: "posts", accountId: foreign }))).status, 404);
    assert.equal(fetch.mock.callCount(), 0);
  });
  await t.test("all queued activity is counted and paginated, without another owner's records", async () => {
    const response = await dashboard.POST(req({ action: "overview" }));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    const result: unknown = await response.json();
    assert.ok(isDashboardOverview(result));
    assert.equal(result.accounts.length, 2);
    assert.equal(result.counts.scheduled, 105);
    assert.equal(result.activity.length, 100);
    assert.equal(result.nextOffset, 100);
    const next: unknown = await (await dashboard.POST(req({ action: "overview", offset: 100 }))).json();
    assert.ok(isDashboardOverview(next));
    assert.equal(next.counts.scheduled, 105);
    assert.equal(next.activity.length, 5);
    assert.equal(next.nextOffset, null);
    const filtered: unknown = await (await dashboard.POST(req({ action: "overview", accountId: instagram }))).json();
    assert.ok(isDashboardOverview(filtered));
    assert.equal(filtered.counts.scheduled, 0);
  });
  await t.test("outside posts, zero counts and current metrics survive safe cursor pagination", async () => {
    const response = await dashboard.POST(req({ action: "posts", accountId: facebook }));
    assert.equal(response.status, 200);
    const result: unknown = await response.json();
    assert.ok(isDashboardPage(result));
    assert.equal(result.posts[0].caption, "Posted outside Product Studio");
    assert.deepEqual(result.posts[0].metrics, { likes: 0, comments: 3, shares: null, views: 12, reach: 7 });
    assert.equal(result.nextCursor, "SECOND_PAGE");
    assert.ok(!JSON.stringify(result).includes("synthetic-page-token"));
    const second: unknown = await (await dashboard.POST(req({ action: "posts", accountId: facebook, cursor: result.nextCursor }))).json();
    assert.ok(isDashboardPage(second));
    assert.equal(second.posts[0].id, "111_555");
    assert.equal(second.nextCursor, null);
    const ig: unknown = await (await dashboard.POST(req({ action: "posts", accountId: instagram }))).json();
    assert.ok(isDashboardPage(ig));
    assert.equal(ig.posts.length, 1, "Locally enforce dates even if Meta ignores them");
    assert.equal(ig.posts[0].kind, "REELS");
    assert.equal(ig.posts[0].metrics.shares, 2);
  });
  await t.test("insights and account failures are explicit and never leak provider secrets", async () => {
    insightsFail = true;
    const response = await dashboard.POST(req({ action: "posts", accountId: instagram }));
    const result: unknown = await response.json();
    assert.ok(isDashboardPage(result));
    assert.equal(result.posts[0].metrics.likes, 4);
    assert.equal(result.posts[0].metrics.views, null);
    assert.match(result.posts[0].warning ?? "", /could not be loaded/);
    assert.ok(!JSON.stringify(result).includes("synthetic-page-token"));
    pageFail = true;
    const failure = await dashboard.POST(req({ action: "posts", accountId: facebook }));
    assert.equal(failure.status, 502);
    assert.ok(!(await failure.text()).includes("synthetic-page-token"));
    insightsFail = false; pageFail = false;
  });
  await t.test("insights permissions are opt-in and owner requests are rate limited", async () => {
    for (const insights of [false, true]) {
      const response = await connect.POST(req({ insights }));
      const result: { url: string } = await response.json();
      const url = new URL(result.url);
      assert.equal(url.searchParams.get("scope")?.includes("read_insights"), insights);
      assert.equal(url.searchParams.get("scope")?.includes("instagram_manage_insights"), insights);
      assert.equal(url.searchParams.get("auth_type"), insights ? "rerequest" : null);
    }
    await pool.query("UPDATE studio_auth_limits SET count=120 WHERE action=$1", [`dashboard:${owner}`]);
    const before = fetch.mock.callCount();
    assert.equal((await dashboard.POST(req({ action: "posts", accountId: facebook }))).status, 429);
    assert.equal(fetch.mock.callCount(), before);
  });
});
