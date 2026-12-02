import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import type { QueryResultRow } from "pg";
import { PostgresQueue, type ScheduleInput, type SqlClient } from "../lib/scheduling/queue";
import { runQueue } from "../lib/scheduling/worker";

const now = new Date("2030-01-01T00:00:00Z");
const due = new Date("2030-01-01T01:00:00Z");
const later = new Date("2030-01-01T02:00:00Z");

async function setup() {
  const db = new PGlite();
  await db.exec(await readFile(new URL("../db/scheduling.sql", import.meta.url), "utf8"));
  const client: SqlClient = {
    async query<Row extends QueryResultRow>(text: string, values: unknown[]) {
      return db.query<Row>(text, values);
    },
  };
  return { db, queue: new PostgresQueue(client) };
}

function input(overrides: Partial<ScheduleInput> = {}): ScheduleInput {
  return {
    ownerId: "owner-1",
    requestKey: randomUUID(),
    platform: "instagram",
    accountId: "account-1",
    caption: "A reviewed caption",
    image: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
    scheduledAt: due,
    ...overrides,
  };
}

test("scheduling is idempotent and owner-scoped; cancellation only affects scheduled posts", async (t) => {
  const { db, queue } = await setup();
  t.after(() => db.close());
  const draft = input();
  const first = await queue.schedule(draft, now);
  const repeated = await queue.schedule(draft, now);
  assert.equal(first.id, repeated.id);
  assert.equal((await queue.schedule(draft, later)).id, first.id);
  await assert.rejects(() => queue.schedule({ ...draft, caption: "Different" }, now), /already used/);
  assert.deepEqual(await queue.list("another-owner"), []);
  assert.equal(await queue.cancel("another-owner", first.id, now), false);
  assert.equal(await queue.cancel(draft.ownerId, first.id, now), true);
  assert.equal(await queue.cancel(draft.ownerId, first.id, now), false);
  assert.equal((await queue.list(draft.ownerId))[0].status, "cancelled");
  assert.equal(await queue.claimDue(later), null);
});

test("overlapping workers do not publish the same post twice", async (t) => {
  const { db, queue } = await setup();
  t.after(() => db.close());
  await queue.schedule(input(), now);
  let calls = 0;
  const publisher = async () => {
    calls++;
    await new Promise((resolve) => setTimeout(resolve, 20));
    return { status: "published" as const, providerPostId: "meta-post" };
  };
  await Promise.all([
    runQueue(queue, publisher, { now: () => later }),
    runQueue(queue, publisher, { now: () => later }),
  ]);
  assert.equal(calls, 1);
  assert.equal((await queue.list("owner-1"))[0].status, "published");
});

test("validates the image and future date", async (t) => {
  const { db, queue } = await setup();
  t.after(() => db.close());
  await assert.rejects(() => queue.schedule(input({ scheduledAt: now }), now), /future/);
  await assert.rejects(() => queue.schedule(input({ image: new Uint8Array([1, 2, 3, 4]) }), now), /JPEG/);
  await assert.rejects(() => queue.schedule(input({ caption: " " }), now), /caption/);
});

test("only due posts are claimed; successful and explicitly failed outcomes are recorded", async (t) => {
  const { db, queue } = await setup();
  t.after(() => db.close());
  const success = await queue.schedule(input(), now);
  const failed = await queue.schedule(input({ platform: "facebook" }), now);
  const future = await queue.schedule(input({ scheduledAt: new Date("2030-01-02T00:00:00Z") }), now);
  const result = await runQueue(queue, async (post) =>
    post.id === success.id
      ? { status: "published", providerPostId: "meta-post-1" }
      : { status: "failed", message: "Permission denied." },
  { now: () => later });
  assert.deepEqual(result, { processed: 2, stale: 0, unresolved: 0 });
  const posts = await queue.list("owner-1");
  assert.equal(posts.find((post) => post.id === success.id)?.provider_post_id, "meta-post-1");
  assert.equal(posts.find((post) => post.id === failed.id)?.status, "failed");
  assert.equal(posts.find((post) => post.id === future.id)?.status, "scheduled");
  assert.equal(await queue.cancel("owner-1", success.id, later), false);
});

test("ambiguous failures and interrupted attempts are never automatically retried", async (t) => {
  const { db, queue } = await setup();
  t.after(() => db.close());
  const interrupted = await queue.schedule(input(), now);
  const claimed = await queue.claimDue(later);
  assert.equal(claimed?.id, interrupted.id);
  const failed = await queue.schedule(input(), now);
  let calls = 0;
  const afterTimeout = new Date(later.getTime() + 11 * 60 * 1000);
  const result = await runQueue(queue, async () => {
    calls++;
    throw new Error("Connection dropped after sending.");
  }, { now: () => afterTimeout });
  assert.deepEqual(result, { processed: 1, stale: 1, unresolved: 0 });
  const posts = await queue.list("owner-1");
  assert.equal(posts.find((post) => post.id === interrupted.id)?.status, "uncertain");
  assert.equal(posts.find((post) => post.id === failed.id)?.status, "uncertain");
  assert.equal(await queue.finish(interrupted.id, claimed!.attempt_id, { status: "published", providerPostId: "late" }, afterTimeout), false);
  await runQueue(queue, async () => { calls++; return { status: "published", providerPostId: "unexpected" }; }, { now: () => afterTimeout });
  assert.equal(calls, 1);
});
