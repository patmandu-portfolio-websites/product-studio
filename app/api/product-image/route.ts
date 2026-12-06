import sharp from "sharp";
import { authRateLimit, currentUser } from "@/lib/server/auth";
import { assertOrigin, errorResponse, HttpError, readJson } from "@/lib/server/http";

export async function POST(request: Request) {
  try {
    if (process.env.NODE_ENV === "production" || process.env.AUTH_ENABLED === "true") {
      assertOrigin(request);
      await currentUser(request);
      await authRateLimit("ai-image", 10);
    } else if (request.headers.get("origin") !== new URL(request.url).origin) {
      throw new HttpError(403, "Request must come from this app.");
    }
    if (!process.env.OPENAI_API_KEY) {
      throw new HttpError(503, "Set OPENAI_API_KEY on the server to create AI images.");
    }
    const body = await readJson(request, 3 * 1024 * 1024);
    if (typeof body.prompt !== "string" || !body.prompt.trim() || body.prompt.length > 2000 ||
        typeof body.image !== "string" ||
        (body.image !== "" && !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(body.image))) {
      throw new HttpError(400, "Provide a scene description of up to 2000 characters and an optional post photo.");
    }
    if (body.image) {
      try {
        const photo = sharp(Buffer.from(body.image.split(",")[1], "base64"), { limitInputPixels: 16_000_000, failOn: "error" });
        const info = await photo.metadata();
        if (info.format !== "jpeg" || !info.width || !info.height) throw new Error("Invalid photo.");
        await photo.toBuffer();
      } catch {
        throw new HttpError(400, "The post photo could not be decoded.");
      }
    }
    const prompt = body.image
      ? `Create an image for a social post using the supplied reference photo. Match the depicted subjects, shapes, colors and existing text as closely as possible; do not assume the subject is a product. Do not add unrequested claims or endorsement text. Scene requested by the user:\n${body.prompt.trim()}`
      : body.prompt.trim();
    try {
      const response = await fetch(`https://api.openai.com/v1/images/${body.image ? "edits" : "generations"}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model: process.env.OPENAI_IMAGE_MODEL || "gpt-image-2.6-flare",
          prompt, n: 1, size: "1024x1024", quality: "medium", output_format: "jpeg",
          ...(body.image ? { images: [{ image_url: body.image }] } : {}),
        }),
        signal: AbortSignal.timeout(180000),
      });
      if (!response.ok) {
        console.error("OpenAI image request failed with HTTP status:", response.status);
        throw new HttpError(502, "OpenAI could not create the image. Check image-model access, API billing and the prompt.");
      }
      const result: unknown = await response.json();
      if (!result || typeof result !== "object" || !("data" in result) || !Array.isArray(result.data) || result.data.length !== 1) {
        throw new Error("Invalid image response.");
      }
      const item: unknown = result.data[0];
      if (!item || typeof item !== "object" || !("b64_json" in item) || typeof item.b64_json !== "string" ||
          !item.b64_json || item.b64_json.length > 8 * 1024 * 1024 || !/^[A-Za-z0-9+/]+={0,2}$/.test(item.b64_json)) {
        throw new Error("Missing or oversized image.");
      }
      const image = await sharp(Buffer.from(item.b64_json, "base64"), { limitInputPixels: 16_000_000, failOn: "error" })
        .rotate().flatten({ background: "#ffffff" }).jpeg({ quality: 90 }).toBuffer();
      if (image.length > 5 * 1024 * 1024) throw new Error("Oversized image.");
      return Response.json({ image: `data:image/jpeg;base64,${image.toString("base64")}` }, { headers: { "Cache-Control": "no-store" } });
    } catch (error) {
      if (error instanceof HttpError) throw error;
      console.error("AI image generation failed:", error instanceof Error ? error.name : "UnknownError");
      throw new HttpError(502, "Image creation was not confirmed. It may still incur API charges; no automatic retry was made.");
    }
  } catch (error) { return errorResponse(error); }
}
