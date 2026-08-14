# Porting Cover Studio into an existing Next.js site (Vercel)

Instructions for integrating the **Cover Studio** desktop app (Electron) as a browser
tool inside an existing Next.js application deployed on Vercel.

The source app lives in a separate repo. Copy the files listed in
[§2](#2-what-to-copy) into the Next.js project before starting.

---

## 1. What the app is

A canvas image editor and PNG→JPG batch converter built for book covers.

- **Editor tab** — multi-page canvas document (Fabric.js v6). Tools: move, paint,
  erase, magic eraser (PatchMatch content-aware fill, runs in a Web Worker),
  magic wand, crop, text (14 book-cover title presets), shapes, AI background
  removal. Per-layer opacity + 10 blend modes, image adjustments, undo/redo
  spanning the whole multi-page document. Exports JPG / PNG / WebP / PDF.
- **Batch Convert tab** — many files in, JPG/PNG/WebP/PDF out, with quality
  presets, resize cap, filename suffix, and an optional single combined PDF.

Both tabs are in scope for the web port.

### The one thing that must not regress

The app's entire premise is **no avoidable quality loss** on PNG→JPG: quality 100,
**4:4:4 chroma (no subsampling)**, and a real JPEG encoder rather than the
browser's `canvas.toBlob('image/jpeg')` — which silently subsamples chroma to
4:2:0 and undoes the point of the app. Any encoding path you build must keep
4:4:4 available. See [§6](#6-encoding-in-the-browser).

---

## 2. What to copy

The renderer is already plain browser code — no Node, no `require`. The only
Electron coupling is `window.api` (16 call sites) and `window.electronFilePath`
(2 call sites).

### Copy as-is (no changes needed)

| File | Lines | Role |
|---|---|---|
| `renderer/index.html` | 449 | Full UI markup (needs 3 small edits, see §9) |
| `renderer/css/app.css` | 411 | All styling |
| `renderer/vendor/fabric.min.js` | — | Fabric.js v6 (or `npm i fabric@^6.5.1` instead) |
| `renderer/js/util.js` | 145 | DOM helpers, toasts, modals, byte/URL plumbing |
| `renderer/js/covertext.js` | 92 | Fabric `Textbox` subclass with 3D extrude |
| `renderer/js/textstyles.js` | 267 | 14 cover-title presets (font stacks need attention, §10) |
| `renderer/js/history.js` | 85 | Undo/redo across the multi-page document |
| `renderer/js/workers/inpaint.worker.js` | 529 | PatchMatch content-aware fill |

### Copy and modify

| File | Lines | Changes |
|---|---|---|
| `renderer/js/pixelops.js` | 247 | 1 line: the Worker path (§9) |
| `renderer/js/editor.js` | 1656 | 2 call sites: `readImage`, `bgRemove` |
| `renderer/js/app.js` | 478 | 11 call sites: open, save, export, model manager |
| `renderer/js/convert.js` | 300 | 8 call sites + the file-path model has to go (§8) |

### Copy as reference, reimplement in the browser

| File | Lines | What to take from it |
|---|---|---|
| `src/main/converter.js` | 263 | The `PRESETS` table (lines 18–56) verbatim; `probe()` logic; `buildPipeline()` semantics |
| `src/main/pdf.js` | 169 | **Runs in the browser almost unchanged** — pdf-lib is isomorphic. Only `encodeForPdf()` needs a new encoder (§7) |
| `src/main/bgremove.js` | 290 | Model definitions, pre/post-processing math, the alpha LUT (§11) |

### Do not copy

`main.js`, `preload.js`, `test/selftest.js` — Electron-only. (The selftest file is
still worth reading: it documents the exact fidelity assertions the app is
supposed to satisfy. See §13.)

---

## 3. Architecture: everything runs client-side

**Do not build API routes for image processing.** Three reasons:

1. **Vercel caps serverless request bodies at ~4.5 MB.** A 1800×2700 book cover
   PNG is routinely 8–20 MB. Uploading source images to an API route simply
   fails for the app's primary use case.
2. **Privacy is the product.** The desktop app advertises that nothing is
   uploaded. Keeping that true on the web is both honest and a feature.
3. **Cost.** Serverless CPU time for sharp pipelines on large images adds up;
   client-side is free.

Everything — decode, encode, PDF assembly, background removal — runs in the
visitor's browser via WASM. The Next.js side is just static hosting plus a route.

### Electron IPC → browser replacement

| Old (`window.api.*`) | New |
|---|---|
| `openImages()` | `<input type="file" multiple accept="image/*">` |
| `openFolder()` | `showDirectoryPicker()` (Chromium) → ZIP download fallback |
| `saveAs()` + `writeFile()` | `showSaveFilePicker()` → anchor-download fallback |
| `readImage(path)` | `File` → `createImageBitmap()` |
| `showItem(path)` | Remove — no browser equivalent |
| `probe(path)` | Client-side decode + alpha scan (§6) |
| `encode(bytes, opts)` | `@jsquash/jpeg` \| `@jsquash/png` \| `@jsquash/webp` |
| `convertBatch(...)` | Client-side loop over `File[]` (§8) |
| `pdfFromBytes` / `pdfFromImages` / `pdfBatch` | `pdf-lib` in the browser (§7) |
| `pdfDescribe(w,h,dpi)` | Port `describe()` from `src/main/pdf.js:159` — pure arithmetic |
| `bgStatus` / `bgDownload` / `bgRemove` / `bgMask` | `onnxruntime-web` + Cache Storage (§11) |
| `onConvertProgress` | Direct callback — the loop is now local |
| `onDownloadProgress` | `ReadableStream` reader on the model `fetch` |
| `window.electronFilePath(file)` | Delete — use the `File` object directly |

---

## 4. Tech and libraries

Install in the Next.js project:

| Package | Purpose | Notes |
|---|---|---|
| `@jsquash/jpeg` | MozJPEG encode/decode (WASM) | The critical one — gives quality 100 + 4:4:4 |
| `@jsquash/png` | PNG encode/decode (WASM) | Optional; `canvas.toBlob('image/png')` is already lossless |
| `@jsquash/webp` | WebP encode (WASM) | Needed for **lossless** WebP; `toBlob` can't guarantee it |
| `@jsquash/resize` | High-quality resampling (WASM) | For the batch resize cap; Lanczos3, better than canvas scaling |
| `@jsquash/oxipng` | Lossless PNG optimisation | Optional, smaller PNGs |
| `pdf-lib` | PDF assembly | Already a dependency of the desktop app; isomorphic |
| `fabric@^6.5.1` | Canvas object model | Or keep the vendored `fabric.min.js` |
| `onnxruntime-web` | Background-removal inference | Only if you keep Cut Out (§11) |
| `fflate` | ZIP for batch output | Fallback when File System Access is unavailable |
| `esbuild` (dev) | Pre-bundling the codec layer | Only for the static-hosting route (§5) |

Browser APIs used: Canvas 2D, `createImageBitmap`, Web Workers, WebAssembly,
Blob/`URL.createObjectURL`, File System Access API (progressive enhancement),
Cache Storage (model caching), `document.fonts`.

**No new server-side dependencies. No `sharp`, no `onnxruntime-node`.**

---

## 5. Integration approach

The renderer is 6,500 lines of imperative DOM code: IIFEs that assign to
`window.U`, `window.Editor`, `window.Convert` etc., ~100 hard-coded element IDs,
a Web Worker, and CSS that sets `html, body { height: 100%; overflow: hidden;
user-select: none }` plus a full-viewport grid layout.

Pick whichever fits the site. Both work on Vercel.

### Option A — static app + route wrapper (recommended)

Put the app files under `public/tools/cover-studio/` (mirroring the original
`renderer/` layout) and give it a route in the Next app that embeds it in a
full-height `<iframe src="/tools/cover-studio/index.html">`.

- Complete CSS and DOM-ID isolation from the host site — nothing bleeds either way.
- The Web Worker keeps working with a plain relative path.
- The site's own header/nav still wraps the tool.
- Same-origin, so the File System Access API and Cache Storage behave normally.
- Fastest to get working; least likely to break the existing site.

**Cost:** files in `public/` do not go through the Next build, so bare
`import '@jsquash/jpeg'` will not resolve. Add a small build step: write one
entry module that re-exports the codec functions onto `window.Codecs`, bundle it
with esbuild into `public/tools/cover-studio/js/codecs.bundle.js`, and copy the
`.wasm` assets next to it. Wire it into `prebuild` in `package.json` so Vercel
runs it. ~15 lines of config.

### Option B — bundled client component

Move the app files into the Next source tree and have a `'use client'` component
import the scripts for their side effects, in the order listed in
`renderer/index.html:439-447`, with the markup rendered as JSX or injected.

- `@jsquash/*` imports resolve naturally through the bundler — no esbuild step.
- Worker becomes `new Worker(new URL('./workers/inpaint.worker.js', import.meta.url))`.
- Requires `next.config.js` WASM config (below).
- **Cost:** CSS bleed and `#id` collisions with the host site are real risks —
  scope `app.css` under a wrapper class and audit for ID conflicts. Loading
  order of the global-scoped IIFEs is fragile.

### `next.config.js` (needed for Option B; harmless in Option A)

```js
module.exports = {
  webpack: (config) => {
    config.experiments = { ...config.experiments, asyncWebAssembly: true };
    return config;
  },
};
```

---

## 6. Encoding in the browser

This replaces `window.api.encode()` and `window.api.probe()`.

Build one module — `codecs.js` — exposing:

```js
window.Codecs = {
  probe(file),                  // -> { width, height, format, hasAlpha, isOpaque, size }
  encode(imageData, options),   // -> Uint8Array   (options identical to converter.js)
  decodeToImageData(file),      // -> ImageData
};
```

Keeping the `encode(bytes, options)` **signature and options shape** identical to
`src/main/converter.js` means the call sites in `app.js` and `convert.js` barely
change.

### Preset mapping: sharp → MozJPEG (WASM)

Copy `PRESETS` from `src/main/converter.js:18-56` verbatim, then translate at the
encode boundary:

| sharp option | MozJPEG (`@jsquash/jpeg`) equivalent |
|---|---|
| `quality: 100` | `quality: 100` |
| `chromaSubsampling: '4:4:4'` | `auto_subsample: false`, `chroma_subsample: 1` |
| `chromaSubsampling: '4:2:0'` | `auto_subsample: false`, `chroma_subsample: 2` |
| `optimiseCoding: true` | `optimize_coding: true` |
| `optimiseScans: true` | `progressive: true` |
| `trellisQuantisation: true` | `trellis_multipass`, `trellis_opt_zero`, `trellis_opt_table` |
| `mozjpeg: false` (the plain `max` preset) | no exact equivalent — see below |

**Verify the exact option names against the package's TypeScript types**
(`node_modules/@jsquash/jpeg/meta.d.ts` — the `EncodeOptions` interface) before
writing the mapping. Do not guess; a wrong key is silently ignored and you lose
4:4:4 without any error.

**The `max` vs `maxSmaller` distinction.** The desktop app offers two Maximum
presets: `max` uses plain libjpeg-turbo, `maxSmaller` uses MozJPEG's trellis
quantisation for a 15–30% smaller file at the same visual quality. `@jsquash/jpeg`
is MozJPEG-only, so there is no plain-libjpeg path. Two acceptable resolutions —
pick one and say which in the UI:

- Map `max` to MozJPEG with trellis off + `progressive: false` + `baseline: true`
  (close to plain libjpeg behaviour), keep both presets. *Preferred.*
- Or collapse the two into a single **Maximum** preset backed by `maxSmaller`,
  and remove the second option from the export and batch dialogs.

Either way, update the README-derived copy in `index.html` so the UI does not
promise a libjpeg-turbo path that no longer exists.

### Per-format notes

- **JPG** — always flatten transparency onto the matte colour first.
  `PixelOps.flatten()` (`renderer/js/pixelops.js:230`) already does exactly this;
  reuse it.
- **PNG** — `canvas.toBlob('image/png')` is already lossless and needs no WASM.
  Add `@jsquash/oxipng` only if you want smaller files.
- **WebP lossless** — use `@jsquash/webp` with `lossless: 1`. Do not rely on
  `canvas.toBlob('image/webp', 1)`; lossless is not guaranteed across browsers.
- **`probe()`** — port `src/main/converter.js:67-92`. The subtlety worth keeping:
  most PNGs carry an alpha channel where every pixel is opaque, and warning the
  user about a matte colour for those is noise. So when alpha is present, scan
  the decoded pixels for any `a < 255` and report `isOpaque` accordingly.

### Export path rewrite

`renderer/js/app.js:206-210` currently does canvas → PNG blob → IPC → sharp.
Replace with canvas → `ImageData` (via `ctx.getImageData`) → `Codecs.encode()` →
`Blob` → save. `Editor.renderDocument()` (`editor.js:1344`) and
`Editor.renderAllPages()` stay exactly as they are — they already render at a
true 1:1 regardless of zoom, which is the property the export depends on.

---

## 7. PDF in the browser

`src/main/pdf.js` needs almost nothing. It requires only `pdf-lib` and
`./converter`, and pdf-lib runs identically in the browser.

1. Copy the file.
2. Replace the `require('./converter')` call inside `encodeForPdf()`
   (`src/main/pdf.js:41-51`) with `window.Codecs.encode()`.
3. Change `module.exports` (line 169) to a `window.PdfOut = { buildPdf, describe, PAGE_SIZES }`
   assignment, matching the pattern the other renderer modules use.

Everything else — `PAGE_SIZES`, `toPoints()`, the pixels ÷ DPI page geometry,
JPEG passthrough as a `DCTDecode` stream, PNG as `FlateDecode`, metadata —
carries over untouched.

Then rewire:

- `api.pdfFromBytes(bytes, opts)` → `PdfOut.buildPdf([{ bytes }], opts)`
- `api.pdfFromImages(images, opts)` → `PdfOut.buildPdf(images.map(b => ({ bytes: b })), opts)`
- `api.pdfDescribe(w, h, dpi)` → `PdfOut.describe(w, h, dpi)` (synchronous now;
  the call site at `app.js:165` is `await`ed, which still works)

**Keep the DPI arithmetic byte-for-byte.** An 1800×2700 px document at 300 DPI
must come out as a page of exactly 6.000 × 9.000 in — print services check this
first, and it is asserted in the desktop test suite.

---

## 8. Batch Convert rework

This tab needs the most work, because it is built around **filesystem paths**:
`convert.js` sends `f.path` strings to the main process, which reads them from
disk, groups outputs by source folder, and writes results alongside each source.
None of that exists in a browser.

### Model change

Replace the `{ path, name, size, ... }` file record with
`{ id, file: File, name, size, ... }`. Specific call sites:

| Location | Now | Change to |
|---|---|---|
| `convert.js:29` | `api.openFolder()` | `showDirectoryPicker()`, store the handle; hide the control where unsupported |
| `convert.js:55` | `electronFilePath(f) \|\| f.path` | Use the `File` object directly |
| `convert.js:61` | `api.onConvertProgress(...)` | Call `this.onProgress(...)` from the local loop |
| `convert.js:98` | `api.openImages({ multi: true })` | `<input type="file" multiple>` |
| `convert.js:107` | `api.probe(p)` | `Codecs.probe(file)` |
| `convert.js:200-204` | group by source folder | Single output destination — drop grouping |
| `convert.js:215-227` | `api.pdfBatch` / `api.convertBatch` | Local `for` loop over files (below) |
| `convert.js:290` | `api.showItem(dest)` | Remove the "Reveal" button |

### The conversion loop

```
for each file, in order:
  decode         -> ImageData
  resize         -> @jsquash/resize, if the resize cap applies
  encode         -> Codecs.encode(imageData, options)
  emit progress  -> the existing this.onProgress({ index, total, state, ... }) shape
  write          -> see below
```

Keep the progress payload shape exactly as `main.js:199-206` emits it
(`{ index, total, file, state, dest, srcSize, outSize }`) so
`Convert.onProgress` and `Convert.summarise` need no changes.

### Writing output — two tiers

- **File System Access available** (Chromium): `showDirectoryPicker()` once, then
  `dirHandle.getFileHandle(name, { create: true })` per file. This also makes the
  existing **"overwrite existing files"** checkbox meaningful — probe with
  `getFileHandle(name)` and, when not overwriting, apply the `-1`, `-2` suffix
  logic from `src/main/converter.js:187-207`.
- **Otherwise** (Safari, Firefox): collect results in memory and hand back a
  single **ZIP** via `fflate`. Guard against memory blowups — warn past ~50 files
  or ~500 MB total, and stream into the zip rather than buffering everything.

### Combined PDF

"Combine all into one PDF" maps directly onto `PdfOut.buildPdf(items, opts)` with
every file in list order — same as the desktop path, just without the disk read.

---

## 9. Mechanical changes to the copied renderer

1. **`renderer/index.html:6` — CSP.** The current policy is built around the
   Electron `app://` scheme. Replace with something like:

   ```
   default-src 'self'; img-src 'self' blob: data:;
   style-src 'self' 'unsafe-inline'; script-src 'self' 'wasm-unsafe-eval';
   worker-src 'self' blob:; connect-src 'self' blob: data:;
   ```

   `'wasm-unsafe-eval'` is **required** — without it every `@jsquash` codec and
   `onnxruntime-web` fails to instantiate. Add your model host to `connect-src`
   if models are fetched from a CDN. If the site sets CSP via headers or
   middleware, reconcile there instead of in the meta tag.

2. **`renderer/index.html:12-31` — titlebar.** Remove `.drag-region` and the
   `Cover Studio` brand block (Electron window chrome). Keep the tab strip and
   the action buttons. Drop `--title: 48px` from the CSS grid if the host site
   supplies its own header.

3. **`renderer/index.html:439-447` — scripts.** Add the codec bundle before
   `js/editor.js`, since export depends on it. For Option B, convert these into
   ordered imports in the client component.

4. **`renderer/js/pixelops.js:184` — Worker path.**
   `new Worker('js/workers/inpaint.worker.js')` → an absolute path under the
   public route (Option A), or `new URL('./workers/inpaint.worker.js', import.meta.url)`
   (Option B). If this breaks, the magic eraser silently fails; there is an
   `onerror` toast at `pixelops.js:196` that will fire.

5. **`renderer/css/app.css:24-33`** — `html, body { height: 100%; overflow: hidden }`
   is correct inside an iframe (Option A) but will fight the host page in Option B.
   Scope it to the tool's wrapper element there.

6. **Keyboard shortcuts** (`app.js:355`, `editor.js:553`) already accept
   `metaKey || ctrlKey`, so they work cross-platform as-is. Update the visible
   `⌘` hints in `index.html` to be platform-aware, or use neutral wording.

7. **Drag-and-drop** (`app.js:33-57`, `convert.js:50-58`) — remove the
   `window.electronFilePath?.(...)` branch and always take the `File` path
   (`Editor.openBlob`, `editor.js:144`, already handles `File` objects correctly).

---

## 10. Fonts — read this, it is not cosmetic

`util.js:111-127` (`availableFonts`) filters the font menu to typefaces
**installed on the user's machine**, measured via canvas. The 14 title presets in
`textstyles.js:12-22` reference Didot, Bodoni 72, Baskerville, Hoefler Text,
Rockwell, Futura, Copperplate, Snell Roundhand, Zapfino — nearly all macOS
system fonts. On a website most visitors will have none of them, so the presets
degrade to Georgia and Arial and the covers look nothing like the previews.

**Self-host a webfont for every preset slot** and change `F` in `textstyles.js`
to lead with those. Reasonable open substitutes:

| Slot | Substitute |
|---|---|
| `display` | Anton |
| `serifHigh` | Playfair Display |
| `serifClassic` | EB Garamond |
| `serifSlab` | Zilla Slab / Roboto Slab |
| `geo` | Jost / Josefin Sans |
| `grotesk` | Inter |
| `engraved` | Cinzel |
| `script` | Great Vibes |
| `mono` | JetBrains Mono |

Two hard requirements:

- **`await document.fonts.ready` before Fabric measures any text.** Fabric caches
  text metrics; if a webfont lands after layout, every text layer shifts and
  exports wrong. Gate `Editor.init()` on it, and re-measure after any late load.
- Keep `availableFonts()` for the *general* font picker, but seed it with the
  bundled webfont families so they always appear.

---

## 11. Background removal (Cut Out) — client-side

`src/main/bgremove.js` runs U²-Net / IS-Net through `onnxruntime-node` and caches
model files under Electron's userData dir. Neither survives on Vercel. Move it
into the browser with **`onnxruntime-web`** — same models, same output.

### Port

- Session: `ort.InferenceSession.create(modelUrl, { executionProviders: ['webgpu', 'wasm'] })`,
  with `ort.env.wasm.wasmPaths` pointing at where you serve the runtime's `.wasm`
  assets.
- Preprocessing (`bgremove.js:155-225`): resize to the model's `input` size
  (320 for U²-Net variants, 1024 for IS-Net), normalise with the per-model
  `mean`/`std` already in the `MODELS` table (`bgremove.js:25-56`), pack NCHW
  `Float32Array`. Swap sharp for canvas draw + `getImageData`.
- Postprocessing: min–max normalise the mask, resize back to source dimensions,
  then apply the alpha LUT from `buildLut()` (`bgremove.js:226-252`) — this is
  what drives the edge-hardness / expand-shrink / feather sliders. It is pure
  arithmetic; port it verbatim.

### Model hosting

| Model | Size | Recommendation |
|---|---|---|
| U²-Net Lite (`u2netp`) | 4.4 MB | Ship it — serve from `public/`, default selection |
| U²-Net (`u2net`) | 168 MB | External storage (R2/S3/HF) with CORS, opt-in download |
| IS-Net (`isnet`) | 170 MB | Same, or drop from the web build |

Do not put the 168 MB models in `public/` — they inflate every deployment.

Cache downloaded models in **Cache Storage** (or IndexedDB) so the fetch happens
once per browser. Rebuild the existing model-manager UI (`app.js:284-330`)
against that: `bgStatus()` becomes a Cache Storage lookup, `bgDownload()` becomes
a `fetch` whose `ReadableStream` reader feeds the existing progress bar, and
`bgRemove()` becomes a local inference call. The UI shape does not change.

Weights are Apache-2.0 (U²-Net / IS-Net). If you instead reach for a packaged
alternative such as `@imgly/background-removal`, **check its licence against
your commercial use** before shipping — several turnkey background-removal
packages and model weights carry non-commercial terms.

If this scope is too large for a first pass, hide the Cut Out tool button
(`index.html:62-64`) and ship the rest; nothing else depends on it.

---

## 12. Known limitations to design around

- **File System Access API is Chromium-only.** Safari and Firefox get
  anchor-download and ZIP fallbacks. Feature-detect, do not user-agent sniff.
- **Memory.** A 1800×2700 page is ~19 MB as RGBA; a multi-page document plus
  export buffers can reach several hundred MB. The desktop app keeps only the
  active page as a live canvas and stores the rest as JSON — that design already
  helps, keep it. Consider capping page count on the web.
- **Mobile.** iOS Safari enforces a hard canvas-area limit and is aggressive
  about discarding backgrounded canvases. Detect small viewports and show a
  "best on desktop" notice rather than letting the editor fail mysteriously.
- **First-load weight.** Fabric + codec WASM + fonts is a few MB. Lazy-load the
  codec bundle on first export rather than at page load, and the ONNX runtime
  only when the Cut Out tool is first opened.
- **Cross-origin iframes block File System Access.** Option A is fine because
  it is same-origin. If the tool ever moves to a separate domain, saving breaks.

---

## 13. Acceptance checklist

The desktop app has a 56-check suite (`test/selftest.js`) asserting on real pixel
output. These are the checks worth reproducing in the browser — they encode the
app's actual guarantees:

- [ ] Exported JPG at Maximum is genuinely **4:4:4** (parse the SOF0 marker's
      component sampling factors — do not trust the encoder options blindly).
- [ ] PNG→JPG at Maximum round-trips with mean channel error < 1/255.
- [ ] Export is **1:1** at any zoom level — export at 25%, 100% and 400% zoom and
      confirm identical output dimensions and pixels.
- [ ] A 1800×2700 document at 300 DPI produces a PDF page of exactly
      6.000 × 9.000 in.
- [ ] JPEG bytes embedded in a PDF are byte-identical to the standalone JPEG
      export (no recompression by the PDF layer).
- [ ] Magic eraser leaves every pixel **outside** the mask byte-identical.
- [ ] Magic wand selects the expected region at a given tolerance.
- [ ] Multi-page: PDF-all-pages produces one page per editor page, each at its
      own dimensions; image-all-pages produces numbered files.
- [ ] Undo crosses page add / delete / reorder boundaries.
- [ ] Batch convert: N files in → N files out, correct suffix, resize cap honoured.
- [ ] Text presets render identically before and after a hard reload (font
      loading race — see §10).

---

## 14. Suggested order of work

1. Get the UI on screen: copy files, route, CSP, worker path, Electron chrome
   removed. Everything that does not touch `window.api` should already work —
   canvas, tools, layers, undo, magic eraser.
2. Build `codecs.js` (`probe` + `encode`) and verify 4:4:4 with a marker parse.
3. Rewire open + export in `app.js` and `editor.js`. Editor tab is now shippable.
4. Port `pdf.js` to the browser, rewire the PDF export paths.
5. Rework the Batch Convert tab off filesystem paths.
6. Fonts.
7. Background removal, if in scope.

Steps 1–4 give a working editor. Ship that, then continue.
