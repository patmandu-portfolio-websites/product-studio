import type { ClaimedPost, PublishResult, QueueStore } from "./queue";

export type Publisher = (post: ClaimedPost) => Promise<PublishResult>;

export async function runQueue(
  queue: QueueStore,
  publish: Publisher,
  options: { now?: () => Date; limit?: number; staleAfterMs?: number } = {},
) {
  const now = options.now ?? (() => new Date());
  const limit = options.limit ?? 20;
  const staleAfterMs = options.staleAfterMs ?? 10 * 60 * 1000;
  if (!Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isFinite(staleAfterMs) || staleAfterMs < 60000) {
    throw new Error("Invalid queue worker settings.");
  }
  const current = now();
  const stale = await queue.markStaleUncertain(new Date(current.getTime() - staleAfterMs), current);
  let processed = 0;
  let unresolved = 0;
  while (processed < limit) {
    const post = await queue.claimDue(now());
    if (!post) break;
    let result: PublishResult;
    try {
      result = await publish(post);
      if (!result || (result.status !== "published" && result.status !== "failed" && result.status !== "uncertain") ||
          (result.status === "published" && (typeof result.providerPostId !== "string" || !result.providerPostId.trim())) ||
          (result.status !== "published" && (typeof result.message !== "string" || !result.message.trim()))) {
        result = { status: "uncertain", message: "The publisher did not confirm a post ID. Check the social account." };
      }
    } catch {
      result = { status: "uncertain", message: "Publishing could not be confirmed. Check the social account before scheduling again." };
    }
    if (!await queue.finish(post.id, post.attempt_id, result, now())) unresolved++;
    processed++;
  }
  return { processed, stale, unresolved };
}
