"use client";

import Image from "next/image";
import { useLayoutEffect, useRef, useState } from "react";

export default function AiImages({ photo, sourceId, onUse }: { photo: string; sourceId: number; onUse: (image: string) => void }) {
  const [prompt, setPrompt] = useState("");
  const [usePhoto, setUsePhoto] = useState(false);
  const [draft, setDraft] = useState("");
  const [reviewed, setReviewed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [source, setSource] = useState(sourceId);
  const generation = useRef(0);
  useLayoutEffect(() => {
    generation.current++;
  }, [sourceId]);
  if (source !== sourceId) {
    setSource(sourceId);
    setDraft("");
    setReviewed(false);
    setUsePhoto(false);
    setError("");
  }

  function clearDraft() {
    setDraft("");
    setReviewed(false);
    setError("");
  }

  async function generate() {
    const requestId = generation.current;
    clearDraft();
    setBusy(true);
    try {
      const response = await fetch("/api/product-image", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt, image: usePhoto ? photo : "" }),
        signal: AbortSignal.timeout(195000),
      });
      const result: unknown = await response.json();
      if (!response.ok) {
        throw new Error(result && typeof result === "object" && "error" in result && typeof result.error === "string"
          ? result.error : "Could not create the image.");
      }
      if (!result || typeof result !== "object" || !("image" in result) || typeof result.image !== "string" ||
          !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(result.image)) {
        throw new Error("The server returned an invalid image.");
      }
      if (generation.current !== requestId) throw new Error("The selected product photo changed. Generate a new scene for the current product.");
      setDraft(result.image);
    } catch (failure) {
      setError(failure instanceof Error && failure.name !== "TimeoutError" ? failure.message
        : "Image creation was not confirmed and may still incur charges. No automatic retry was made.");
    } finally { setBusy(false); }
  }

  return (
    <div className="mt-6 border-t border-slate-200 pt-5">
      <h3 className="text-sm font-semibold">Create an AI image</h3>
      <p className="mt-1 text-xs leading-5 text-slate-600">Describe a new image, or use your product photo to create a lifestyle scene.</p>
      <label htmlFor="image-prompt" className="mt-3 block text-xs font-medium">Describe your image or scene</label>
      <textarea id="image-prompt" value={prompt} disabled={busy} maxLength={2000} rows={4}
        onChange={(event) => { setPrompt(event.target.value); clearDraft(); }}
        placeholder="An adult holding the product in a bright kitchen, warm natural light, no added text."
        className="mt-2 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
      <label className="mt-3 flex items-start gap-2 text-xs leading-5 text-slate-600">
        <input type="checkbox" checked={usePhoto} disabled={busy || !photo}
          onChange={(event) => { setUsePhoto(event.target.checked); clearDraft(); }} className="mt-1 accent-teal-700" />
        Use the selected product photo as a reference
      </label>
      <p className="mt-2 text-xs leading-5 text-slate-500">Generating sends your prompt and, if checked, your product photo to OpenAI. API charges are separate from ChatGPT subscriptions. AI may change labels, packaging and people; it does not preserve original pixels or establish a real endorsement.</p>
      <button type="button" disabled={busy || !prompt.trim() || (usePhoto && !photo)} onClick={generate}
        className="mt-3 rounded-lg border border-teal-700 px-3 py-2 text-sm font-semibold text-teal-800 disabled:opacity-50">
        {busy ? "Creating image (may take a few minutes)..." : "Generate image"}
      </button>
      {error && <p role="alert" className="mt-3 text-xs text-red-700">{error}</p>}
      {draft && <div className="mt-4">
        <div className="relative h-72 overflow-hidden rounded-xl bg-slate-100">
          <Image src={draft} alt="AI-generated scene draft for review" fill unoptimized sizes="(max-width: 900px) 100vw, 700px" className="object-contain" />
        </div>
        <label className="mt-3 flex items-start gap-2 text-xs leading-5 text-slate-600">
          <input type="checkbox" checked={reviewed} onChange={(event) => setReviewed(event.target.checked)} className="mt-1 accent-teal-700" />
          I reviewed the generated image, including product details, labels and any people, and approve its use.
        </label>
        <button type="button" disabled={!reviewed} onClick={() => { onUse(draft); setDraft(""); setReviewed(false); }}
          className="mt-3 rounded-lg bg-teal-800 px-3 py-2 text-sm font-semibold text-white disabled:bg-slate-300">Use reviewed image</button>
      </div>}
    </div>
  );
}
