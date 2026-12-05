"use client";

import { useEffect, useState, type Dispatch, type SetStateAction } from "react";

export type MediaAsset = { blob: Blob; url: string; label: string; duration?: number; transcript?: string };
export type AssetSetter = Dispatch<SetStateAction<MediaAsset | null>>;

export function useMediaAsset() {
  const [asset, setAsset] = useState<MediaAsset | null>(null);
  const url = asset?.url;
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  return [asset, setAsset] as const;
}

export default function MediaPreview({ asset, onAsset, video, silent, filename, description }: {
  asset: MediaAsset; onAsset: AssetSetter; video?: boolean; silent?: boolean; filename: string; description?: string;
}) {
  const [reviewed, setReviewed] = useState(false);
  const [playbackError, setPlaybackError] = useState("");
  const approved = reviewed && !playbackError;
  function failed(message: string) {
    setPlaybackError(message);
    onAsset((current) => current?.url === asset.url ? { ...current, duration: undefined } : current);
  }
  function metadata(seconds: number) {
    if (!Number.isFinite(seconds) || seconds <= 0) {
      failed("The preview duration could not be read.");
      return;
    }
    onAsset((current) => current?.url === asset.url ? { ...current, duration: seconds } : current);
  }
  return <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-3">
    {video
      ? <video src={asset.url} controls muted={silent} playsInline preload="metadata"
          onLoadedMetadata={(event) => metadata(event.currentTarget.duration)}
          onError={() => failed("The video preview could not be played. Reload the preview or check your browser's MP4 support.")}
          aria-label={silent ? "Generated silent video preview" : "Video with soundtrack and voice-over preview"} className="max-h-80 w-full rounded-lg" />
      : <audio src={asset.url} controls preload="metadata"
          onLoadedMetadata={(event) => metadata(event.currentTarget.duration)}
          onError={() => failed("The audio preview could not be played. Check your browser's MP3 support and the provider result before generating again.")}
          aria-label={`Generated ${filename.startsWith("music") ? "music" : "voice-over"} preview`} className="w-full" />}
    {playbackError && <p role="alert" className="mt-2 text-xs text-red-700">{playbackError}</p>}
    {asset.transcript && <p className="mt-2 whitespace-pre-wrap text-xs text-slate-600">Source voice-over script (may be trimmed in a combined video): {asset.transcript}</p>}
    {description && <p className="mt-2 whitespace-pre-wrap text-xs text-slate-600">{description}</p>}
    <label className="mt-3 flex items-start gap-2 text-xs leading-5 text-slate-600">
      <input type="checkbox" checked={reviewed} disabled={!!playbackError} onChange={(event) => setReviewed(event.target.checked)} className="mt-1 accent-teal-700" />
      I reviewed this {video ? "video" : "audio"} and its suitability and rights for my intended use.
    </label>
    <a href={approved ? asset.url : undefined} download={filename} aria-disabled={!approved}
      onClick={(event) => { if (!approved) event.preventDefault(); }}
      className={`mt-3 inline-block rounded-lg px-3 py-2 text-sm font-semibold ${approved ? "bg-teal-800 text-white" : "bg-slate-200 text-slate-500"}`}>
      Download {video ? "video" : filename.startsWith("music") ? "music" : "voice-over"}
    </a>
  </div>;
}
