import sharp from "sharp";
import { authRateLimit, currentUser } from "@/lib/server/auth";
import { database } from "@/lib/server/database";
import { assertOrigin, errorResponse, HttpError, readJson } from "@/lib/server/http";
import { mediaUrl } from "@/lib/server/media";
import { metaConfig } from "@/lib/server/meta";
import { PostgresQueue, type Platform } from "@/lib/scheduling/queue";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request: Request) {
  if (!request.headers.has("cookie")) return Response.json({ error: "Please sign in." }, { status: 401 });
  try {
    const user = await currentUser(request);
    const posts = await new PostgresQueue(database()).list(user.id);
    return Response.json({ posts }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return errorResponse(error); }
}

export async function POST(request: Request) {
  try {
    assertOrigin(request);
    const user = await currentUser(request);
    if (!process.env.CRON_SECRET || Buffer.byteLength(process.env.CRON_SECRET) < 32) throw new Error("Cron is not configured.");
    metaConfig();
    mediaUrl("00000000-0000-0000-0000-000000000000", "00000000-0000-0000-0000-000000000000");
    await authRateLimit("schedule", 60);
    const body = await readJson(request, 8 * 1024 * 1024);
    if (typeof body.accountId !== "string" || !uuid.test(body.accountId) ||
        typeof body.requestKey !== "string" || !uuid.test(body.requestKey) ||
        typeof body.caption !== "string" || !body.caption.trim() || body.caption.length > 2200 ||
        typeof body.scheduledAt !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(body.scheduledAt) ||
        typeof body.image !== "string" || !/^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(body.image) ||
        body.approved !== true) {
      throw new HttpError(400, "Provide an account, reviewed caption, image and future date.");
    }
    const date = new Date(body.scheduledAt);
    if (!Number.isFinite(date.getTime())) throw new HttpError(400, "Invalid scheduled time.");
    const account = await database().query<{ platform: Platform }>(
      "SELECT platform FROM meta_connections WHERE id = $1 AND owner_id = $2", [body.accountId, user.id],
    );
    if (!account.rows[0]) throw new HttpError(404, "Connected account not found.");
    const original = Buffer.from(body.image.slice(body.image.indexOf(",") + 1), "base64");
    let image: Buffer;
    try {
      const source = sharp(original, { limitInputPixels: 16_000_000, failOn: "error" }).rotate();
      const info = await source.metadata();
      if (!info.width || !info.height || !["png", "jpeg"].includes(info.format || "")) {
        throw new Error("Unsupported image.");
      }
      if (account.rows[0].platform === "instagram" && (info.width < 320 || info.width / info.height < 0.8 || info.width / info.height > 1.91)) {
        throw new HttpError(400, "Instagram images must be at least 320 pixels wide with an aspect ratio between 4:5 and 1.91:1.");
      }
      image = await source.flatten({ background: "#ffffff" }).jpeg({ quality: 90 }).toBuffer();
      if (image.length > 5 * 1024 * 1024) throw new HttpError(400, "The image is too large to schedule.");
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError(400, "The image could not be decoded.");
    }
    try {
      const post = await new PostgresQueue(database()).schedule({
        ownerId: user.id, requestKey: body.requestKey, platform: account.rows[0].platform,
        accountId: body.accountId, caption: body.caption, image, scheduledAt: date,
      });
      return Response.json({ post }, { headers: { "Cache-Control": "no-store" } });
    } catch (error) {
      if (error instanceof Error && (error.message.includes("scheduling request key") || error.message.includes("future"))) {
        throw new HttpError(400, error.message);
      }
      throw error;
    }
  } catch (error) { return errorResponse(error); }
}

export async function DELETE(request: Request) {
  try {
    assertOrigin(request);
    const user = await currentUser(request);
    const body = await readJson(request, 1024);
    if (typeof body.id !== "string" || !uuid.test(body.id)) throw new HttpError(400, "Invalid post ID.");
    if (!await new PostgresQueue(database()).cancel(user.id, body.id)) {
      throw new HttpError(409, "The post is no longer scheduled or could not be found.");
    }
    return Response.json({ message: "Scheduled post cancelled." });
  } catch (error) { return errorResponse(error); }
}
