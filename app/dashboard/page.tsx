"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { isDashboardOverview, isDashboardPage, isRecord, mergeDashboardPosts, metricTotal, postStatuses,
  type DashboardAccount, type DashboardOverview, type DashboardPage, type DashboardPost } from "@/lib/dashboard";
import DashboardCharts from "./DashboardCharts";

class DashboardRequestError extends Error {
  constructor(message: string, public status: number) { super(message); }
}
async function request(url: string, signal?: AbortSignal, body?: object): Promise<unknown> {
  const response = await fetch(url, {
    method: body ? "POST" : "GET", cache: "no-store", signal,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const value: unknown = await response.json();
  if (!response.ok) throw new DashboardRequestError(isRecord(value) && typeof value.error === "string" ? value.error : "Dashboard request failed.", response.status);
  return value;
}
function failureMessage(error: unknown) { return error instanceof Error ? error.message : "Could not load dashboard data."; }
function formatted(value: number | null) { return value === null ? "Unavailable" : value.toLocaleString(); }
type Source = DashboardPage & { error: string };

function DashboardReport({ period, accountId, onAccounts, onExpired }: {
  period: string; accountId: string; onAccounts: (accounts: DashboardAccount[]) => void; onExpired: () => void;
}) {
  const [range] = useState(() => {
    const now = Date.now();
    return { since: period === "all" ? new Date(0).toISOString() : new Date(now - Number(period) * 86400000).toISOString(),
      until: new Date(now).toISOString(), accountId: accountId || null };
  });
  const [overview, setOverview] = useState<DashboardOverview | null>(null);
  const [sources, setSources] = useState<Record<string, Source>>({});
  const [busy, setBusy] = useState(true);
  const [loadingMore, setLoadingMore] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const result = await request("/api/dashboard", controller.signal, { action: "overview", ...range });
        if (!isDashboardOverview(result)) throw new Error("The server returned invalid dashboard details.");
        if (controller.signal.aborted) return;
        setOverview(result);
        onAccounts(result.accounts);
        const accounts = result.accounts.filter((account) => !accountId || account.id === accountId);
        for (const account of accounts) {
          try {
            const page = await request("/api/dashboard", controller.signal, { action: "posts", ...range, accountId: account.id });
            if (!isDashboardPage(page)) throw new Error("The server returned invalid post statistics.");
            if (controller.signal.aborted) return;
            setSources((current) => ({ ...current, [account.id]: { ...page, error: "" } }));
          } catch (failure) {
            if (controller.signal.aborted) return;
            if (failure instanceof DashboardRequestError && failure.status === 401) { onExpired(); return; }
            setSources((current) => ({ ...current, [account.id]: { posts: [], nextCursor: null, fetchedAt: "", error: failureMessage(failure) } }));
          }
        }
      } catch (failure) {
        if (controller.signal.aborted) return;
        if (failure instanceof DashboardRequestError && failure.status === 401) { onExpired(); return; }
        setError(failureMessage(failure));
      } finally { if (!controller.signal.aborted) setBusy(false); }
    }
    void load();
    return () => controller.abort();
  }, [accountId, range, onAccounts, onExpired]);

  const moreController = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    moreController.current = controller;
    return () => controller.abort();
  }, []);
  async function more(account: DashboardAccount) {
    const source = sources[account.id];
    const controller = moreController.current;
    if (!source?.nextCursor || loadingMore || busy || !controller || controller.signal.aborted) return;
    setLoadingMore(account.id);
    try {
      const result = await request("/api/dashboard", controller.signal, {
        action: "posts", ...range, accountId: account.id, cursor: source.nextCursor,
      });
      if (!isDashboardPage(result)) throw new Error("The server returned invalid post statistics.");
      if (!controller.signal.aborted) setSources((current) => ({
        ...current, [account.id]: { ...result, posts: mergeDashboardPosts(source.posts, result.posts), error: "" },
      }));
    } catch (failure) {
      if (controller.signal.aborted) return;
      if (failure instanceof DashboardRequestError && failure.status === 401) { onExpired(); return; }
      setSources((current) => ({ ...current, [account.id]: { ...source, error: failureMessage(failure) } }));
    } finally { if (!controller.signal.aborted) setLoadingMore(""); }
  }
  async function moreActivity() {
    const controller = moreController.current;
    if (overview?.nextOffset === null || !overview || loadingMore || busy || !controller || controller.signal.aborted) return;
    setLoadingMore("activity"); setError("");
    try {
      const result = await request("/api/dashboard", controller.signal, { action: "overview", ...range, offset: overview.nextOffset });
      if (!isDashboardOverview(result)) throw new Error("The server returned invalid activity details.");
      if (!controller.signal.aborted) setOverview({ ...result,
        activity: [...new Map([...overview.activity, ...result.activity].map((post) => [post.id, post])).values()] });
    } catch (failure) {
      if (controller.signal.aborted) return;
      if (failure instanceof DashboardRequestError && failure.status === 401) { onExpired(); return; }
      setError(failureMessage(failure));
    } finally { if (!controller.signal.aborted) setLoadingMore(""); }
  }
  const accounts = overview?.accounts.filter((account) => !accountId || account.id === accountId) ?? [];
  const posts = mergeDashboardPosts([], Object.values(sources).flatMap((source) => source.posts))
    .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
  const views = metricTotal(posts, "views");
  const likes = metricTotal(posts, "likes");
  const comments = metricTotal(posts, "comments");
  const shares = metricTotal(posts, "shares");
  const accountName = (id: string) => overview?.accounts.find((account) => account.id === id)?.name ?? "Disconnected account";
  function coverage(metric: ReturnType<typeof metricTotal>) { return `${metric.available} of ${posts.length} loaded posts reporting`; }
  const button = "rounded-lg border border-teal-700 px-3 py-2 text-sm font-semibold text-teal-800 disabled:opacity-50";
  return (
    <div className="mt-6 space-y-6" aria-busy={busy || !!loadingMore}>
      {error && <p role="alert" className="rounded-xl bg-red-50 p-4 text-sm text-red-800">{error}</p>}
      {busy && <p role="status" className="text-sm text-teal-800">Loading dashboard and connected accounts...</p>}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        {[{ label: "Published posts loaded", value: posts.length.toLocaleString(), note: "Includes posts made outside Post Studio" },
          { label: "Views", value: formatted(views.value), note: coverage(views) },
          { label: "Likes / reactions", value: formatted(likes.value), note: coverage(likes) },
          { label: "Comments", value: formatted(comments.value), note: coverage(comments) },
          { label: "Shares", value: formatted(shares.value), note: coverage(shares) }].map((card) => (
          <div key={card.label} className="studio-stat-card">
            <p className="text-[11px] font-medium text-slate-500">{card.label}</p>
            <p className={`mt-3 font-bold tracking-tight text-[#203b61] ${card.value === "Unavailable" ? "text-lg" : "text-3xl"}`}>{card.value}</p>
            <p className="mt-3 text-[10px] leading-5 text-slate-500">{card.note}</p>
          </div>
        ))}
      </div>
      <p className="text-xs leading-5 text-slate-600">
        Publication window: {new Date(range.since).toLocaleDateString()} to {new Date(range.until).toLocaleString()}.
        Statistics are Meta&apos;s lifetime/current counts at refresh, not engagement earned only during this window.
        Totals cover loaded posts with available data; load more for each account before comparing totals.
        Reach is shown per post only: adding it would double-count people.
      </p>
      <DashboardCharts posts={posts} loading={busy} />
      <section aria-labelledby="published-heading" className="studio-panel border border-slate-200 bg-white p-5">
        <div className="studio-panel-header">
          <h2 id="published-heading" className="text-xl font-semibold">Published posts and statistics</h2>
          <span className="studio-pill">Post details</span>
        </div>
        <p className="mt-2 text-xs leading-5 text-slate-500">Facebook shows API-accessible published Page posts. Instagram includes feed posts, carousels and reels. Meta may omit deleted, restricted or older content; expired stories and standalone Facebook reels outside the Page feed are not included.</p>
        {!busy && overview && !accounts.length && <p className="mt-3 text-sm text-slate-600">No connected accounts. Connect Meta in the social scheduling panel.</p>}
        <div className="mt-4 grid gap-3 md:grid-cols-2">
          {accounts.map((account) => {
            const source = sources[account.id];
            return (
              <div key={account.id} className="rounded-lg border border-slate-100 bg-slate-50 p-3 text-xs">
                <p className="flex items-center gap-2 font-semibold"><span className={`studio-network-badge ${account.platform === "instagram" ? "instagram" : ""}`} aria-hidden="true">{account.platform === "facebook" ? "f" : "ig"}</span>{account.name} ({account.platform})</p>
                {source?.error && <p role="alert" className="mt-1 text-red-700">{source.error} Refresh to retry.</p>}
                {!source ? <p className="mt-1 text-slate-500">Waiting for this account...</p> : source.fetchedAt && (
                  <p className="mt-1 text-slate-500">{source.posts.length} posts loaded. Updated {new Date(source.fetchedAt).toLocaleString()}.
                    {source.nextCursor ? " More posts are available." : " End of Meta's available results."}</p>
                )}
                {source?.nextCursor && <button type="button" disabled={busy || !!loadingMore} onClick={() => void more(account)} className={`mt-2 ${button}`}>Load more posts for {account.name}</button>}
              </div>
            );
          })}
        </div>
        {!posts.length && !busy && accounts.length > 0 && <p className="mt-4 text-sm text-slate-600">{Object.values(sources).some((source) => source.error) ? "Some accounts could not be loaded. See the errors above." : "No posts found in the loaded results for this period."}</p>}
        {posts.length > 0 && <div className="mt-4 overflow-x-auto">
          <table className="studio-table w-full min-w-[900px] text-left text-xs">
            <caption className="sr-only">Lifetime statistics for loaded published posts; unavailable is not zero</caption>
            <thead className="border-b border-slate-200 text-slate-600"><tr>
              {["Post", "Published", "Likes / reactions", "Comments", "Shares", "Views", "Reach / unique viewers"].map((label) => <th key={label} scope="col" className="p-3">{label}</th>)}
            </tr></thead>
            <tbody>{posts.map((post: DashboardPost) => <tr key={`${post.accountId}:${post.id}`} className="border-b border-slate-100 align-top">
              <td className="max-w-xs p-3"><p className="font-semibold">{accountName(post.accountId)} · {post.kind}</p>
                <p className="mt-1 whitespace-pre-wrap break-words text-slate-600">{post.caption || "Post without a text caption"}</p>
                {post.permalink && <a href={post.permalink} target="_blank" rel="noopener noreferrer" className="mt-2 inline-block font-semibold text-teal-800 underline">View original post</a>}
                {post.warning && <p className="mt-2 text-amber-800">{post.warning}</p>}
              </td>
              <td className="p-3">{new Date(post.publishedAt).toLocaleString()}</td>
              {(["likes", "comments", "shares", "views", "reach"] as const).map((metric) => <td key={metric} className="p-3">{formatted(post.metrics[metric])}</td>)}
            </tr>)}</tbody>
          </table>
        </div>}
      </section>
      <section aria-labelledby="activity-heading" className="studio-panel border border-slate-200 bg-white p-5">
        <div className="studio-panel-header"><h2 id="activity-heading" className="text-xl font-semibold">Post Studio posting activity</h2><span className="studio-pill">Publishing workflow</span></div>
        <p className="mt-2 text-xs leading-5 text-slate-500">All queued/processing posts, plus history whose scheduled time falls in the selected period. These exact status counts are separate from Meta posts above, so published posts are not counted twice.</p>
        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {postStatuses.map((status) => <div key={status} className="rounded-xl bg-slate-50 p-3">
            <p className="text-xs font-medium capitalize text-slate-600">{status}</p>
            <p className="mt-1 text-xl font-bold">{overview ? overview.counts[status].toLocaleString() : "Loading..."}</p>
          </div>)}
        </div>
        {overview && !overview.activity.length && <p className="mt-4 text-sm text-slate-600">No Post Studio activity for this selection.</p>}
        <ul className="mt-4 grid gap-3 md:grid-cols-2">
          {overview?.activity.map((post) => <li key={post.id} className="rounded-xl border border-slate-200 p-3 text-xs">
            <div className="flex items-center justify-between gap-2"><p className="font-semibold">{accountName(post.accountId)} · {post.platform}</p><span className="studio-status" data-status={post.status}>{post.status}</span></div>
            <p className="mt-1 text-slate-500">Scheduled: {new Date(post.scheduledAt).toLocaleString()}</p>
            <p className="mt-2 whitespace-pre-wrap break-words">{post.caption}</p>
            {post.providerPostId && <p className="mt-2 text-slate-500">Meta post ID: {post.providerPostId}</p>}
            {post.error && <p className="mt-2 text-red-700">{post.error}</p>}
            {post.status === "uncertain" && <p className="mt-2 font-semibold text-red-700">Check the social account before scheduling again.</p>}
          </li>)}
        </ul>
        {overview?.nextOffset !== null && overview && <button type="button" className={`mt-4 ${button}`} disabled={busy || !!loadingMore} onClick={() => void moreActivity()}>Load more posting activity</button>}
      </section>
    </div>
  );
}

export default function Dashboard() {
  const [signedIn, setSignedIn] = useState<boolean | undefined>(undefined);
  const [error, setError] = useState("");
  const [period, setPeriod] = useState("30");
  const [accountId, setAccountId] = useState("");
  const [accounts, setAccounts] = useState<DashboardAccount[]>([]);
  const [revision, setRevision] = useState(0);
  const [connecting, setConnecting] = useState(false);
  const expired = useCallback(() => { setSignedIn(false); setAccounts([]); setAccountId(""); }, []);
  useEffect(() => {
    const controller = new AbortController();
    request("/api/auth/session", controller.signal).then((value) => {
      if (controller.signal.aborted) return;
      if (!isRecord(value) || (value.user !== null && (!isRecord(value.user) || typeof value.user.id !== "string"))) throw new Error("Invalid account session.");
      setSignedIn(value.user !== null);
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) { setSignedIn(false); setError(failureMessage(failure)); }
    });
    return () => controller.abort();
  }, []);
  async function enableInsights() {
    setConnecting(true); setError("");
    try {
      const value = await request("/api/meta/connect", undefined, { insights: true });
      if (!isRecord(value) || typeof value.url !== "string" || !value.url.startsWith("https://www.facebook.com/")) throw new Error("Invalid Meta authorization URL.");
      window.location.assign(value.url);
    } catch (failure) {
      if (failure instanceof DashboardRequestError && failure.status === 401) expired();
      setError(failureMessage(failure)); setConnecting(false);
    }
  }
  return (
    <main className="studio-page">
        <div className="studio-page-heading">
          <div><p className="studio-eyebrow">SOCIAL DASHBOARD</p>
            <h1 className="studio-page-title">Your posts, <span className="studio-editorial">at a glance.</span></h1>
            <p className="studio-page-description">A clearer view of what you share. Track connected Facebook Pages and Instagram professional accounts, including posts published outside this app.</p></div>
          <Link href="/" className="studio-secondary">Back to content and scheduling</Link>
        </div>
        {error && <p role="alert" className="mt-4 rounded-xl bg-red-50 p-4 text-sm text-red-800">{error}</p>}
        {signedIn === undefined ? <p role="status" className="mt-6 text-sm text-slate-500">Checking account...</p> : !signedIn ? (
          <p className="mt-6 rounded-xl border border-slate-200 bg-white p-5 text-sm">Sign in using <Link href="/#schedule-heading" className="font-semibold text-teal-800 underline">Social scheduling</Link> to view your private dashboard.</p>
        ) : <>
          <div className="studio-toolbar">
            <label className="text-xs font-medium">Publication period
              <select value={period} onChange={(event) => setPeriod(event.target.value)} className="mt-1 block rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
                <option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option><option value="all">All available history</option>
              </select>
            </label>
            <label className="text-xs font-medium">Account
              <select value={accountId} onChange={(event) => setAccountId(event.target.value)} className="mt-1 block max-w-xs rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
                <option value="">All connected accounts</option>
                {accounts.map((account) => <option key={account.id} value={account.id}>{account.name} ({account.platform})</option>)}
              </select>
            </label>
            <button type="button" onClick={() => setRevision((value) => value + 1)} className="studio-primary">Refresh dashboard</button>
            <button type="button" disabled={connecting} onClick={() => void enableInsights()} className="studio-secondary disabled:opacity-50">{connecting ? "Connecting..." : "Enable statistics permissions"}</button>
          </div>
          <p className="mt-3 text-xs leading-5 text-slate-500">Statistics require Meta&apos;s read_insights and instagram_manage_insights permissions, appropriate Page access, and any required app review. Granting them is optional and does not change existing scheduled posts. Some metrics can take 24-48 hours to update.</p>
          <DashboardReport key={`${period}:${accountId}:${revision}`} period={period} accountId={accountId} onAccounts={setAccounts} onExpired={expired} />
        </>}
    </main>
  );
}
