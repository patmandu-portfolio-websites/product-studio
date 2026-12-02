import { database } from "@/lib/server/database";
import { verifyMediaUrl } from "@/lib/server/media";

export async function GET(request: Request) {
  const url = new URL(request.url);
  try {
    const token = verifyMediaUrl(url);
    if (!token) return new Response("Not found", { status: 404 });
    const result = await database().query<{ image: Buffer }>(
      "SELECT image FROM scheduled_posts WHERE id = $1 AND attempt_id = $2 AND status = 'processing'",
      [token.id, token.attempt],
    );
    if (!result.rows[0]) return new Response("Not found", { status: 404 });
    return new Response(new Uint8Array(result.rows[0].image), {
      headers: { "Content-Type": "image/jpeg", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
    });
  } catch {
    console.error("Temporary media delivery failed.");
    return new Response("Unavailable", { status: 503 });
  }
}
