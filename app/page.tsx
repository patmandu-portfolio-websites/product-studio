"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import SocialScheduling from "./SocialScheduling";
import AiImages from "./AiImages";
import MediaStudio from "./MediaStudio";
import StudioIcon from "./StudioIcon";

type Product = {
  id: string;
  name: string;
  image: string;
  copy: string;
};

const STORAGE_KEY = "product-studio-library";
const BACKGROUNDS = [
  { name: "Warm paper", start: "#f7e9d8", end: "#e9c9a7" },
  { name: "Soft sage", start: "#e3eee3", end: "#b9d1c0" },
  { name: "Sky wash", start: "#e3f0f8", end: "#b6d6e8" },
  { name: "Lilac haze", start: "#eee8f8", end: "#d0c0e8" },
  { name: "Clean white", start: "#ffffff", end: "#f1f3f5" },
];

function createCaptionDrafts(product: Product) {
  return [
    `${product.name}: ${product.copy}`,
    `In focus: ${product.name}. ${product.copy}`,
    `Worth sharing: ${product.name}. ${product.copy}`,
  ];
}

async function preparePhoto(file: File): Promise<string> {
  const image = await createImageBitmap(file);
  const scale = Math.min(1, 1000 / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  const context = canvas.getContext("2d");

  if (!context) {
    image.close();
    throw new Error("Your browser could not prepare this image.");
  }

  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  return canvas.toDataURL("image/jpeg", 0.88);
}

async function replaceBackground(
  source: string,
  colors: { start: string; end: string },
  tolerance: number,
): Promise<string> {
  const image = new window.Image();
  image.src = source;
  await image.decode();

  const sourceCanvas = document.createElement("canvas");
  sourceCanvas.width = image.naturalWidth;
  sourceCanvas.height = image.naturalHeight;
  const sourceContext = sourceCanvas.getContext("2d", {
    willReadFrequently: true,
  });
  const outputCanvas = document.createElement("canvas");
  outputCanvas.width = image.naturalWidth;
  outputCanvas.height = image.naturalHeight;
  const outputContext = outputCanvas.getContext("2d");

  if (!sourceContext || !outputContext) {
    throw new Error("Your browser could not edit this image.");
  }

  sourceContext.drawImage(image, 0, 0);
  const pixels = sourceContext.getImageData(
    0,
    0,
    sourceCanvas.width,
    sourceCanvas.height,
  );
  const { data } = pixels;
  const width = sourceCanvas.width;
  const height = sourceCanvas.height;
  const count = width * height;
  const seen = new Uint8Array(count);
  const queue = new Int32Array(count);
  let head = 0;
  let tail = 0;
  const cornerIndices = [0, width - 1, (height - 1) * width, count - 1];
  const reference = [0, 0, 0];

  for (const index of cornerIndices) {
    reference[0] += data[index * 4];
    reference[1] += data[index * 4 + 1];
    reference[2] += data[index * 4 + 2];
  }
  for (let channel = 0; channel < 3; channel += 1) {
    reference[channel] /= cornerIndices.length;
  }

  const maxDistance = tolerance * tolerance * 3;
  for (let x = 0; x < width; x += 1) {
    queue[tail++] = x;
    seen[x] = 1;
    const bottom = (height - 1) * width + x;
    if (!seen[bottom]) {
      queue[tail++] = bottom;
      seen[bottom] = 1;
    }
  }
  for (let y = 1; y < height - 1; y += 1) {
    const left = y * width;
    const right = left + width - 1;
    if (!seen[left]) {
      queue[tail++] = left;
      seen[left] = 1;
    }
    if (!seen[right]) {
      queue[tail++] = right;
      seen[right] = 1;
    }
  }

  while (head < tail) {
    const index = queue[head++];
    const offset = index * 4;
    const red = data[offset] - reference[0];
    const green = data[offset + 1] - reference[1];
    const blue = data[offset + 2] - reference[2];

    if (red * red + green * green + blue * blue > maxDistance) continue;

    data[offset + 3] = 0;
    const x = index % width;
    const y = Math.floor(index / width);
    const neighbors = [
      x > 0 ? index - 1 : -1,
      x < width - 1 ? index + 1 : -1,
      y > 0 ? index - width : -1,
      y < height - 1 ? index + width : -1,
    ];

    for (const neighbor of neighbors) {
      if (neighbor >= 0 && !seen[neighbor]) {
        seen[neighbor] = 1;
        queue[tail++] = neighbor;
      }
    }
  }

  sourceContext.putImageData(pixels, 0, 0);
  const gradient = outputContext.createLinearGradient(
    0,
    0,
    outputCanvas.width,
    outputCanvas.height,
  );
  gradient.addColorStop(0, colors.start);
  gradient.addColorStop(1, colors.end);
  outputContext.fillStyle = gradient;
  outputContext.fillRect(0, 0, outputCanvas.width, outputCanvas.height);
  outputContext.drawImage(sourceCanvas, 0, 0);
  return outputCanvas.toDataURL("image/png");
}

export default function Home() {
  const [products, setProducts] = useState<Product[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [photo, setPhoto] = useState("");
  const [productName, setProductName] = useState("");
  const [approvedCopy, setApprovedCopy] = useState("");
  const [copyReviewed, setCopyReviewed] = useState(false);
  const [backgroundIndex, setBackgroundIndex] = useState(0);
  const [tolerance, setTolerance] = useState(48);
  const [editedPhoto, setEditedPhoto] = useState("");
  const [aiPhoto, setAiPhoto] = useState("");
  const [visualRevision, setVisualRevision] = useState(0);
  const finishedPhoto = aiPhoto || editedPhoto;
  const [caption, setCaption] = useState("");
  const [error, setError] = useState("");
  const [description, setDescription] = useState("");
  const [includePhoto, setIncludePhoto] = useState(false);
  const [aiWording, setAiWording] = useState("");
  const [aiError, setAiError] = useState("");
  const [generating, setGenerating] = useState(false);
  const generation = useRef(0);

  const selectedProduct = products.find((product) => product.id === selectedId);
  const drafts = useMemo(
    () => (selectedProduct ? createCaptionDrafts(selectedProduct) : []),
    [selectedProduct],
  );

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      try {
        const saved = window.localStorage.getItem(STORAGE_KEY);
        if (saved) {
          const parsed: unknown = JSON.parse(saved);
          if (
            !Array.isArray(parsed) ||
            !parsed.every(
              (item) =>
                typeof item.id === "string" &&
                typeof item.name === "string" &&
                typeof item.image === "string" &&
                typeof item.copy === "string",
            )
          ) {
            throw new Error("The saved content library has an unexpected format.");
          }
          setProducts(parsed as Product[]);
        }
      } catch (loadError) {
        setError(
          loadError instanceof Error
            ? loadError.message
            : "Could not load your saved content library.",
        );
      }
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!photo) return;

    let active = true;
    replaceBackground(photo, BACKGROUNDS[backgroundIndex], tolerance)
      .then((result) => {
        if (active) setEditedPhoto(result);
      })
      .catch((editError: unknown) => {
        if (active) {
          setError(
            editError instanceof Error
              ? editError.message
              : "Could not replace the background.",
          );
        }
      });

    return () => {
      active = false;
    };
  }, [photo, backgroundIndex, tolerance]);

  function resetAiDraft() {
    generation.current += 1;
    setAiWording("");
    setAiError("");
    setGenerating(false);
  }

  function selectProduct(product: Product) {
    setAiPhoto("");
    setVisualRevision((revision) => revision + 1);
    resetAiDraft();
    setDescription("");
    setIncludePhoto(false);
    setSelectedId(product.id);
    setPhoto(product.image);
    if (product.image !== photo) setEditedPhoto("");
    setProductName(product.name);
    setApprovedCopy(product.copy);
    setCopyReviewed(true);
    setCaption("");
    setError("");
  }

  async function selectPhoto(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    setError("");
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      setError("Choose a JPG, PNG, or WebP image.");
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setError("Choose an image no larger than 10 MB.");
      return;
    }

    try {
      const prepared = await preparePhoto(file);
      setAiPhoto("");
      setVisualRevision((revision) => revision + 1);
      resetAiDraft();
      setDescription("");
      setIncludePhoto(false);
      setPhoto(prepared);
      if (prepared !== photo) setEditedPhoto("");
      setProductName(file.name.replace(/\.[^.]+$/, ""));
      setApprovedCopy("");
      setCopyReviewed(false);
      setSelectedId("");
      setCaption("");
    } catch (photoError) {
      setError(
        photoError instanceof Error
          ? photoError.message
          : "Could not open this image.",
      );
    }
  }

  function persistProducts(nextProducts: Product[]) {
    setProducts(nextProducts);
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(nextProducts));
      setError("");
    } catch {
      setError("Could not save your library. Try removing a saved post or photo.");
    }
  }

  function saveProduct() {
    const name = productName.trim();
    const copy = approvedCopy.trim();
    if (!photo || !name || !copy || !copyReviewed) return;

    const product: Product = {
      id: selectedId || crypto.randomUUID(),
      name,
      image: photo,
      copy,
    };
    persistProducts([
      product,
      ...products.filter((item) => item.id !== product.id),
    ]);
    setSelectedId(product.id);
    setError("");
  }

  function deleteProduct(id: string) {
    persistProducts(products.filter((product) => product.id !== id));
    if (selectedId === id) {
      setAiPhoto("");
      setVisualRevision((revision) => revision + 1);
      resetAiDraft();
      setDescription("");
      setIncludePhoto(false);
      setSelectedId("");
      setPhoto("");
      setEditedPhoto("");
      setProductName("");
      setApprovedCopy("");
      setCopyReviewed(false);
      setCaption("");
    }
  }

  async function generateWording() {
    if (!description.trim() && !(includePhoto && photo)) return;
    const requestId = ++generation.current;
    setGenerating(true);
    setAiError("");
    setAiWording("");
    try {
      const response = await fetch("/api/marketing-wording", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: productName,
          description,
          image: includePhoto ? photo : "",
        }),
      });
      const result: unknown = await response.json();
      if (!response.ok) {
        throw new Error(
          result && typeof result === "object" && "error" in result && typeof result.error === "string"
            ? result.error
            : "Could not generate wording. Please try again.",
        );
      }
      if (!result || typeof result !== "object" || !("wording" in result) || typeof result.wording !== "string") {
        throw new Error("Received an invalid wording response.");
      }
      if (requestId === generation.current) setAiWording(result.wording);
    } catch (generationError) {
      if (requestId === generation.current) {
        setAiError(generationError instanceof Error ? generationError.message : "Could not generate wording.");
      }
    } finally {
      if (requestId === generation.current) setGenerating(false);
    }
  }

  function downloadCaption() {
    if (!caption) return;
    const url = URL.createObjectURL(
      new Blob([caption], { type: "text/plain;charset=utf-8" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = `${productName || "post"}-caption.txt`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <main className="studio-page">
        <div className="studio-page-heading">
          <div>
            <p className="studio-eyebrow">CONTENT WORKSPACE</p>
            <h1 className="studio-page-title">Create something <span className="studio-editorial">worth sharing.</span></h1>
            <p className="studio-page-description">Your ideas, visuals and words in one place. Create a draft for an announcement, event, tip or anything you want to share.</p>
          </div>
          <div className="studio-heading-actions">
            <span className="studio-pill">Browser-local library</span>
            <Link href="/dashboard" className="studio-secondary">View analytics <span aria-hidden="true">↗</span></Link>
          </div>
        </div>
        <h3 id="workflow-heading" className="studio-workflow-heading">Your content workflow</h3>
        <nav className="studio-toolbar studio-workflow" aria-labelledby="workflow-heading">
          <a href="#library-heading" className="studio-secondary"><StudioIcon name="library" /> 01 <span>Content</span></a>
          <a href="#editor-heading" className="studio-secondary"><StudioIcon name="photo" /> 02 <span>Visuals</span></a>
          <a href="#caption-heading" className="studio-secondary"><StudioIcon name="wording" /> 03 <span>Captions</span></a>
          <a href="#schedule-heading" className="studio-secondary"><StudioIcon name="calendar" /> 04 <span>Publish</span></a>
        </nav>

        {error && (
          <p role="alert" className="mb-5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            {error}
          </p>
        )}

        <div className="studio-workspace-grid">
          <aside className="studio-panel studio-library border border-slate-200 bg-white p-5">
            <div className="studio-panel-header">
              <div>
                <h2 id="library-heading" className="font-semibold">Content library</h2>
                <p className="mt-1 text-xs text-slate-500">{products.length} saved drafts</p>
              </div>
              <span className="flex size-8 items-center justify-center rounded-lg bg-teal-50 text-sm font-semibold text-teal-800">
                {products.length}
              </span>
            </div>

            {products.length ? (
              <ul className="mt-5 space-y-2">
                {products.map((product) => (
                  <li key={product.id}>
                    <div className={`flex items-center gap-3 rounded-xl border p-2 ${selectedId === product.id ? "border-teal-300 bg-teal-50" : "border-transparent hover:bg-slate-50"}`}>
                      <button
                        type="button"
                        onClick={() => selectProduct(product)}
                        className="flex min-w-0 flex-1 items-center gap-3 text-left"
                        aria-pressed={selectedId === product.id}
                      >
                        <span className="relative size-12 shrink-0 overflow-hidden rounded-lg bg-slate-100">
                          <Image src={product.image} alt="" fill unoptimized sizes="48px" className="object-cover" />
                        </span>
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-medium">{product.name}</span>
                          <span className="block truncate text-xs text-slate-500">Reviewed wording saved</span>
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteProduct(product.id)}
                        aria-label={`Delete ${product.name}`}
                        className="rounded-md px-2 py-1 text-xs text-slate-400 hover:bg-white hover:text-red-700"
                      >
                        ×
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="mt-5 rounded-xl border border-dashed border-slate-300 px-4 py-6 text-center">
                <span className="studio-illustration studio-illustration-small"><StudioIcon name="library" /></span>
                <p className="text-sm font-medium text-slate-700">Your next post starts here</p>
                <p className="mt-1 text-xs leading-5 text-slate-500">Add a photo and reviewed wording to save content for your next post.</p>
              </div>
            )}

            <div className="mt-5 border-t border-slate-100 pt-4">
              <label htmlFor="product-photo" className="block text-sm font-medium">Add a post photo</label>
              <input
                id="product-photo"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={selectPhoto}
                aria-describedby="photo-help"
                className="mt-2 block w-full text-xs text-slate-600 file:mr-2 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:text-xs file:font-semibold file:text-slate-700 hover:file:bg-slate-200"
              />
              <p id="photo-help" className="mt-2 text-xs leading-5 text-slate-500">JPG, PNG, or WebP · up to 10 MB</p>
            </div>
          </aside>

          <div className="studio-editor-grid">
            <section aria-labelledby="editor-heading" className="studio-panel border border-slate-200 bg-white p-5 sm:p-6">
              <div className="studio-panel-header">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-teal-700">01 · Visuals</p>
                  <h2 id="editor-heading" className="mt-1 text-xl font-semibold">Photo editor</h2>
                </div>
                <span className="rounded-full bg-slate-100 px-3 py-1 text-xs text-slate-600">Background studio</span>
              </div>

              <div className="relative mt-5 flex h-80 items-center justify-center overflow-hidden rounded-xl border border-slate-200 bg-[#f3f6f5] p-4">
                {finishedPhoto ? (
                  <Image src={finishedPhoto} alt={`Finished post image${productName ? ` for ${productName}` : ""}`} fill unoptimized sizes="(max-width: 900px) 100vw, 700px" className="rounded-lg object-contain p-4" />
                ) : (
                  <div className="max-w-xs text-center">
                    <span className="studio-illustration"><StudioIcon name="photo" /></span>
                    <p className="mt-3 text-sm font-medium text-slate-700">Your canvas is waiting</p>
                    <p className="mt-1 text-xs leading-5 text-slate-500">Choose saved content from your library or upload a photo to preview it here.</p>
                  </div>
                )}
              </div>

              <div className="mt-5">
                <div className="flex items-center justify-between">
                  <p className="text-sm font-medium">Pick a setting</p>
                  <span className="text-xs text-slate-500">{BACKGROUNDS[backgroundIndex].name}</span>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  {BACKGROUNDS.map((background, index) => (
                    <button
                      key={background.name}
                      type="button"
                      onClick={() => { setAiPhoto(""); setBackgroundIndex(index); }}
                      aria-label={`Use ${background.name} background`}
                      aria-pressed={backgroundIndex === index}
                      className={`size-9 rounded-full border-2 ${backgroundIndex === index ? "border-teal-700 ring-2 ring-teal-100" : "border-white shadow-sm ring-1 ring-slate-200"}`}
                      style={{ background: `linear-gradient(135deg, ${background.start}, ${background.end})` }}
                    />
                  ))}
                </div>
                <label htmlFor="edge-tolerance" className="mt-5 flex items-center justify-between text-xs text-slate-600">
                  <span>Background removal strength</span>
                  <span>{tolerance}</span>
                </label>
                <input
                  id="edge-tolerance"
                  type="range"
                  min="20"
                  max="110"
                  value={tolerance}
                  onChange={(event) => { setAiPhoto(""); setTolerance(Number(event.target.value)); }}
                  disabled={!photo}
                  className="mt-2 w-full accent-teal-700"
                />
                <p className="mt-2 text-xs leading-5 text-slate-500">
                  Best with a plain, evenly lit background. The editor removes similar edge-connected pixels; fine edges may need a lower strength.
                </p>
              </div>
              {aiPhoto && <div className="mt-3 text-xs text-teal-800">
                <p>Reviewed AI image selected for export and scheduling. Your original library photo is unchanged.</p>
                <button type="button" onClick={() => setAiPhoto("")} className="mt-2 font-semibold underline">Return to background editor</button>
              </div>}
              <AiImages photo={photo} sourceId={visualRevision} onUse={setAiPhoto} />
            </section>

            <div className="space-y-6">
              <section aria-labelledby="details-heading" className="studio-panel border border-slate-200 bg-white p-5">
                <div className="studio-panel-header">
                  <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-teal-700">02 · Post details</p>
                  <h2 id="details-heading" className="mt-1 text-xl font-semibold">Keep the wording yours</h2>
                  </div>
                  <span className="studio-panel-icon"><StudioIcon name="wording" /></span>
                </div>
                <label htmlFor="product-name" className="mt-5 block text-sm font-medium">Post title</label>
                <input
                  id="product-name"
                  value={productName}
                  onChange={(event) => {
                    resetAiDraft();
                    setProductName(event.target.value);
                  }}
                  placeholder="e.g. Community workshop this Saturday"
                  maxLength={100}
                  className="mt-2 w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-100"
                />
                <div className="mt-5 rounded-xl border border-teal-100 bg-teal-50/50 p-4">
                  <h3 className="text-sm font-semibold">Get help with AI wording</h3>
                  <p className="mt-1 text-xs leading-5 text-slate-600">
                    Describe what your post is about, include a photo, or use both. Review all suggestions for accuracy.
                  </p>
                  <label htmlFor="product-description" className="mt-3 block text-xs font-medium text-slate-700">Post description (optional)</label>
                  <textarea
                    id="product-description"
                    value={description}
                    onChange={(event) => {
                      resetAiDraft();
                      setDescription(event.target.value);
                    }}
                    rows={3}
                    maxLength={2000}
                    placeholder="Describe your announcement, event, tip or story and any facts to include."
                    className="mt-2 w-full resize-y rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-100"
                  />
                  <label className="mt-2 flex items-start gap-2 text-xs leading-5 text-slate-600">
                    <input
                      type="checkbox"
                      checked={includePhoto}
                      disabled={!photo}
                      onChange={(event) => {
                        resetAiDraft();
                        setIncludePhoto(event.target.checked);
                      }}
                      className="mt-1 accent-teal-700"
                    />
                    <span>Include the selected post photo</span>
                  </label>
                  <p className="mt-2 text-xs leading-5 text-slate-500">
                    Generating sends the post title, description, and selected photo (if checked) to OpenAI and may incur API charges.
                  </p>
                  <button
                    type="button"
                    onClick={generateWording}
                    disabled={generating || (!description.trim() && !(includePhoto && photo))}
                    className="mt-3 rounded-lg border border-teal-700 bg-white px-3 py-2 text-sm font-semibold text-teal-800 hover:bg-teal-50 disabled:cursor-not-allowed disabled:border-slate-300 disabled:text-slate-400"
                  >
                    {generating ? "Generating…" : "Generate wording"}
                  </button>
                  {aiError && <p role="alert" className="mt-3 text-xs text-red-700">{aiError}</p>}
                  {aiWording && (
                    <div className="mt-3 rounded-lg border border-teal-200 bg-white p-3">
                      <p className="text-xs font-semibold text-teal-800">AI suggestion · review before use</p>
                      <p className="mt-2 whitespace-pre-wrap text-sm text-slate-700">{aiWording}</p>
                      <button
                        type="button"
                        onClick={() => {
                          setApprovedCopy(aiWording);
                          setCopyReviewed(false);
                        }}
                        className="mt-3 text-sm font-semibold text-teal-800 underline hover:text-teal-950"
                      >
                        Use this wording
                      </button>
                    </div>
                  )}
                </div>
                <label htmlFor="approved-copy" className="mt-4 block text-sm font-medium">Reviewed wording</label>
                <textarea
                  id="approved-copy"
                  value={approvedCopy}
                  onChange={(event) => {
                    setApprovedCopy(event.target.value);
                    setCopyReviewed(false);
                  }}
                  placeholder="Add post wording you have reviewed and are happy to use."
                  rows={3}
                  maxLength={500}
                  className="mt-2 w-full resize-y rounded-lg border border-slate-300 px-3 py-2.5 text-sm outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-100"
                />
                <label className="mt-3 flex cursor-pointer items-start gap-2 text-xs leading-5 text-slate-600">
                  <input
                    type="checkbox"
                    checked={copyReviewed}
                    onChange={(event) => setCopyReviewed(event.target.checked)}
                    className="mt-1 accent-teal-700"
                  />
                  <span>I have reviewed and approved this wording for use.</span>
                </label>
                <button
                  type="button"
                  onClick={saveProduct}
                  disabled={!photo || !productName.trim() || !approvedCopy.trim() || !copyReviewed}
                  className="mt-4 w-full rounded-lg bg-teal-800 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-900 disabled:cursor-not-allowed disabled:bg-slate-300"
                >
                  {selectedId ? "Update saved post" : "Save post to library"}
                </button>
              </section>

              <section aria-labelledby="caption-heading" className="studio-panel border border-slate-200 bg-white p-5">
                <div className="studio-panel-header">
                  <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-teal-700">03 · Words</p>
                  <h2 id="caption-heading" className="mt-1 text-xl font-semibold">Caption drafts</h2>
                  <p className="mt-1 text-xs leading-5 text-slate-500">Options use only your approved wording. Pick one to review or edit.</p>
                  </div>
                  <span className="studio-panel-icon"><StudioIcon name="wording" /></span>
                </div>
                {drafts.length ? (
                  <div className="mt-4 space-y-2">
                    {drafts.map((draft, index) => (
                      <button
                        key={`${selectedId}-${index}`}
                        type="button"
                        onClick={() => setCaption(draft)}
                        aria-pressed={caption === draft}
                        className={`w-full rounded-xl border p-3 text-left text-sm leading-5 ${caption === draft ? "border-teal-400 bg-teal-50" : "border-slate-200 hover:border-slate-300 hover:bg-slate-50"}`}
                      >
                        {draft}
                      </button>
                    ))}
                    <label htmlFor="caption-edit" className="block pt-2 text-xs font-medium text-slate-600">Selected caption · you can edit before export</label>
                    <textarea
                      id="caption-edit"
                      value={caption}
                      onChange={(event) => setCaption(event.target.value)}
                      placeholder="Choose a draft above, then make it yours."
                      rows={3}
                      maxLength={1000}
                      className="w-full resize-y rounded-lg border border-slate-300 px-3 py-2.5 text-sm outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-100"
                    />
                  </div>
                ) : (
                  <p className="mt-4 rounded-xl bg-slate-50 p-4 text-sm text-slate-500">Save content with reviewed wording to create caption drafts.</p>
                )}
              </section>

              <section aria-labelledby="export-heading" className="studio-export border p-5 text-white shadow-sm">
                <div className="studio-export-heading">
                  <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-teal-200">04 · Ready when you are</p>
                  <h2 id="export-heading" className="mt-1 text-xl font-semibold">Export for your <span className="studio-editorial">next post</span></h2>
                  <p className="mt-1 text-xs leading-5 text-teal-100">Download your image and caption separately for manual posting.</p>
                  </div>
                  <span className="studio-panel-icon"><StudioIcon name="download" /></span>
                </div>
                <div className="mt-4 grid grid-cols-2 gap-3">
                  <a
                    href={finishedPhoto || undefined}
                    download={`${productName || "post"}-studio.${aiPhoto ? "jpg" : "png"}`}
                    aria-disabled={!finishedPhoto}
                    className={`rounded-lg px-3 py-2.5 text-center text-sm font-semibold ${finishedPhoto ? "bg-white text-teal-900 hover:bg-teal-50" : "cursor-not-allowed bg-teal-800 text-teal-300"}`}
                    onClick={(event) => { if (!finishedPhoto) event.preventDefault(); }}
                  >
                    Download image
                  </a>
                  <button
                    type="button"
                    onClick={downloadCaption}
                    disabled={!caption.trim()}
                    className="rounded-lg border border-teal-500 px-3 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:cursor-not-allowed disabled:border-teal-800 disabled:text-teal-400"
                  >
                    Download caption
                  </button>
                </div>
              </section>
            </div>
          </div>
        </div>
        <div className="studio-section-heading">
          <div><h2>Plan & publish</h2><p>Connect your accounts and put reviewed content on the calendar.</p></div>
          <Link href="/dashboard" className="studio-secondary">Track your posts</Link>
        </div>
        <SocialScheduling image={finishedPhoto} caption={caption} />
        <MediaStudio photo={photo} image={finishedPhoto} wording={copyReviewed ? `${productName}\n${approvedCopy}`.trim() : ""} />
        <p className="mt-8 text-center text-xs text-slate-500">
          Your content library stays in this browser. Posts are sent automatically only when you schedule them.
        </p>
    </main>
  );
}
