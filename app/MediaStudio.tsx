"use client";

import { useEffect, useState } from "react";

const JOB_KEY = "product-studio-video-job";
const inputClass = "mt-2 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm disabled:bg-slate-100";
const buttonClass = "mt-3 rounded-lg bg-teal-800 px-3 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:bg-slate-300";

async function mediaRequest(path: string, body?: object, signal?: AbortSignal) {
  const response = await fetch(path, {
    method: body ? "POST" : "GET",
    ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
    signal: signal || AbortSignal.timeout(195000),
  });
  if (!response.ok) {
    const result: unknown = await response.json();
    throw new Error(result && typeof result === "object" && "error" in result && typeof result.error === "string"
      ? result.error : "The media request failed. No automatic retry was made.");
  }
  return response;
}

function failureMessage(error: unknown) {
  return error instanceof Error && !["TimeoutError", "AbortError", "TypeError", "SyntaxError"].includes(error.name) ? error.message
    : "The result was not confirmed and may still incur charges. Check the provider dashboard before trying again.";
}

function videoStatus(value: unknown): string {
  if (!value || typeof value !== "object" || !("status" in value) ||
      (value.status !== "starting" && value.status !== "processing" && value.status !== "succeeded" &&
        value.status !== "failed" && value.status !== "canceled")) throw new Error("The server returned an invalid video status.");
  return value.status;
}

function MediaPreview({ url, video, filename, transcript, description }: { url: string; video?: boolean; filename: string; transcript?: string; description?: string }) {
  const [reviewed, setReviewed] = useState(false);
  const [playbackError, setPlaybackError] = useState("");
  const approved = reviewed && !playbackError;
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  return <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-3">
    {video
      ? <video src={url} controls muted playsInline preload="metadata" onError={() => setPlaybackError("The video preview could not be played. Load the preview again or check your browser's MP4 support.")} aria-label="Generated silent video preview" className="max-h-80 w-full rounded-lg" />
      : <audio src={url} controls preload="metadata" onError={() => setPlaybackError("The audio preview could not be played. Check your browser's MP3 support and the provider result before generating again.")} aria-label={`Generated ${filename.startsWith("music") ? "music" : "voice-over"} preview`} className="w-full" />}
    {playbackError && <p role="alert" className="mt-2 text-xs text-red-700">{playbackError}</p>}
    {transcript && <p className="mt-2 whitespace-pre-wrap text-xs text-slate-600">Generated voice-over transcript: {transcript}</p>}
    {description && <p className="mt-2 whitespace-pre-wrap text-xs text-slate-600">{description}</p>}
    <label className="mt-3 flex items-start gap-2 text-xs leading-5 text-slate-600">
      <input type="checkbox" checked={reviewed} disabled={!!playbackError} onChange={(event) => setReviewed(event.target.checked)} className="mt-1 accent-teal-700" />
      I reviewed this {video ? "video" : "audio"} and its suitability and rights for my intended use.
    </label>
    <a href={approved ? url : undefined} download={filename} aria-disabled={!approved}
      onClick={(event) => { if (!approved) event.preventDefault(); }}
      className={`mt-3 inline-block rounded-lg px-3 py-2 text-sm font-semibold ${approved ? "bg-teal-800 text-white" : "bg-slate-200 text-slate-500"}`}>
      Download {video ? "video" : filename.startsWith("music") ? "music" : "voice-over"}
    </a>
  </div>;
}

function VideoGenerator({ photo, image }: { photo: string; image: string }) {
  const [prompt, setPrompt] = useState("");
  const [reference, setReference] = useState("none");
  const [seconds, setSeconds] = useState(4);
  const [aspectRatio, setAspectRatio] = useState("9:16");
  const [ticket, setTicket] = useState("");
  const [status, setStatus] = useState("");
  const [jobPrompt, setJobPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const [pollingPaused, setPollingPaused] = useState(false);
  const pending = status === "starting" || status === "processing";

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      try {
        const saved = sessionStorage.getItem(JOB_KEY);
        if (!saved) return;
        const job: unknown = JSON.parse(saved);
        if (!job || typeof job !== "object" || !("ticket" in job) || typeof job.ticket !== "string" ||
            !("prompt" in job) || typeof job.prompt !== "string") throw new Error("The saved video job could not be read.");
        setTicket(job.ticket);
        setJobPrompt(job.prompt);
        setStatus("starting");
      } catch (failure) { setError(failureMessage(failure)); }
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!ticket || !pending || pollingPaused) return;
    const controller = new AbortController();
    let inFlight = false;
    const timer = window.setInterval(async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const response = await mediaRequest("/api/product-video", { action: "status", ticket }, AbortSignal.any([controller.signal, AbortSignal.timeout(45000)]));
        const next = videoStatus(await response.json());
        if (!controller.signal.aborted) setStatus(next);
      } catch (failure) {
        if (!controller.signal.aborted) {
          setError(`Status check failed: ${failureMessage(failure)} Use Check progress to resume; the video may still be rendering.`);
          setPollingPaused(true);
        }
      } finally { inFlight = false; }
    }, 15000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [ticket, pending, pollingPaused]);

  async function create() {
    setBusy(true);
    setError("");
    const submittedPrompt = prompt.trim();
    try {
      const response = await mediaRequest("/api/product-video", {
        action: "create", prompt: submittedPrompt, seconds, aspectRatio,
        image: reference === "product" ? photo : reference === "finished" ? image : "",
      });
      const result: unknown = await response.json();
      const next = videoStatus(result);
      if (!result || typeof result !== "object" || !("ticket" in result) || typeof result.ticket !== "string" || !result.ticket) throw new Error("Missing video job ticket.");
      setTicket(result.ticket);
      setJobPrompt(submittedPrompt);
      setStatus(next);
      setUrl("");
      setPollingPaused(false);
      try { sessionStorage.setItem(JOB_KEY, JSON.stringify({ ticket: result.ticket, prompt: submittedPrompt })); }
      catch { setError("The video started, but its job ticket could not be saved in this browser. Keep this tab open until you download it."); }
    } catch (failure) { setError(failureMessage(failure)); }
    finally { setBusy(false); }
  }

  async function check() {
    setBusy(true);
    setError("");
    try {
      const response = await mediaRequest("/api/product-video", { action: "status", ticket });
      setStatus(videoStatus(await response.json()));
      setPollingPaused(false);
    } catch (failure) { setError(`Status check failed: ${failureMessage(failure)}`); setPollingPaused(true); }
    finally { setBusy(false); }
  }

  function clearJob() {
    if (!window.confirm("Clearing this job does not cancel generation or its charges. Check Replicate first. Clear the saved job and preview?")) return;
    setTicket("");
    setStatus("");
    setJobPrompt("");
    setUrl("");
    setPollingPaused(false);
    setError("");
    try { sessionStorage.removeItem(JOB_KEY); }
    catch { setError("The saved job could not be removed from this browser. It may reappear after a reload."); }
  }

  async function loadPreview() {
    setBusy(true);
    setError("");
    try {
      const response = await mediaRequest(`/api/product-video?ticket=${encodeURIComponent(ticket)}`);
      const blob = await response.blob();
      if (blob.type !== "video/mp4" || !blob.size || blob.size > 50 * 1024 * 1024) throw new Error("The server returned an invalid video.");
      setUrl(URL.createObjectURL(blob));
    } catch (failure) { setError(failureMessage(failure)); }
    finally { setBusy(false); }
  }

  return <section aria-labelledby="video-heading" className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
    <p className="text-xs font-semibold uppercase tracking-wider text-teal-700">06 · Motion</p>
    <h2 id="video-heading" className="mt-1 text-xl font-semibold">AI video generator</h2>
    <p className="mt-2 text-xs leading-5 text-slate-600">Create a short, silent clip with Google Veo through Replicate. Download music and narration separately below.</p>
    <label htmlFor="video-prompt" className="mt-4 block text-sm font-medium">Video prompt</label>
    <textarea id="video-prompt" value={prompt} rows={4} maxLength={2000} disabled={busy || pending}
      onChange={(event) => setPrompt(event.target.value)} placeholder="A slow camera move around the product on a kitchen counter, warm morning light." className={inputClass} />
    <label htmlFor="video-reference" className="mt-3 block text-xs font-medium">Starting image</label>
    <select id="video-reference" value={reference} disabled={busy || pending} onChange={(event) => setReference(event.target.value)} className={inputClass}>
      <option value="none">No image (prompt only)</option>
      <option value="product" disabled={!photo}>Original product photo</option>
      <option value="finished" disabled={!image}>Current edited or reviewed AI image</option>
    </select>
    <div className="mt-3 grid grid-cols-2 gap-3">
      <label className="text-xs font-medium">Video duration
        <select value={seconds} disabled={busy || pending} onChange={(event) => setSeconds(Number(event.target.value))} className={inputClass}>
          {[4, 6, 8].map((value) => <option key={value} value={value}>{value} seconds</option>)}
        </select>
      </label>
      <label className="text-xs font-medium">Video format
        <select value={aspectRatio} disabled={busy || pending} onChange={(event) => setAspectRatio(event.target.value)} className={inputClass}>
          <option value="9:16">Portrait 9:16</option><option value="16:9">Landscape 16:9</option>
        </select>
      </label>
    </div>
    <p className="mt-3 text-xs leading-5 text-slate-500">Generating sends your prompt and selected image to Replicate/Google and incurs separate API charges. Images are padded to fit without cropping. AI can change products, labels and people; review for accuracy and unintended endorsements. Changing products does not change a video job already submitted.</p>
    <button type="button" onClick={create} disabled={busy || pending || !prompt.trim() || (reference === "product" && !photo) || (reference === "finished" && !image)} className={buttonClass}>
      {busy ? "Working..." : pending ? "Video is rendering..." : "Generate video"}
    </button>
    {ticket && <div className="mt-4 rounded-lg bg-teal-50 p-3 text-xs leading-5 text-teal-900">
      <p>Submitted prompt: {jobPrompt}</p>
      <p role="status">Video status: {status}</p>
      {pending && <p>Checked every 15 seconds while this tab is open. This can take several minutes.</p>}
      {(status === "failed" || status === "canceled") && <p role="alert">The provider did not complete this video. Check Replicate before trying again; charges may apply.</p>}
      <button type="button" onClick={check} disabled={busy} className="mt-2 font-semibold underline">Check progress</button>
      {status === "succeeded" && <button type="button" onClick={loadPreview} disabled={busy} className="ml-4 mt-2 font-semibold underline">Load video preview</button>}
      {(!pending || pollingPaused) && <button type="button" onClick={clearJob} disabled={busy} className="ml-4 mt-2 font-semibold underline">Clear saved job</button>}
      <p className="mt-2">Download promptly: Replicate removes API output files after about one hour. The job ticket is saved in this tab for reload recovery.</p>
    </div>}
    {error && <p role="alert" className="mt-3 text-xs text-red-700">{error}</p>}
    {url && <MediaPreview key={url} url={url} video filename="product-video.mp4" />}
  </section>;
}

function AudioGenerator({ music, wording }: { music: boolean; wording: string }) {
  const [text, setText] = useState("");
  const [facts, setFacts] = useState("");
  const [suggestion, setSuggestion] = useState("");
  const [seconds, setSeconds] = useState(15);
  const [approved, setApproved] = useState(false);
  const [busy, setBusy] = useState("");
  const [url, setUrl] = useState("");
  const [transcript, setTranscript] = useState("");
  const [error, setError] = useState("");

  async function draft() {
    setBusy("script");
    setError("");
    setSuggestion("");
    try {
      const response = await mediaRequest("/api/product-audio", { kind: "script", text: facts });
      const result: unknown = await response.json();
      if (!result || typeof result !== "object" || !("script" in result) || typeof result.script !== "string" ||
          !result.script.trim() || result.script.length > 1000) throw new Error("The server returned an invalid script draft.");
      setSuggestion(result.script);
    } catch (failure) { setError(failureMessage(failure)); }
    finally { setBusy(""); }
  }

  async function generate() {
    setBusy("audio");
    setError("");
    try {
      const response = await mediaRequest("/api/product-audio", { kind: music ? "music" : "voice", text, seconds, approved });
      const blob = await response.blob();
      if (blob.type !== "audio/mpeg" || !blob.size || blob.size > 8 * 1024 * 1024) throw new Error("The server returned invalid audio.");
      setUrl(URL.createObjectURL(blob));
      setTranscript(text);
    } catch (failure) { setError(failureMessage(failure)); }
    finally { setBusy(""); }
  }

  return <section aria-labelledby={music ? "music-heading" : "voice-heading"} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
    <p className="text-xs font-semibold uppercase tracking-wider text-teal-700">{music ? "07 · Soundtrack" : "08 · Narration"}</p>
    <h2 id={music ? "music-heading" : "voice-heading"} className="mt-1 text-xl font-semibold">{music ? "AI background music" : "AI voice-over"}</h2>
    {!music && <div className="mt-4 rounded-xl border border-teal-100 bg-teal-50/50 p-3">
      <h3 className="text-sm font-semibold">Get help drafting a script</h3>
      <label htmlFor="voice-facts" className="mt-2 block text-xs font-medium">Facts for the script</label>
      <textarea id="voice-facts" value={facts} disabled={!!busy} rows={3} maxLength={2000}
        onChange={(event) => { setFacts(event.target.value); setSuggestion(""); }} className={inputClass}
        placeholder="Enter only accurate product details to include in the narration." />
      <button type="button" disabled={!!busy || !wording} onClick={() => { setFacts(wording); setSuggestion(""); }}
        className="mt-2 text-xs font-semibold text-teal-800 underline disabled:text-slate-400">Use reviewed product wording</button>
      <p className="mt-2 text-xs leading-5 text-slate-500">Drafting sends these facts to OpenAI and may incur API charges. Review every suggestion.</p>
      <button type="button" disabled={!!busy || !facts.trim()} onClick={draft} className={buttonClass}>{busy === "script" ? "Drafting..." : "Draft voice-over script"}</button>
      {suggestion && <div className="mt-3 rounded-lg bg-white p-3">
        <p className="text-xs font-semibold text-teal-800">AI script suggestion</p>
        <p className="mt-2 whitespace-pre-wrap text-sm text-slate-700">{suggestion}</p>
        <button type="button" disabled={!!busy} onClick={() => { setText(suggestion); setApproved(false); setSuggestion(""); }}
          className="mt-2 text-sm font-semibold text-teal-800 underline">Use script draft</button>
      </div>}
    </div>}
    <label htmlFor={music ? "music-prompt" : "voice-script"} className="mt-4 block text-sm font-medium">{music ? "Describe your instrumental music" : "Voice-over script"}</label>
    <textarea id={music ? "music-prompt" : "voice-script"} value={text} rows={4} maxLength={2000} disabled={!!busy}
      onChange={(event) => { setText(event.target.value); setApproved(false); }} className={inputClass}
      placeholder={music ? "Warm acoustic guitar, gentle upbeat rhythm, suitable behind a product presentation, no vocals." : "Write or review the exact words you want spoken."} />
    {music ? <label className="mt-3 block text-xs font-medium">Music duration
      <select value={seconds} disabled={!!busy} onChange={(event) => setSeconds(Number(event.target.value))} className={inputClass}>
        {[10, 15, 30, 60].map((value) => <option key={value} value={value}>{value} seconds</option>)}
      </select>
    </label> : <label className="mt-3 flex items-start gap-2 text-xs leading-5 text-slate-600">
      <input type="checkbox" checked={approved} disabled={!!busy || !text.trim()} onChange={(event) => setApproved(event.target.checked)} className="mt-1 accent-teal-700" />
      I reviewed and approved this script for voice-over generation.
    </label>}
    <p className="mt-3 text-xs leading-5 text-slate-500">{music
      ? "Generating sends this description to ElevenLabs and incurs API charges. Instrumental output is requested. Check your plan's commercial-use rights; do not request copyrighted songs or artist imitation."
      : "Generating sends this script to ElevenLabs using the voice configured on your server and incurs API charges. This is AI speech, not a real person's endorsement. Disclose AI narration where required and use only a voice you have rights to use."}</p>
    <button type="button" onClick={generate} disabled={!!busy || !text.trim() || (!music && !approved)} className={buttonClass}>
      {busy === "audio" ? "Generating audio..." : music ? "Generate music" : "Generate voice-over"}
    </button>
    {error && <p role="alert" className="mt-3 text-xs text-red-700">{error}</p>}
    {url && <MediaPreview key={url} url={url} filename={music ? "music.mp3" : "voice-over.mp3"} transcript={music ? undefined : transcript} description={music ? `Music prompt: ${transcript}` : undefined} />}
  </section>;
}

export default function MediaStudio({ photo, image, wording }: { photo: string; image: string; wording: string }) {
  return <div className="mt-8">
    <h2 className="text-2xl font-semibold">Video and audio studio</h2>
    <p className="mt-2 text-sm text-slate-600">Preview and download each file separately for manual editing and posting. These files are not combined or scheduled by the app.</p>
    <p className="mt-1 text-xs text-slate-500">Sign in using the scheduling panel above to generate media in production. Download previews before leaving this page; audio files are not saved to the library.</p>
    <div className="mt-5 grid items-start gap-6 lg:grid-cols-3">
      <VideoGenerator photo={photo} image={image} />
      <AudioGenerator music wording="" />
      <AudioGenerator music={false} wording={wording} />
    </div>
  </div>;
}
