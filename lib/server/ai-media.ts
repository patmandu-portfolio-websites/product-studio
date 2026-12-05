import { currentUser } from "./auth";
import { assertOrigin, errorResponse, HttpError } from "./http";

export async function mediaUser(request: Request) {
  if (process.env.NODE_ENV === "production" || process.env.AUTH_ENABLED === "true") {
    if (request.method !== "GET") assertOrigin(request);
    return (await currentUser(request)).id;
  }
  if (request.method !== "GET" && request.headers.get("origin") !== new URL(request.url).origin) {
    throw new HttpError(403, "Request must come from this app.");
  }
  return "development";
}

export function mediaAuthEnabled() {
  return process.env.NODE_ENV === "production" || process.env.AUTH_ENABLED === "true";
}

export function providerKey(name: string) {
  const key = process.env[name];
  if (!key) throw new HttpError(503, `Set ${name} on the server to enable this generator.`);
  return key;
}

export async function mediaFetch(provider: string, url: string, init: RequestInit) {
  const response = await fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(180000) });
  if (!response.ok) {
    console.error(`${provider} media request failed with HTTP status:`, response.status);
    throw new HttpError(502, `${provider} could not complete the request. Check API billing, model access and your input. No automatic retry was made.`);
  }
  return response;
}

export async function mediaBytes(response: Response, maxBytes: number) {
  if (!response.body) throw new Error("Missing media body.");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > maxBytes) {
      await reader.cancel();
      throw new Error("Provider output is too large.");
    }
    chunks.push(value);
  }
  if (!length) throw new Error("Provider output is empty.");
  return Buffer.concat(chunks);
}

export function mediaFailure(error: unknown) {
  if (error instanceof HttpError) return errorResponse(error);
  console.error("Media generation was not confirmed:", error instanceof Error ? error.name : "UnknownError");
  return errorResponse(new HttpError(502, "The media result was not confirmed and may still incur charges. No automatic retry was made. Check the provider dashboard before generating again."));
}
