import { randomUUID } from "node:crypto";
import { currentUser, sessionToken, tokenHash } from "@/lib/server/auth";
import { configuredOrigin, database } from "@/lib/server/database";
import { accessTokenFrom, encryptToken, graphGet, metaConfig, tokenContext } from "@/lib/server/meta";

function redirect(status: string) {
  return new Response(null, {
    status: 303,
    headers: { Location: `${configuredOrigin()}/?meta=${status}`, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
  });
}

type Page = { id: string; name: string; access_token: string; tasks: string[]; instagram_business_account?: { id: string } };
function parsePage(value: unknown): Page | null {
  if (!value || typeof value !== "object") return null;
  const item = value as Record<string, unknown>;
  if (typeof item.id !== "string" || !/^\d+$/.test(item.id) ||
      typeof item.name !== "string" || typeof item.access_token !== "string" ||
      !Array.isArray(item.tasks) || !item.tasks.includes("CREATE_CONTENT")) return null;
  let instagram: { id: string } | undefined;
  if (item.instagram_business_account && typeof item.instagram_business_account === "object" &&
      "id" in item.instagram_business_account && typeof item.instagram_business_account.id === "string" &&
      /^\d+$/.test(item.instagram_business_account.id)) instagram = { id: item.instagram_business_account.id };
  return { id: item.id, name: item.name, access_token: item.access_token, tasks: item.tasks, instagram_business_account: instagram };
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  try {
    const user = await currentUser(request);
    const session = sessionToken(request);
    const state = url.searchParams.get("state");
    if (!session || !state || !/^[A-Za-z0-9_-]{43}$/.test(state)) throw new Error("Invalid Meta authorization state.");
    const consumed = await database().query(
      `DELETE FROM meta_oauth_states WHERE state_hash = $1 AND user_id = $2 AND session_hash = $3
       AND expires_at > now() RETURNING state_hash`,
      [tokenHash(state), user.id, tokenHash(session)],
    );
    if (!consumed.rows.length) throw new Error("Expired Meta authorization state.");
    const code = url.searchParams.get("code");
    if (!code || code.length > 4096) return redirect("cancelled");
    const config = metaConfig();
    const shortToken = accessTokenFrom(await graphGet("oauth/access_token", {
      client_id: config.appId, client_secret: config.appSecret, redirect_uri: config.redirectUri, code,
    }));
    const userToken = accessTokenFrom(await graphGet("oauth/access_token", {
      client_id: config.appId, client_secret: config.appSecret, grant_type: "fb_exchange_token", fb_exchange_token: shortToken,
    }));
    const pages: Page[] = [];
    let returned = 0;
    let withTasks = 0;
    let withContentTask = 0;
    let withToken = 0;
    let after = "";
    for (let count = 0; count < 10; count++) {
      const params: Record<string, string> = { fields: "id,name,access_token,tasks,instagram_business_account", limit: "100" };
      if (after) params.after = after;
      const result = await graphGet("me/accounts", params, userToken);
      if (!result || typeof result !== "object" || !("data" in result) || !Array.isArray(result.data)) throw new Error("Invalid Meta account response.");
      returned += result.data.length;
      for (const item of result.data) {
        if (!item || typeof item !== "object") continue;
        if ("tasks" in item && Array.isArray(item.tasks)) {
          withTasks++;
          if (item.tasks.includes("CREATE_CONTENT")) withContentTask++;
        }
        if ("access_token" in item && typeof item.access_token === "string" && item.access_token) withToken++;
      }
      pages.push(...result.data.map(parsePage).filter((page): page is Page => page !== null));
      const paging = "paging" in result && result.paging && typeof result.paging === "object" ? result.paging : null;
      if (!paging || !("next" in paging) || !("cursors" in paging) || !paging.cursors || typeof paging.cursors !== "object" ||
          !("after" in paging.cursors) || typeof paging.cursors.after !== "string") break;
      after = paging.cursors.after;
      if (count === 9) throw new Error("Too many Meta Pages.");
    }
    if (!pages.length) {
      console.warn("Meta Page discovery found no publishable Pages:", { returned, withTasks, withContentTask, withToken });
      try {
        const permissions = await graphGet("me/permissions", {}, userToken);
        if (!permissions || typeof permissions !== "object" || !("data" in permissions) || !Array.isArray(permissions.data)) {
          throw new Error("Invalid permissions response.");
        }
        const permissionEntries: unknown[] = permissions.data;
        const statuses = ["pages_show_list", "pages_read_engagement", "pages_manage_posts"].map((permission) => {
          const entry = permissionEntries.find((item) =>
            item && typeof item === "object" && "permission" in item && item.permission === permission);
          const status = entry && typeof entry === "object" && "status" in entry && entry.status === "granted" ? "granted" : "not granted";
          return `${permission}: ${status}`;
        });
        console.warn("Meta Page permission status:", statuses.join(", "));
      } catch {
        console.warn("Meta Page permission status could not be checked.");
      }
      return redirect("no-pages");
    }
    const client = await database().connect();
    try {
      await client.query("BEGIN");
      for (const page of pages) {
        const connections = [
          { platform: "facebook", id: page.id, name: page.name },
          ...(page.instagram_business_account ? [{ platform: "instagram", id: page.instagram_business_account.id, name: `${page.name} · Instagram` }] : []),
        ];
        for (const account of connections) {
          await client.query(
            `INSERT INTO meta_connections (id, owner_id, platform, external_id, name, encrypted_token)
             VALUES ($1, $2, $3, $4, $5, $6)
             ON CONFLICT (owner_id, platform, external_id)
             DO UPDATE SET name = EXCLUDED.name, encrypted_token = EXCLUDED.encrypted_token, updated_at = now()`,
            [randomUUID(), user.id, account.platform, account.id, account.name,
              encryptToken(page.access_token, tokenContext(user.id, account.platform, account.id))],
          );
        }
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally { client.release(); }
    return redirect("connected");
  } catch (error) {
    console.error("Meta authorization failed:", error instanceof Error ? error.name : "UnknownError");
    return redirect("error");
  }
}
