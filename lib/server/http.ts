import { configuredOrigin } from "./database";

export class HttpError extends Error {
  constructor(public readonly status: number, message: string) { super(message); }
}

export function assertOrigin(request: Request) {
  if (request.headers.get("origin") !== configuredOrigin()) throw new HttpError(403, "Request origin was rejected.");
}

export function errorResponse(error: unknown) {
  if (error instanceof HttpError) return Response.json({ error: error.message }, { status: error.status });
  console.error("Server operation failed:", error instanceof Error ? error.name : "UnknownError");
  return Response.json({ error: "The service is unavailable. Please try again." }, { status: 503 });
}

export async function readJson(request: Request, maxBytes: number): Promise<Record<string, unknown>> {
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json") throw new HttpError(415, "Send JSON.");
  if (!request.body) throw new HttpError(400, "Missing request body.");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > maxBytes) {
      await reader.cancel();
      throw new HttpError(413, "Request is too large.");
    }
    chunks.push(value);
  }
  let value: unknown;
  try { value = JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw new HttpError(400, "Invalid JSON."); }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new HttpError(400, "Invalid JSON.");
  return value as Record<string, unknown>;
}
