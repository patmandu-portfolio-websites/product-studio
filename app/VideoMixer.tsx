"use client";

import { useLayoutEffect, useRef, useState } from "react";
import MediaPreview, { useMediaAsset, type MediaAsset } from "./MediaPreview";

export default function VideoMixer({ video, music, voice }: { video: MediaAsset | null; music: MediaAsset | null; voice: MediaAsset | null }) {
  const [includeMusic, setIncludeMusic] = useState(true);
  const [includeVoice, setIncludeVoice] = useState(true);
  const [musicVolume, setMusicVolume] = useState(30);
  const [voiceVolume, setVoiceVolume] = useState(100);
  const [ducking, setDucking] = useState(true);
  const [trimVoice, setTrimVoice] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useMediaAsset();
  const chosenMusic = includeMusic ? music : null;
  const chosenVoice = includeVoice ? voice : null;
  const sources = JSON.stringify([video?.url, chosenMusic?.url, chosenVoice?.url]);
  const signature = JSON.stringify([sources, musicVolume, voiceVolume, ducking, trimVoice]);
  const [previousSources, setPreviousSources] = useState(sources);
  const [previousSignature, setPreviousSignature] = useState(signature);
  const generation = useRef(0);
  useLayoutEffect(() => { generation.current++; }, [signature]);
  if (previousSources !== sources) {
    setPreviousSources(sources);
    setTrimVoice(false);
  }
  if (previousSignature !== signature) {
    setPreviousSignature(signature);
    setResult(null);
  }
  const ready = !!video?.duration && !!(chosenMusic || chosenVoice) &&
    (!chosenMusic || !!chosenMusic.duration) && (!chosenVoice || !!chosenVoice.duration);
  const longerVoice = !!video?.duration && !!chosenVoice?.duration && chosenVoice.duration > video.duration + 0.05;

  async function combine() {
    if (!video || !ready) {
      setError("Load a playable video and the selected audio previews first.");
      return;
    }
    const requestId = generation.current;
    setBusy(true);
    setError("");
    try {
      const body = new FormData();
      body.append("video", video.blob, "video.mp4");
      if (chosenMusic) body.append("music", chosenMusic.blob, "music.mp3");
      if (chosenVoice) body.append("voice", chosenVoice.blob, "voice.mp3");
      body.append("settings", JSON.stringify({ musicVolume: musicVolume / 100, voiceVolume: voiceVolume / 100, ducking, trimVoice }));
      const response = await fetch("/api/video-mix", { method: "POST", body, signal: AbortSignal.timeout(240000) });
      if (!response.ok) {
        const failure: unknown = await response.json();
        throw new Error(failure && typeof failure === "object" && "error" in failure && typeof failure.error === "string"
          ? failure.error : "The combined video could not be created.");
      }
      const blob = await response.blob();
      if (blob.type !== "video/mp4" || !blob.size || blob.size > 55 * 1024 * 1024) throw new Error("The server returned an invalid combined video.");
      if (generation.current !== requestId) throw new Error("A source or mix setting changed. Combine the current selection again.");
      setResult({ blob, url: URL.createObjectURL(blob), label: "Combined video", transcript: chosenVoice?.transcript });
    } catch (failure) {
      setError(failure instanceof Error && !["TypeError", "SyntaxError", "TimeoutError", "AbortError"].includes(failure.name)
        ? failure.message : "Mixing was interrupted or timed out. Your original files are unchanged; try combining again.");
    } finally { setBusy(false); }
  }

  return <section aria-labelledby="mix-heading" className="mt-6 rounded-2xl border border-teal-200 bg-white p-5 shadow-sm">
    <p className="text-xs font-semibold uppercase tracking-wider text-teal-700">09 · Bring it together</p>
    <h2 id="mix-heading" className="mt-1 text-xl font-semibold">Add audio to your video</h2>
    <p className="mt-2 text-sm text-slate-600">Load the generated video preview above, then generate music and/or a voice-over. Combine the selected tracks into one downloadable MP4.</p>
    {video && <p className="mt-3 text-xs text-slate-600">Video: {video.label}{video.duration ? ` (${video.duration.toFixed(2)} seconds)` : " (loading duration...)"}</p>}
    <div className="mt-4 grid gap-5 sm:grid-cols-2">
      <div>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" checked={!!music && includeMusic} disabled={busy || !music} onChange={(event) => setIncludeMusic(event.target.checked)} className="mt-1 accent-teal-700" />
          Include generated soundtrack
        </label>
        {music && <p className="mt-1 text-xs text-slate-500">{music.label}</p>}
        <label htmlFor="mix-music-volume" className="mt-3 block text-xs font-medium">Music volume: {musicVolume}%</label>
        <input id="mix-music-volume" type="range" min="0" max="100" value={musicVolume} disabled={busy || !chosenMusic}
          onChange={(event) => setMusicVolume(Number(event.target.value))} className="mt-2 w-full accent-teal-700" />
      </div>
      <div>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" checked={!!voice && includeVoice} disabled={busy || !voice} onChange={(event) => setIncludeVoice(event.target.checked)} className="mt-1 accent-teal-700" />
          Include generated AI voice-over
        </label>
        {voice && <p className="mt-1 text-xs text-slate-500">{voice.label}</p>}
        <label htmlFor="mix-voice-volume" className="mt-3 block text-xs font-medium">Voice-over volume: {voiceVolume}%</label>
        <input id="mix-voice-volume" type="range" min="0" max="100" value={voiceVolume} disabled={busy || !chosenVoice}
          onChange={(event) => setVoiceVolume(Number(event.target.value))} className="mt-2 w-full accent-teal-700" />
      </div>
    </div>
    <label className="mt-4 flex items-start gap-2 text-xs leading-5 text-slate-600">
      <input type="checkbox" checked={ducking} disabled={busy || !chosenMusic || !chosenVoice} onChange={(event) => setDucking(event.target.checked)} className="mt-1 accent-teal-700" />
      Automatically lower the music during narration
    </label>
    <p className="mt-3 text-xs leading-5 text-slate-500">The video keeps its original length and visual frames. Music loops if short and is trimmed if long. Short narration is followed by silence; longer narration is trimmed. The original video&apos;s audio is replaced. Mixing uploads the selected files to this app&apos;s server, not an AI provider, and does not incur new AI generation charges.</p>
    {longerVoice && <label className="mt-3 flex items-start gap-2 rounded-lg bg-amber-50 p-3 text-xs leading-5 text-amber-900">
      <input type="checkbox" checked={trimVoice} disabled={busy} onChange={(event) => setTrimVoice(event.target.checked)} className="mt-1 accent-teal-700" />
      The voice-over is longer than the video. I agree to trim it at the end of the video; words may be cut off. I can instead generate a shorter script.
    </label>}
    <button type="button" onClick={combine} disabled={busy || !ready || (longerVoice && !trimVoice)}
      className="mt-4 rounded-lg bg-teal-800 px-4 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:bg-slate-300">
      {busy ? "Combining video and audio..." : "Combine video and audio"}
    </button>
    {!ready && <p className="mt-2 text-xs text-slate-500">Load playable video and selected audio previews above first.</p>}
    {error && <p role="alert" className="mt-3 text-xs text-red-700">{error}</p>}
    {result && <MediaPreview key={result.url} asset={result} onAsset={setResult} video filename="product-video-with-audio.mp4" description="Listen to and review the final mix before downloading. Changing any source or mix setting clears this draft." />}
  </section>;
}
