import { createHash, randomUUID } from "node:crypto";
import type { QueryResultRow } from "pg";

export type Platform = "facebook" | "instagram";
export type PostStatus = "scheduled" | "processing" | "published" | "failed" | "uncertain" | "cancelled";

export type ScheduleInput = {
  ownerId: string;
  requestKey: string;
  platform: Platform;
  accountId: string;
  caption: string;
  image: Uint8Array;
  scheduledAt: Date;
};

export type ScheduledPost = {
  id: string;
  owner_id: string;
  platform: Platform;
  account_id: string;
  caption: string;
  scheduled_at: Date;
  status: PostStatus;
  provider_post_id: string | null;
  error_message: string | null;
  created_at: Date;
};

export type ClaimedPost = ScheduledPost & {
  image: Uint8Array;
  attempt_id: string;
};

export type PublishResult =
  | { status: "published"; providerPostId: string }
  | { status: "failed"; message: string }
  | { status: "uncertain"; message: string };

export interface QueueStore {
  claimDue(now: Date): Promise<ClaimedPost | null>;
  finish(id: string, attemptId: string, result: PublishResult, now: Date): Promise<boolean>;
  markStaleUncertain(before: Date, now: Date): Promise<number>;
}

export interface SqlClient {
  query<Row extends QueryResultRow>(text: string, values: unknown[]): Promise<{ rows: Row[] }>;
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const publicFields = `id, owner_id, platform, account_id, caption, scheduled_at,
  status, provider_post_id, error_message, created_at`;

function validateInput(input: ScheduleInput) {
  if (typeof input.ownerId !== "string" || !input.ownerId.trim() || input.ownerId.length > 200 ||
      typeof input.accountId !== "string" || !input.accountId.trim() || input.accountId.length > 200 ||
      !uuid.test(input.requestKey) || !["facebook", "instagram"].includes(input.platform) ||
      typeof input.caption !== "string" || !input.caption.trim() || input.caption.length > 2200 ||
      !(input.scheduledAt instanceof Date) || !Number.isFinite(input.scheduledAt.getTime()) ||
      !(input.image instanceof Uint8Array) || input.image.length < 4 || input.image.length > 5 * 1024 * 1024 ||
      input.image[0] !== 0xff || input.image[1] !== 0xd8 ||
      input.image[input.image.length - 2] !== 0xff || input.image[input.image.length - 1] !== 0xd9) {
    throw new Error("Invalid scheduling details. Provide an account, caption, JPEG image and valid date.");
  }
}

function requestHash(input: ScheduleInput) {
  return createHash("sha256").update(JSON.stringify([
    input.ownerId, input.platform, input.accountId, input.caption, input.scheduledAt.toISOString(),
  ])).update(input.image).digest("hex");
}

export class PostgresQueue implements QueueStore {
  constructor(private readonly db: SqlClient) {}

  async schedule(input: ScheduleInput, now = new Date()): Promise<ScheduledPost> {
    validateInput(input);
    if (!Number.isFinite(now.getTime())) throw new Error("Invalid current time.");
    const fingerprint = requestHash(input);
    const findExisting = async () => {
      const existing = await this.db.query<ScheduledPost & { request_hash: string }>(
        `SELECT ${publicFields}, request_hash FROM scheduled_posts WHERE owner_id = $1 AND request_key = $2`,
        [input.ownerId, input.requestKey],
      );
      const post = existing.rows[0];
      if (!post) return null;
      if (post.request_hash !== fingerprint) {
        throw new Error("This scheduling request key was already used for a different post.");
      }
      return {
        id: post.id, owner_id: post.owner_id, platform: post.platform, account_id: post.account_id,
        caption: post.caption, scheduled_at: post.scheduled_at, status: post.status,
        provider_post_id: post.provider_post_id, error_message: post.error_message, created_at: post.created_at,
      };
    };
    const previous = await findExisting();
    if (previous) return previous;
    if (input.scheduledAt <= now) throw new Error("Choose a date and time in the future.");
    const inserted = await this.db.query<ScheduledPost>(
      `INSERT INTO scheduled_posts
       (id, owner_id, request_key, request_hash, platform, account_id, caption, image, scheduled_at, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'scheduled')
       ON CONFLICT (owner_id, request_key) DO NOTHING RETURNING ${publicFields}`,
      [randomUUID(), input.ownerId, input.requestKey, fingerprint, input.platform, input.accountId,
        input.caption, Buffer.from(input.image), input.scheduledAt],
    );
    if (inserted.rows[0]) return inserted.rows[0];
    const post = await findExisting();
    if (!post) throw new Error("The scheduling request could not be saved.");
    return post;
  }

  async list(ownerId: string): Promise<ScheduledPost[]> {
    if (!ownerId) throw new Error("An owner is required.");
    const result = await this.db.query<ScheduledPost>(
      `SELECT ${publicFields} FROM scheduled_posts WHERE owner_id = $1 ORDER BY created_at DESC, id DESC LIMIT 100`,
      [ownerId],
    );
    return result.rows;
  }

  async cancel(ownerId: string, postId: string, now = new Date()): Promise<boolean> {
    if (!ownerId || !uuid.test(postId)) throw new Error("A valid owner and post ID are required.");
    const result = await this.db.query(
      `UPDATE scheduled_posts SET status = 'cancelled', updated_at = $3
       WHERE owner_id = $1 AND id = $2 AND status = 'scheduled' RETURNING id`,
      [ownerId, postId, now],
    );
    return result.rows.length === 1;
  }

  async claimDue(now: Date): Promise<ClaimedPost | null> {
    const result = await this.db.query<ClaimedPost>(
      `WITH next_post AS (
         SELECT id FROM scheduled_posts
         WHERE status = 'scheduled' AND scheduled_at <= $1
         ORDER BY scheduled_at, id FOR UPDATE SKIP LOCKED LIMIT 1
       )
       UPDATE scheduled_posts AS post
       SET status = 'processing', attempt_id = $2, processing_at = $1, updated_at = $1
       FROM next_post WHERE post.id = next_post.id
       RETURNING post.id, post.owner_id, post.platform, post.account_id, post.caption, post.image,
         post.scheduled_at, post.status, post.provider_post_id, post.error_message, post.created_at, post.attempt_id`,
      [now, randomUUID()],
    );
    return result.rows[0] ?? null;
  }

  async finish(id: string, attemptId: string, result: PublishResult, now: Date): Promise<boolean> {
    const providerId = result.status === "published" ? result.providerPostId : null;
    const message = result.status === "published" ? null : result.message.slice(0, 500);
    const update = await this.db.query(
      `UPDATE scheduled_posts SET status = $3, provider_post_id = $4, error_message = $5, updated_at = $6
       WHERE id = $1 AND attempt_id = $2 AND status = 'processing' RETURNING id`,
      [id, attemptId, result.status, providerId, message, now],
    );
    return update.rows.length === 1;
  }

  async markStaleUncertain(before: Date, now: Date): Promise<number> {
    const result = await this.db.query(
      `UPDATE scheduled_posts SET status = 'uncertain',
       error_message = 'Publishing was interrupted. Check the social account before scheduling again.', updated_at = $2
       WHERE status = 'processing' AND processing_at < $1 RETURNING id`,
      [before, now],
    );
    return result.rows.length;
  }
}
