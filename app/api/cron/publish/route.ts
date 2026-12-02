import { timingSafeEqual } from "node:crypto";
import { PostgresQueue } from "@/lib/scheduling/queue";
import { runQueue } from "@/lib/scheduling/worker";
import { database } from "@/lib/server/database";
import { publishPost } from "@/lib/server/publisher";

export async function POST(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || Buffer.byteLength(secret) < 32) {
    console.error("CRON_SECRET is missing or too short.");
    return Response.json({ error: "Cron is not configured." }, { status: 503 });
  }
  const supplied = request.headers.get("authorization") || "";
  const expected = `Bearer ${secret}`;
  if (Buffer.byteLength(supplied) !== Buffer.byteLength(expected) ||
      !timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  try {
    await database().query("DELETE FROM studio_sessions WHERE expires_at < now()");
    await database().query("DELETE FROM meta_oauth_states WHERE expires_at < now()");
    await database().query("DELETE FROM studio_auth_limits WHERE bucket < $1", [Math.floor(Date.now() / 900000) - 192]);
    const result = await runQueue(new PostgresQueue(database()), publishPost, { limit: 1 });
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch {
    console.error("Scheduled publishing run failed.");
    return Response.json({ error: "The publishing run failed." }, { status: 503 });
  }
}
