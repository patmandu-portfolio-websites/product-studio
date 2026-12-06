import assert from "node:assert/strict";
import { StrictMode } from "react";
import { test, type TestContext } from "node:test";
import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import Dashboard from "../app/dashboard/page";
import DashboardCharts from "../app/dashboard/DashboardCharts";
import { publicationEngagement, type DashboardOverview, type DashboardPage, type DashboardPost } from "../lib/dashboard";

const account = { id: "11111111-1111-4111-8111-111111111111", name: "Test Page", platform: "facebook" as const };
const overview: DashboardOverview = {
  accounts: [account], counts: { scheduled: 105, processing: 0, published: 2, failed: 1, uncertain: 1, cancelled: 0 },
  activity: [], nextOffset: null,
};
function post(id: string, caption = "External post"): DashboardPost {
  return { id, accountId: account.id, platform: "facebook", caption, publishedAt: new Date().toISOString(),
    permalink: "https://www.facebook.com/posts/123", kind: "Facebook post",
    metrics: { likes: 0, comments: 1, shares: null, views: null, reach: null },
    warning: "Meta did not provide every statistic. Missing values are unavailable, not zero." };
}
function page(posts: DashboardPost[], nextCursor: string | null = null): DashboardPage {
  return { posts, nextCursor, fetchedAt: new Date().toISOString() };
}
function button(root: ReactTestInstance, label: string) {
  const result = root.findAllByType("button").find((item) => item.children.some((child) => typeof child === "string" && child.includes(label)));
  assert.ok(result, `Missing button: ${label}`);
  return result;
}
function text(view: ReactTestRenderer) { return JSON.stringify(view.toJSON()); }
async function render(t: TestContext, content = <Dashboard />) {
  const previous = Reflect.get(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  const previousSelf = Reflect.get(globalThis, "self");
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  Reflect.set(globalThis, "self", globalThis);
  let renderer: ReactTestRenderer | undefined;
  await act(async () => { renderer = create(<StrictMode>{content}</StrictMode>); });
  assert.ok(renderer);
  const view = renderer;
  t.after(async () => {
    await act(async () => { view.unmount(); });
    if (previous === undefined) Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
    else Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", previous);
    if (previousSelf === undefined) Reflect.deleteProperty(globalThis, "self");
    else Reflect.set(globalThis, "self", previousSelf);
  });
  return view;
}

test("dashboard UI distinguishes missing counts from zero and deduplicates paginated posts before totaling", async (t) => {
  const requests: Record<string, unknown>[] = [];
  t.mock.method(globalThis, "fetch", async (url: string | URL | Request, init?: RequestInit) => {
    if (String(url) === "/api/auth/session") return Response.json({ user: { id: "owner" } });
    const body: Record<string, unknown> = JSON.parse(String(init?.body));
    requests.push(body);
    if (body.action === "overview") return Response.json(overview);
    return Response.json(body.cursor ? page([
      { ...post("123"), metrics: { likes: 2, comments: 1, shares: 1, views: 9, reach: 5 }, warning: null },
      { ...post("456"), metrics: { likes: 3, comments: 4, shares: 2, views: 20, reach: 10 }, warning: null },
    ]) : page([post("123")], "NEXT"));
  });
  const view = await render(t);
  assert.equal(view.root.findAllByType("select")[0].props.value, "30");
  assert.ok(text(view).includes("Unavailable"));
  assert.ok(text(view).includes("105"));
  const cells = view.root.findAllByType("td");
  assert.ok(cells.some((cell) => cell.children.includes("0")), "A genuine zero must remain zero");
  const range = requests.find((body) => body.action === "overview");
  assert.ok(range && typeof range.since === "string" && typeof range.until === "string");
  assert.equal(Date.parse(range.until) - Date.parse(range.since), 30 * 86400000);
  await act(async () => { await button(view.root, "Load more posts for").props.onClick(); });
  const postTable = view.root.findAllByType("table").find((table) =>
    table.findAllByType("caption").some((caption) => caption.children.includes("Lifetime statistics for loaded published posts; unavailable is not zero")));
  assert.ok(postTable);
  assert.equal(postTable.findByType("tbody").findAllByType("tr").length, 2);
  const paragraphs = view.root.findAllByType("p");
  assert.ok(paragraphs.some((p) => p.children.includes("29")), "Views are 9 + 20, not a duplicated total");
  assert.ok(paragraphs.some((p) => p.children.includes("2 of 2 loaded posts reporting")));
  assert.ok(!view.root.findAllByType("button").some((b) => b.children.some((c) => typeof c === "string" && c.includes("Load more posts for"))));
});

test("changing the reporting period aborts loading and cannot display a stale result", async (t) => {
  let finish: ((response: Response) => void) | undefined;
  const pending = new Promise<Response>((resolve) => { finish = resolve; });
  let initialSignal: AbortSignal | null | undefined;
  t.mock.method(globalThis, "fetch", async (url: string | URL | Request, init?: RequestInit) => {
    if (String(url) === "/api/auth/session") return Response.json({ user: { id: "owner" } });
    const body: Record<string, unknown> = JSON.parse(String(init?.body));
    if (body.action === "overview") return Response.json(overview);
    const days = (Date.parse(String(body.until)) - Date.parse(String(body.since))) / 86400000;
    if (days === 30) { initialSignal = init?.signal; return pending; }
    return Response.json(page([post("999", "Fresh seven-day post")]));
  });
  const view = await render(t);
  await act(async () => { view.root.findAllByType("select")[0].props.onChange({ target: { value: "7" } }); });
  assert.equal(initialSignal?.aborted, true);
  assert.ok(text(view).includes("Fresh seven-day post"));
  assert.ok(finish);
  const resolve = finish;
  await act(async () => { resolve(Response.json(page([post("123", "Stale thirty-day post")]))); });
  assert.ok(!text(view).includes("Stale thirty-day post"));
  assert.ok(text(view).includes("Fresh seven-day post"));
});

test("dashboard shows account errors without fake empty success and clears private data on session expiry", async (t) => {
  let expired = false;
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string | URL | Request, init?: RequestInit) => {
    calls.push(String(url));
    if (String(url) === "/api/auth/session") return Response.json({ user: { id: "owner" } });
    if (expired) return Response.json({ error: "Your session expired." }, { status: 401 });
    const body: Record<string, unknown> = JSON.parse(String(init?.body));
    if (body.action === "overview") return Response.json(overview);
    return Response.json({ error: "Meta posts could not be loaded." }, { status: 502 });
  });
  const view = await render(t);
  assert.ok(text(view).includes("Meta posts could not be loaded."));
  assert.ok(!text(view).includes("End of Meta's available results."));
  const before = calls.length;
  expired = true;
  await act(async () => { button(view.root, "Refresh dashboard").props.onClick(); });
  assert.ok(calls.length > before);
  assert.ok(text(view).includes("Sign in using"));
  assert.ok(!text(view).includes("105"));
  assert.equal(view.root.findAllByType("select").length, 0);
});

test("performance cohorts use UTC publication dates and preserve partial and missing reporting", () => {
  const first = { ...post("1"), publishedAt: "2026-12-01T23:30:00-05:00" };
  const second = { ...post("2"), publishedAt: "2026-12-02T09:30:00.000Z",
    metrics: { ...first.metrics, likes: 4, comments: null } };
  const third = { ...post("3"), publishedAt: "2026-12-03T09:30:00.000Z",
    metrics: { likes: null, comments: null, shares: null, views: null, reach: null } };
  const points = publicationEngagement([third, second, first]);
  assert.deepEqual(points.map((p) => p.date), ["2026-12-02", "2026-12-03"]);
  assert.equal(points[0].posts, 2);
  assert.deepEqual(points[0].likes, { value: 4, available: 2 }, "Zero is valid reporting");
  assert.deepEqual(points[0].comments, { value: 1, available: 1 }, "Partial coverage must remain explicit");
  assert.deepEqual(points[1].likes, { value: null, available: 0 });
});

test("charts break lines at unavailable metrics, plot real zeros, and do not fabricate empty charts", async (t) => {
  const posts = [0, null, 6].map((likes, index) => ({
    ...post(String(index)), platform: index === 2 ? "instagram" as const : "facebook" as const,
    publishedAt: `2026-12-0${index + 1}T12:00:00.000Z`,
    metrics: { likes, comments: null, shares: null, reach: null, views: null },
  }));
  const view = await render(t, <DashboardCharts posts={posts} loading={false} />);
  const series = view.root.findByProps({ "data-series": "likes" });
  const path: string = series.findByType("path").props.d;
  assert.equal((path.match(/M/g) ?? []).length, 2, "The unavailable middle date must break the line");
  assert.ok(!path.includes("L"));
  assert.equal(series.findAllByType("circle").length, 2);
  assert.equal(series.findAllByType("circle")[0].props.cy, 200, "Real zero belongs on the baseline");
  assert.equal(view.root.findByProps({ "data-series": "shares" }).findAllByType("circle").length, 0);
  assert.ok(view.root.findAllByType("title").some((title) => title.children.join("").includes("2 Facebook posts and 1 Instagram posts")));
  assert.ok(text(view).includes("Unavailable"));
  await act(async () => { view.update(<StrictMode><DashboardCharts posts={[]} loading={false} /></StrictMode>); });
  assert.equal(view.root.findAllByType("svg").length, 0);
  assert.ok(text(view).includes("No available engagement statistics to chart."));
});
