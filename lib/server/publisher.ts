import type { ClaimedPost, PublishResult } from "@/lib/scheduling/queue";
import { database } from "./database";
import { mediaUrl } from "./media";
import { decryptToken, graphUrl, tokenContext } from "./meta";

type GraphResult = { ok: boolean; body: unknown };

async function graphRequest(path: string, token: string, params: Record<string, string>, method: "GET" | "POST", deadline: AbortSignal): Promise<GraphResult> {
  const url = graphUrl(path);
  const body = new URLSearchParams(params);
  if (method === "GET") url.search = body.toString();
  const response = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(method === "POST" ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
    },
    body: method === "POST" ? body : undefined,
    signal: AbortSignal.any([deadline, AbortSignal.timeout(20000)]),
    cache: "no-store",
  });
  let result: unknown;
  try { result = await response.json(); }
  catch { result = null; }
  return { ok: response.ok, body: result };
}

function field(value: unknown, key: string) {
  if (!value || typeof value !== "object" || !(key in value)) return null;
  const result = (value as Record<string, unknown>)[key];
  return typeof result === "string" && result ? result : null;
}

export async function publishPost(post: ClaimedPost): Promise<PublishResult> {
  const deadline = AbortSignal.timeout(120000);
  const account = await database().query<{ external_id: string; encrypted_token: string }>(
    "SELECT external_id, encrypted_token FROM meta_connections WHERE id = $1 AND owner_id = $2 AND platform = $3",
    [post.account_id, post.owner_id, post.platform],
  );
  if (!account.rows[0]) return { status: "failed", message: "The connected account is no longer available. Reconnect before scheduling again." };
  const { external_id, encrypted_token } = account.rows[0];
  if (!/^\d+$/.test(external_id)) return { status: "failed", message: "The connected account ID is invalid." };
  const token = decryptToken(encrypted_token, tokenContext(post.owner_id, post.platform, external_id));
  const image = mediaUrl(post.id, post.attempt_id);
  if (post.platform === "facebook") {
    const result = await graphRequest(`${external_id}/photos`, token, { url: image, message: post.caption }, "POST", deadline);
    const postId = field(result.body, "post_id");
    if (result.ok && postId) return { status: "published", providerPostId: postId };
    return { status: "uncertain", message: "Facebook did not confirm the post. Check the Page before scheduling again." };
  }

  const created = await graphRequest(`${external_id}/media`, token, { image_url: image, caption: post.caption }, "POST", deadline);
  const container = field(created.body, "id");
  if (!created.ok || !container || !/^\d+$/.test(container)) {
    return { status: "failed", message: "Instagram could not prepare the image. Check the account, permissions and image." };
  }
  let ready = false;
  for (let count = 0; count < 10; count++) {
    const status = await graphRequest(container, token, { fields: "status_code" }, "GET", deadline);
    const code = field(status.body, "status_code");
    if (status.ok && code === "FINISHED") { ready = true; break; }
    if (!status.ok || code === "ERROR" || code === "EXPIRED") break;
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  if (!ready) return { status: "failed", message: "Instagram could not prepare the image in time; no publish request was made." };
  const published = await graphRequest(`${external_id}/media_publish`, token, { creation_id: container }, "POST", deadline);
  const postId = field(published.body, "id");
  if (published.ok && postId) return { status: "published", providerPostId: postId };
  return { status: "uncertain", message: "Instagram did not confirm publication. Check Instagram before scheduling again." };
}
