"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";

type User = { id: string; email: string };
type Account = { id: string; platform: "facebook" | "instagram"; name: string };
type Post = { id: string; platform: string; account_id: string; caption: string; scheduled_at: string; status: string; error_message: string | null };
type Mode = "login" | "register" | "forgot" | "verify" | "reset";

async function api(url: string, method = "GET", data?: object): Promise<Record<string, unknown>> {
  const response = await fetch(url, {
    method,
    headers: data ? { "Content-Type": "application/json" } : undefined,
    body: data ? JSON.stringify(data) : undefined,
    cache: "no-store",
  });
  const result: unknown = await response.json();
  if (!result || typeof result !== "object" || Array.isArray(result)) throw new Error("The server returned an invalid response.");
  if (!response.ok) {
    throw new Error("error" in result && typeof result.error === "string" ? result.error : "The request failed.");
  }
  return result as Record<string, unknown>;
}

function isAccount(item: unknown): item is Account {
  return !!item && typeof item === "object" && "id" in item && typeof item.id === "string" &&
    "name" in item && typeof item.name === "string" && "platform" in item &&
    (item.platform === "facebook" || item.platform === "instagram");
}

function isPost(item: unknown): item is Post {
  return !!item && typeof item === "object" && "id" in item && typeof item.id === "string" &&
    "platform" in item && typeof item.platform === "string" &&
    "account_id" in item && typeof item.account_id === "string" &&
    "caption" in item && typeof item.caption === "string" &&
    "scheduled_at" in item && typeof item.scheduled_at === "string" &&
    "status" in item && typeof item.status === "string" &&
    "error_message" in item && (item.error_message === null || typeof item.error_message === "string");
}

function localDateTime(value: string) {
  const date = new Date(value);
  if (!value || !Number.isFinite(date.getTime())) throw new Error("Choose a valid date and time.");
  const pad = (part: number) => String(part).padStart(2, "0");
  const roundTrip = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
  if (roundTrip !== value) throw new Error("This local time does not exist. Choose another time.");
  return date;
}

export default function SocialScheduling({ image, caption }: { image: string; caption: string }) {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [mode, setMode] = useState<Mode>("login");
  const [linkToken, setLinkToken] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [posts, setPosts] = useState<Post[]>([]);
  const [accountId, setAccountId] = useState("");
  const [scheduledTime, setScheduledTime] = useState("");
  const [approved, setApproved] = useState("");
  const [timeZone, setTimeZone] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const requestKey = useRef<{ signature: string; key: string } | null>(null);
  const approvalSignature = JSON.stringify([accountId, scheduledTime, image, caption]);
  const [previousSignature, setPreviousSignature] = useState(approvalSignature);
  if (previousSignature !== approvalSignature) {
    setPreviousSignature(approvalSignature);
    setApproved("");
  }
  const selectedAccount = accounts.find((account) => account.id === accountId);
  const selectedDate = scheduledTime ? new Date(scheduledTime) : null;
  const selectedOffset = selectedDate && Number.isFinite(selectedDate.getTime())
    ? new Intl.DateTimeFormat(undefined, { timeZoneName: "shortOffset" }).formatToParts(selectedDate)
      .find((part) => part.type === "timeZoneName")?.value
    : null;

  async function refresh() {
    const [accountResult, postResult] = await Promise.all([api("/api/meta/accounts"), api("/api/scheduled-posts")]);
    if (!Array.isArray(accountResult.accounts) || !accountResult.accounts.every(isAccount) ||
        !Array.isArray(postResult.posts) || !postResult.posts.every(isPost)) {
      throw new Error("The server returned invalid account or post details.");
    }
    setAccounts(accountResult.accounts);
    setPosts(postResult.posts);
  }

  useEffect(() => {
    let active = true;
    async function initialize() {
      const link = new URLSearchParams(window.location.hash.slice(1));
      const action = link.get("auth");
      const token = link.get("token");
      if ((action === "verify" || action === "reset") && token) {
        window.history.replaceState(null, "", window.location.pathname + window.location.search);
        if (active) { setMode(action); setLinkToken(token); }
      }
      const url = new URL(window.location.href);
      const meta = url.searchParams.get("meta");
      if (meta) {
        url.searchParams.delete("meta");
        window.history.replaceState(null, "", url.pathname + url.search + url.hash);
        if (active) setMessage(meta === "connected" ? "Meta accounts connected." :
          meta === "no-pages" ? "No publishable Facebook Pages were found." :
          meta === "cancelled" ? "Meta authorization was cancelled." : "Meta authorization failed. Check your app settings and try again.");
      }
      if (active) setTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone);
      try {
        const result = await api("/api/auth/session");
        if (!active) return;
        if (result.user === null) setUser(null);
        else if (result.user && typeof result.user === "object" && "id" in result.user &&
          typeof result.user.id === "string" && "email" in result.user && typeof result.user.email === "string") {
          setUser({ id: result.user.id, email: result.user.email });
        } else throw new Error("The server returned an invalid session.");
      } catch (failure) {
        if (active) { setUser(null); setError(failure instanceof Error ? failure.message : "Account service is unavailable."); }
      }
    }
    void initialize();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!user) return;
    let active = true;
    Promise.all([api("/api/meta/accounts"), api("/api/scheduled-posts")]).then(([a, p]) => {
      if (!active) return;
      if (!Array.isArray(a.accounts) || !a.accounts.every(isAccount) || !Array.isArray(p.posts) || !p.posts.every(isPost)) {
        throw new Error("The server returned invalid account or post details.");
      }
      setAccounts(a.accounts);
      setPosts(p.posts);
    }).catch((failure: unknown) => {
      if (active) setError(failure instanceof Error ? failure.message : "Could not load scheduled posts.");
    });
    return () => { active = false; };
  }, [user]);

  async function submitAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setError(""); setMessage("");
    try {
      const payload = mode === "verify" || mode === "reset" ? { token: linkToken, password } :
        mode === "login" ? { email, password } : { email };
      const result = await api(`/api/auth/${mode}`, "POST", payload);
      setPassword("");
      if (mode === "login") {
        if (!result.user || typeof result.user !== "object" || !("id" in result.user) ||
          typeof result.user.id !== "string" || !("email" in result.user) || typeof result.user.email !== "string") {
          throw new Error("The server returned an invalid session.");
        }
        setUser({ id: result.user.id, email: result.user.email });
      } else {
        if (typeof result.message !== "string") throw new Error("The server returned an invalid response.");
        setMessage(result.message);
        if (mode === "verify" || mode === "reset") {
          setMode("login"); setLinkToken(""); setUser(null); setAccounts([]); setPosts([]);
        }
      }
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Account request failed."); }
    finally { setBusy(false); }
  }

  async function signOut() {
    setBusy(true); setError("");
    try {
      await api("/api/auth/logout", "POST", {});
      setUser(null); setAccounts([]); setPosts([]); setAccountId(""); setApproved("");
      setMessage("Signed out.");
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Could not sign out."); }
    finally { setBusy(false); }
  }

  async function connect() {
    setBusy(true); setError("");
    try {
      const result = await api("/api/meta/connect", "POST", {});
      if (typeof result.url !== "string" || !result.url.startsWith("https://www.facebook.com/")) throw new Error("Invalid Meta authorization URL.");
      window.location.assign(result.url);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not connect Meta.");
      setBusy(false);
    }
  }

  async function disconnect(id: string) {
    if (!window.confirm("Disconnect this account? Scheduled posts cannot publish, but a post already processing may still publish.")) return;
    setBusy(true); setError(""); setMessage("");
    try {
      await api("/api/meta/accounts", "DELETE", { id });
      if (accountId === id) { setAccountId(""); setApproved(""); }
      await refresh();
      setMessage("Account disconnected. Scheduled posts cannot publish, but a post already processing may still publish.");
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Could not disconnect account."); }
    finally { setBusy(false); }
  }

  async function schedule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setError(""); setMessage("");
    try {
      const date = localDateTime(scheduledTime);
      if (date.getTime() <= Date.now()) throw new Error("Choose a time in the future.");
      if (!selectedAccount || !image || !caption.trim() || approved !== approvalSignature) throw new Error("Review and approve the post before scheduling.");
      if (!requestKey.current || requestKey.current.signature !== approvalSignature) {
        requestKey.current = { signature: approvalSignature, key: crypto.randomUUID() };
      }
      await api("/api/scheduled-posts", "POST", {
        accountId, requestKey: requestKey.current.key, scheduledAt: date.toISOString(), image, caption, approved: true,
      });
      requestKey.current = null;
      setApproved("");
      setMessage("Post queued. Publishing when due depends on the Render cron job running.");
      await refresh();
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Could not schedule post."); }
    finally { setBusy(false); }
  }

  async function cancel(id: string) {
    setBusy(true); setError(""); setMessage("");
    try {
      await api("/api/scheduled-posts", "DELETE", { id });
      await refresh();
      setMessage("Scheduled post cancelled.");
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Could not cancel post."); }
    finally { setBusy(false); }
  }

  const labels: Record<Mode, string> = {
    login: "Sign in", register: "Create account", forgot: "Send password reset",
    verify: "Verify email and set password", reset: "Set new password",
  };
  return (
    <section aria-labelledby="schedule-heading" className="studio-panel border border-slate-200 bg-white p-5 sm:p-6">
      <div className="studio-panel-header">
        <div><p className="text-xs font-semibold uppercase tracking-wider text-teal-700">05 · Social scheduling</p>
          <h2 id="schedule-heading" className="mt-1 text-xl font-semibold">Schedule a post</h2></div>
        <span className="studio-pill">Facebook & Instagram</span>
      </div>
      {message && <p role="status" className="mt-3 text-sm text-teal-800">{message}</p>}
      {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
      {user === undefined ? <p className="mt-3 text-sm text-slate-500">Checking account…</p> : !user || mode === "verify" || mode === "reset" ? (
        <div className="max-w-xl">
          <p className="mt-2 text-xs leading-5 text-slate-600">Sign in to connect your Facebook Page and linked Instagram professional account. Your Product Studio account is separate from LiftLog.</p>
          <div className="mt-3 flex flex-wrap gap-3 text-sm">
            {(["login", "register", "forgot"] as Mode[]).map((item) => (
              <button key={item} type="button" onClick={() => { setMode(item); setError(""); setMessage(""); setPassword(""); }} className="font-medium text-teal-800 underline">
                {labels[item]}
              </button>
            ))}
          </div>
          <form onSubmit={submitAuth} className="mt-3 space-y-3">
            <h3 className="text-sm font-semibold">{labels[mode]}</h3>
            {!["verify", "reset"].includes(mode) && (
              <label className="block text-xs font-medium">Email
                <input type="email" required maxLength={254} autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              </label>
            )}
            {["login", "verify", "reset"].includes(mode) && (
              <label className="block text-xs font-medium">{mode === "login" ? "Password" : "Choose a password (15–128 characters)"}
                <input type="password" required minLength={mode === "login" ? undefined : 15} maxLength={128} autoComplete={mode === "login" ? "current-password" : "new-password"} value={password} onChange={(event) => setPassword(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              </label>
            )}
            <button disabled={busy} className="rounded-lg bg-teal-800 px-3 py-2 text-sm font-semibold text-white disabled:bg-slate-300">{busy ? "Please wait…" : labels[mode]}</button>
          </form>
        </div>
      ) : (
        <div className="mt-3 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
            <span>Signed in as {user.email}</span>
            <Link href="/dashboard" className="font-semibold text-teal-800 underline">View posts dashboard</Link>
            <button type="button" onClick={signOut} disabled={busy} className="font-semibold text-teal-800 underline">Sign out</button>
          </div>
          <div className="studio-scheduling-layout">
          <div className="studio-scheduling-accounts rounded-xl bg-slate-50 p-4">
            <p className="text-sm font-medium">Connected accounts</p>
            <p className="mt-1 text-xs leading-5 text-slate-500">Connect a Facebook Page and its linked Instagram professional account. Meta permissions are required.</p>
            <button type="button" onClick={connect} disabled={busy} className="mt-3 rounded-lg border border-teal-700 px-3 py-2 text-sm font-semibold text-teal-800 disabled:opacity-50">Connect Meta accounts</button>
            {accounts.map((account) => (
              <div key={account.id} className="mt-3 flex items-center justify-between gap-2 text-xs">
                <span>{account.name} ({account.platform})</span>
                <button type="button" disabled={busy} onClick={() => disconnect(account.id)} className="text-red-700 underline">Disconnect</button>
              </div>
            ))}
          </div>
          <form onSubmit={schedule} className="space-y-3">
            <label className="block text-xs font-medium">Destination
              <select value={accountId} onChange={(event) => setAccountId(event.target.value)} required className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm">
                <option value="">Select an account</option>
                {accounts.map((account) => <option key={account.id} value={account.id}>{account.name} ({account.platform})</option>)}
              </select>
            </label>
            <label className="block text-xs font-medium">Post date and time
              <input type="datetime-local" required value={scheduledTime} onChange={(event) => setScheduledTime(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            </label>
            <p className="text-xs leading-5 text-slate-500">Time zone: {timeZone || "your browser's local time"}. Schedule each destination separately. Your selected image and caption are sent to Meta when due.</p>
            {selectedOffset && <p className="text-xs leading-5 text-slate-500">Selected time offset: {selectedOffset}. If clocks repeat this time, the earlier occurrence is used.</p>}
            <label className="flex items-start gap-2 text-xs leading-5 text-slate-600">
              <input type="checkbox" checked={approved === approvalSignature} disabled={!accountId || !scheduledTime || !image || !caption.trim()} onChange={(event) => setApproved(event.target.checked ? approvalSignature : "")} className="mt-1 accent-teal-700" />
              <span>I reviewed the current image, caption, destination and scheduled time, and approve automatic posting.</span>
            </label>
            <button disabled={busy || approved !== approvalSignature} className="w-full rounded-lg bg-teal-800 px-3 py-2 text-sm font-semibold text-white disabled:bg-slate-300">Schedule post</button>
          </form>
          <div className="studio-scheduling-history">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">Scheduled posts</h3>
              <button type="button" disabled={busy} onClick={() => { setBusy(true); refresh().catch((failure: unknown) => setError(failure instanceof Error ? failure.message : "Could not refresh posts.")).finally(() => setBusy(false)); }} className="text-xs font-semibold text-teal-800 underline">Refresh</button>
            </div>
            {!posts.length && <p className="mt-2 text-xs text-slate-500">No scheduled posts yet.</p>}
            <ul className="mt-2 space-y-2">
              {posts.map((post) => (
                <li key={post.id} className="rounded-lg border border-slate-200 p-3 text-xs">
                  <p className="font-semibold">{accounts.find((account) => account.id === post.account_id)?.name || "Disconnected account"} · {post.platform}</p>
                  <p className="mt-1">{new Date(post.scheduled_at).toLocaleString()} · {post.status}</p>
                  <p className="mt-1 whitespace-pre-wrap break-words text-slate-600">{post.caption}</p>
                  {post.error_message && <p className="mt-1 text-red-700">{post.error_message}</p>}
                  {post.status === "uncertain" && <p className="mt-1 text-red-700">Check the social account before scheduling again.</p>}
                  {post.status === "scheduled" && <button type="button" disabled={busy} onClick={() => cancel(post.id)} className="mt-2 font-semibold text-red-700 underline">Cancel post</button>}
                </li>
              ))}
            </ul>
          </div>
          </div>
        </div>
      )}
    </section>
  );
}
