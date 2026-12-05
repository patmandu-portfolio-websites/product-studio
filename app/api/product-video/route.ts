import { createHmac, timingSafeEqual } from "node:crypto";
import sharp from "sharp";
import { authRateLimit } from "@/lib/server/auth";
import { mediaAuthEnabled, mediaBytes, mediaFailure, mediaFetch, mediaUser, providerKey } from "@/lib/server/ai-media";
import { HttpError, readJson } from "@/lib/server/http";

type Prediction = { id: string; status: "starting" | "processing" | "succeeded" | "failed" | "canceled"; output?: string };

function prediction(value: unknown): Prediction {
  if (!value || typeof value !== "object" || !("id" in value) || typeof value.id !== "string" ||
      !/^[a-z0-9]{10,100}$/.test(value.id) || !("status" in value) ||
      (value.status !== "starting" && value.status !== "processing" && value.status !== "succeeded" &&
        value.status !== "failed" && value.status !== "canceled")) throw new Error("Invalid video job.");
  if (value.status === "succeeded" && (!("output" in value) || typeof value.output !== "string")) throw new Error("Missing video output.");
  return { id: value.id, status: value.status, output: "output" in value && typeof value.output === "string" ? value.output : undefined };
}

function sign(payload: string) {
  return createHmac("sha256", providerKey("REPLICATE_API_TOKEN")).update(`product-video:${payload}`).digest("base64url");
}

function createTicket(id: string, user: string) {
  const payload = Buffer.from(JSON.stringify({ id, user, expires: Date.now() + 24 * 60 * 60 * 1000 })).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

function verifyTicket(ticket: unknown, user: string) {
  if (typeof ticket !== "string" || ticket.length > 1000 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/.test(ticket)) {
    throw new HttpError(403, "Invalid video job ticket.");
  }
  const [payload, signature] = ticket.split(".");
  if (!timingSafeEqual(Buffer.from(signature, "base64url"), Buffer.from(sign(payload), "base64url"))) throw new HttpError(403, "Invalid video job ticket.");
  let value: unknown;
  try { value = JSON.parse(Buffer.from(payload, "base64url").toString()); }
  catch { throw new HttpError(403, "Invalid video job ticket."); }
  if (!value || typeof value !== "object" || !("id" in value) || typeof value.id !== "string" || !/^[a-z0-9]{10,100}$/.test(value.id) ||
      !("user" in value) || value.user !== user || !("expires" in value) || typeof value.expires !== "number" || value.expires <= Date.now()) {
    throw new HttpError(403, "The video job ticket expired or belongs to another account.");
  }
  return value.id;
}

async function getPrediction(id: string) {
  const response = await mediaFetch("Replicate", `https://api.replicate.com/v1/predictions/${id}`, {
    headers: { Authorization: `Bearer ${providerKey("REPLICATE_API_TOKEN")}` },
  });
  const result = prediction(await response.json());
  if (result.id !== id) throw new Error("Video job mismatch.");
  return result;
}

export async function POST(request: Request) {
  try {
    const user = await mediaUser(request);
    const body = await readJson(request, 8 * 1024 * 1024);
    if (body.action === "status") {
      const result = await getPrediction(verifyTicket(body.ticket, user));
      return Response.json({ status: result.status }, { headers: { "Cache-Control": "no-store" } });
    }
    if (body.action !== "create" || typeof body.prompt !== "string" || !body.prompt.trim() || body.prompt.length > 2000 ||
        typeof body.image !== "string" || (body.image && !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(body.image)) ||
        typeof body.seconds !== "number" || ![4, 6, 8].includes(body.seconds) ||
        (body.aspectRatio !== "16:9" && body.aspectRatio !== "9:16")) {
      throw new HttpError(400, "Provide a prompt, optional image, a 4, 6 or 8-second duration and a portrait or landscape format.");
    }
    let image = "";
    if (body.image) {
      try {
        const portrait = body.aspectRatio === "9:16";
        const bytes = await sharp(Buffer.from(body.image.split(",")[1], "base64"), { limitInputPixels: 16_000_000, failOn: "error" })
          .rotate().resize(portrait ? 720 : 1280, portrait ? 1280 : 720, { fit: "contain", background: "#ffffff" })
          .flatten({ background: "#ffffff" }).jpeg({ quality: 75 }).toBuffer();
        if (bytes.length >= 1024 * 1024) throw new Error("Reference exceeds data-URI limit.");
        image = `data:image/jpeg;base64,${bytes.toString("base64")}`;
      } catch { throw new HttpError(400, "The reference image could not be prepared. Choose a smaller JPG, PNG or WebP image."); }
    }
    if (mediaAuthEnabled()) await authRateLimit("ai-video", 5);
    const response = await mediaFetch("Replicate", "https://api.replicate.com/v1/models/google/veo-3.1-fast/predictions", {
      method: "POST",
      headers: { Authorization: `Bearer ${providerKey("REPLICATE_API_TOKEN")}`, "Content-Type": "application/json", "Cancel-After": "15m" },
      body: JSON.stringify({ input: { prompt: body.prompt.trim(), duration: Number(body.seconds), aspect_ratio: body.aspectRatio,
        resolution: "720p", generate_audio: false, ...(image ? { image } : {}) } }),
    });
    const result = prediction(await response.json());
    return Response.json({ ticket: createTicket(result.id, user), status: result.status }, { status: 202, headers: { "Cache-Control": "no-store" } });
  } catch (error) { return mediaFailure(error); }
}

export async function GET(request: Request) {
  const ticket = new URL(request.url).searchParams.get("ticket");
  try {
    const user = await mediaUser(request);
    const result = await getPrediction(verifyTicket(ticket, user));
    if (result.status !== "succeeded" || !result.output) throw new HttpError(409, "The video is not ready to download.");
    const url = new URL(result.output);
    if (url.protocol !== "https:" || url.username || url.password || url.port ||
        !(url.hostname === "replicate.delivery" || url.hostname.endsWith(".replicate.delivery"))) throw new Error("Invalid video output host.");
    const response = await mediaFetch("Replicate", url.href, {});
    const video = await mediaBytes(response, 50 * 1024 * 1024);
    if (video.length < 12 || video.subarray(4, 8).toString() !== "ftyp") throw new Error("Provider did not return MP4 video.");
    return new Response(new Uint8Array(video), {
      headers: { "Content-Type": "video/mp4", "Content-Disposition": 'attachment; filename="product-video.mp4"', "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
    });
  } catch (error) { return mediaFailure(error); }
}
