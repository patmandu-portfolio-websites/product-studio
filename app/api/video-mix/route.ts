import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { authRateLimit } from "@/lib/server/auth";
import { mediaAuthEnabled, mediaUser } from "@/lib/server/ai-media";
import { errorResponse, HttpError } from "@/lib/server/http";
import { mixVideo, readMixUpload } from "@/lib/server/video-mix";

let mixing = false;

export async function POST(request: Request) {
  let directory = "";
  let acquired = false;
  let response: Response;
  try {
    await mediaUser(request);
    if (mixing) throw new HttpError(503, "Video mixing is busy. Please try again shortly.");
    mixing = true;
    acquired = true;
    if (mediaAuthEnabled()) await authRateLimit("video-mix", 10);
    directory = await mkdtemp(join(tmpdir(), "product-studio-mix-"));
    const { files, settings } = await readMixUpload(request, directory);
    const output = join(directory, "finished.mp4");
    await mixVideo(files, settings, output, AbortSignal.any([request.signal, AbortSignal.timeout(90000)]));
    if ((await stat(output)).size > 55 * 1024 * 1024) throw new HttpError(413, "The finished video is too large to export.");
    const bytes = await readFile(output);
    response = new Response(new Uint8Array(bytes), {
      headers: { "Content-Type": "video/mp4", "Content-Disposition": 'attachment; filename="product-video-with-audio.mp4"', "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
    });
  } catch (error) { response = errorResponse(error); }
  finally {
    try { if (directory) await rm(directory, { recursive: true, force: true }); }
    catch (error) { response = errorResponse(error); }
    finally { if (acquired) mixing = false; }
  }
  return response;
}
