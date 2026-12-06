export type DashboardAccount = { id: string; name: string; platform: "facebook" | "instagram" };
export const postStatuses = ["scheduled", "processing", "published", "failed", "uncertain", "cancelled"] as const;
export type DashboardStatus = typeof postStatuses[number];
export type DashboardCounts = Record<DashboardStatus, number>;
export type DashboardPost = {
  id: string;
  accountId: string;
  platform: DashboardAccount["platform"];
  caption: string;
  publishedAt: string;
  permalink: string | null;
  kind: string;
  metrics: { likes: number | null; comments: number | null; shares: number | null; views: number | null; reach: number | null };
  warning: string | null;
};
export type DashboardActivity = {
  id: string; accountId: string; platform: DashboardAccount["platform"];
  caption: string; scheduledAt: string; status: DashboardStatus;
  providerPostId: string | null; error: string | null;
};
export type DashboardOverview = {
  accounts: DashboardAccount[]; counts: DashboardCounts;
  activity: DashboardActivity[]; nextOffset: number | null;
};
export type DashboardPage = { posts: DashboardPost[]; nextCursor: string | null; fetchedAt: string };

export function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function nullableText(value: unknown) { return value === null || typeof value === "string"; }
function dateText(value: unknown) { return typeof value === "string" && Number.isFinite(Date.parse(value)); }
function count(value: unknown) { return typeof value === "number" && Number.isSafeInteger(value) && value >= 0; }
function platform(value: unknown) { return value === "facebook" || value === "instagram"; }

export function isDashboardOverview(value: unknown): value is DashboardOverview {
  return isRecord(value) && Array.isArray(value.accounts) && value.accounts.every((a) =>
    isRecord(a) && typeof a.id === "string" && typeof a.name === "string" && platform(a.platform)) &&
    isRecord(value.counts) && postStatuses.every((status) => isRecord(value.counts) && count(value.counts[status])) &&
    (value.nextOffset === null || count(value.nextOffset)) &&
    Array.isArray(value.activity) && value.activity.every((p) =>
      isRecord(p) && typeof p.id === "string" && typeof p.accountId === "string" && platform(p.platform) &&
      typeof p.caption === "string" && dateText(p.scheduledAt) &&
      postStatuses.some((status) => status === p.status) && nullableText(p.providerPostId) && nullableText(p.error));
}
export function isDashboardPage(value: unknown): value is DashboardPage {
  return isRecord(value) && nullableText(value.nextCursor) && dateText(value.fetchedAt) &&
    Array.isArray(value.posts) && value.posts.every((p) =>
      isRecord(p) && typeof p.id === "string" && typeof p.accountId === "string" && platform(p.platform) &&
      typeof p.caption === "string" && dateText(p.publishedAt) && nullableText(p.permalink) &&
      typeof p.kind === "string" && nullableText(p.warning) && isRecord(p.metrics) &&
      ["likes", "comments", "shares", "views", "reach"].every((key) =>
        isRecord(p.metrics) && (p.metrics[key] === null || count(p.metrics[key]))));
}

export function mergeDashboardPosts(existing: DashboardPost[], incoming: DashboardPost[]) {
  return [...new Map([...existing, ...incoming].map((post) => [`${post.accountId}:${post.id}`, post])).values()];
}

export function metricTotal(posts: DashboardPost[], metric: keyof DashboardPost["metrics"]) {
  const values = posts.map((post) => post.metrics[metric]).filter((value): value is number => value !== null);
  return { value: values.length ? values.reduce((sum, value) => sum + value, 0) : null, available: values.length };
}

export function publicationEngagement(posts: DashboardPost[]) {
  const dates = new Map<string, DashboardPost[]>();
  for (const post of posts) {
    const date = new Date(post.publishedAt).toISOString().slice(0, 10);
    const group = dates.get(date) ?? [];
    group.push(post);
    dates.set(date, group);
  }
  return [...dates].sort(([a], [b]) => a.localeCompare(b)).map(([date, group]) => ({
    date, posts: group.length,
    likes: metricTotal(group, "likes"), comments: metricTotal(group, "comments"), shares: metricTotal(group, "shares"),
  }));
}
