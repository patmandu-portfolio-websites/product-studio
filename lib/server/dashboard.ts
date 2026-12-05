import type { DashboardAccount, DashboardActivity, DashboardCounts, DashboardPage, DashboardPost } from "../dashboard";
import { isRecord, postStatuses } from "../dashboard";
import type { SqlClient, ScheduledPost } from "../scheduling/queue";
import { HttpError } from "./http";
import { decryptToken, graphGet, tokenContext } from "./meta";

export type DashboardRange = { since: string; until: string; accountId: string | null };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function dashboardRange(body: Record<string, unknown>, now = Date.now()): DashboardRange {
  if (typeof body.since !== "string" || typeof body.until !== "string" ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(body.since) ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(body.until) ||
    !Number.isFinite(Date.parse(body.since)) || !Number.isFinite(Date.parse(body.until)) ||
    new Date(body.since).toISOString() !== body.since || new Date(body.until).toISOString() !== body.until ||
    Date.parse(body.since) < 0 || Date.parse(body.since) >= Date.parse(body.until) ||
    Date.parse(body.until) > now + 60000 ||
    (body.accountId !== undefined && body.accountId !== null &&
      (typeof body.accountId !== "string" || !uuid.test(body.accountId)))) {
    throw new HttpError(400, "Choose a valid reporting period and account.");
  }
  return { since: body.since, until: body.until, accountId: typeof body.accountId === "string" ? body.accountId : null };
}

export async function dashboardOverview(db: SqlClient, owner: string, range: DashboardRange, offset: number) {
  const values = [owner, range.since, range.until, range.accountId];
  const where = `owner_id = $1 AND ($4::text IS NULL OR account_id = $4)
    AND ((scheduled_at >= $2 AND scheduled_at <= $3) OR status IN ('scheduled', 'processing'))`;
  const [accounts, totals, activity] = await Promise.all([
    db.query<DashboardAccount>("SELECT id, name, platform FROM meta_connections WHERE owner_id = $1 ORDER BY name, platform", [owner]),
    db.query<{ status: string; count: number }>(
      `SELECT status, count(*)::int AS count FROM scheduled_posts WHERE ${where} GROUP BY status`, values),
    db.query<ScheduledPost>(
      `SELECT id, account_id, platform, caption, scheduled_at, status, provider_post_id, error_message
       FROM scheduled_posts WHERE ${where} ORDER BY scheduled_at DESC, id DESC LIMIT 101 OFFSET $5`, [...values, offset]),
  ]);
  const counts: DashboardCounts = { scheduled: 0, processing: 0, published: 0, failed: 0, uncertain: 0, cancelled: 0 };
  for (const row of totals.rows) {
    const status = postStatuses.find((status) => status === row.status);
    if (!status) throw new Error("Invalid scheduling status.");
    counts[status] = row.count;
  }
  const items: DashboardActivity[] = activity.rows.slice(0, 100).map((p) => ({
    id: p.id, accountId: p.account_id, platform: p.platform, caption: p.caption,
    scheduledAt: p.scheduled_at.toISOString(), status: p.status,
    providerPostId: p.provider_post_id, error: p.error_message,
  }));
  return { accounts: accounts.rows, counts, activity: items, nextOffset: activity.rows.length > 100 ? offset + 100 : null };
}

function numeric(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}
function summary(value: unknown) {
  return isRecord(value) && isRecord(value.summary) ? numeric(value.summary.total_count) : null;
}
function permalink(value: unknown): string | null {
  if (typeof value !== "string") return null;
  let url: URL;
  try { url = new URL(value); } catch { return null; }
  if (url.protocol !== "https:" || url.username || url.password || url.port ||
    !["facebook.com", "www.facebook.com", "instagram.com", "www.instagram.com"].includes(url.hostname) ||
    url.searchParams.has("access_token")) return null;
  return url.href;
}
function insightValues(value: unknown): Record<string, number | null> {
  if (!isRecord(value) || !Array.isArray(value.data)) throw new Error("Invalid Meta statistics response.");
  const result: Record<string, number | null> = {};
  for (const item of value.data) {
    if (!isRecord(item) || typeof item.name !== "string") throw new Error("Invalid Meta metric.");
    const first = Array.isArray(item.values) && item.values.length === 1 && isRecord(item.values[0]) ? item.values[0].value : null;
    result[item.name] = numeric(isRecord(item.total_value) ? item.total_value.value : first);
  }
  return result;
}

type Connection = DashboardAccount & { external_id: string; encrypted_token: string };
export async function dashboardPosts(db: SqlClient, owner: string, range: DashboardRange, cursor: string | null): Promise<DashboardPage> {
  if (!range.accountId) throw new HttpError(400, "Choose a connected account.");
  const account = (await db.query<Connection>(
    "SELECT id, platform, name, external_id, encrypted_token FROM meta_connections WHERE owner_id = $1 AND id = $2",
    [owner, range.accountId],
  )).rows[0];
  if (!account) throw new HttpError(404, "Connected account not found.");
  if (!/^\d+$/.test(account.external_id)) throw new Error("Invalid stored Meta account.");
  const token = decryptToken(account.encrypted_token, tokenContext(owner, account.platform, account.external_id));
  const facebook = account.platform === "facebook";
  const params: Record<string, string> = {
    fields: facebook ? "id,message,created_time,permalink_url,reactions.limit(0).summary(true),comments.limit(0).summary(true),shares"
      : "id,caption,timestamp,permalink,media_type,media_product_type,like_count,comments_count",
    limit: "10", since: String(Math.floor(Date.parse(range.since) / 1000)),
    until: String(Math.floor(Date.parse(range.until) / 1000)),
  };
  if (cursor) params.after = cursor;
  let response: unknown;
  try { response = await graphGet(`${account.external_id}/${facebook ? "published_posts" : "media"}`, params, token); }
  catch (error) {
    console.warn("Dashboard post retrieval failed:", error instanceof Error ? error.name : "UnknownError");
    throw new HttpError(502, "Meta posts could not be loaded. Check account access and permissions, reconnect if needed, then refresh.");
  }
  if (!isRecord(response) || !Array.isArray(response.data) || response.data.length > 10) throw new Error("Invalid Meta post response.");
  const posts: DashboardPost[] = [];
  for (const item of response.data) {
    if (!isRecord(item) || typeof item.id !== "string" || !/^\d+(?:_\d+)?$/.test(item.id)) throw new Error("Invalid Meta post.");
    const date = facebook ? item.created_time : item.timestamp;
    if (typeof date !== "string" || !Number.isFinite(Date.parse(date))) throw new Error("Invalid Meta publication date.");
    // Filter locally too: Instagram edges can ignore time-range parameters.
    if (Date.parse(date) < Date.parse(range.since) || Date.parse(date) > Date.parse(range.until)) continue;
    const shares = facebook && isRecord(item.shares) ? numeric(item.shares.count) : null;
    const caption = facebook ? item.message : item.caption;
    posts.push({
      id: item.id, accountId: account.id, platform: account.platform,
      caption: typeof caption === "string" ? caption : "", publishedAt: new Date(date).toISOString(),
      permalink: permalink(facebook ? item.permalink_url : item.permalink),
      kind: facebook ? "Facebook post" : typeof item.media_product_type === "string" ? item.media_product_type : "Instagram post",
      metrics: { likes: facebook ? summary(item.reactions) : numeric(item.like_count),
        comments: facebook ? summary(item.comments) : numeric(item.comments_count), shares, views: null, reach: null },
      warning: null,
    });
  }
  // Small groups bound concurrent provider calls without one failed insight hiding the post.
  for (let index = 0; index < posts.length; index += 5) {
    await Promise.all(posts.slice(index, index + 5).map(async (post) => {
      try {
        const metrics = insightValues(await graphGet(`${post.id}/insights`, {
          metric: facebook ? "post_media_view,post_total_media_view_unique" : "views,reach,shares",
        }, token));
        post.metrics.views = metrics[facebook ? "post_media_view" : "views"] ?? null;
        post.metrics.reach = metrics[facebook ? "post_total_media_view_unique" : "reach"] ?? null;
        if (!facebook) post.metrics.shares = metrics.shares ?? null;
        if (Object.values(post.metrics).some((value) => value === null)) {
          post.warning = "Meta did not provide every statistic. Missing values are unavailable, not zero.";
        }
      } catch (error) {
        console.warn("Dashboard statistics retrieval failed:", error instanceof Error ? error.name : "UnknownError");
        post.warning = "Statistics could not be loaded. Enable insights permissions, check Meta access, or refresh later. Available public counts are retained.";
      }
    }));
  }
  let nextCursor: string | null = null;
  if (isRecord(response.paging) && typeof response.paging.next === "string") {
    if (!isRecord(response.paging.cursors) || typeof response.paging.cursors.after !== "string" ||
      !/^[A-Za-z0-9_+/=.-]{1,4096}$/.test(response.paging.cursors.after) || response.paging.cursors.after === cursor) {
      throw new Error("Invalid Meta pagination cursor.");
    }
    nextCursor = response.paging.cursors.after;
  }
  return { posts, nextCursor, fetchedAt: new Date().toISOString() };
}
