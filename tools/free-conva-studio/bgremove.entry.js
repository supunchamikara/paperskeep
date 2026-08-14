/**
 * Background removal in the browser — the port of src/main/bgremove.js.
 *
 * Same models, same pre/post-processing maths, same alpha LUT. The desktop app
 * ran them through onnxruntime-node and cached the weights under Electron's
 * userData folder; here it is onnxruntime-web and Cache Storage. The image
 * never leaves the machine either way — only the model weights are fetched,
 * once per browser.
 *
 * Bundled by scripts/build-free-conva-studio.mjs; assigns `window.BgRemove`.
 */
import * as ort from 'onnxruntime-web/wasm';

/**
 * Both of these are resolved from this bundle's own URL so the tool survives
 * the route moving; the literals are only the fallback for browsers that give
 * us no `currentScript`.
 *
 * The ONNX runtime is served from this origin rather than a CDN on purpose.
 * It loads its glue with a dynamic `import()`, which is a *script* load, so a
 * CDN would mean putting a third-party host in `script-src` — a standing
 * supply-chain hole on a site that otherwise runs only its own code.
 * scripts/build-free-conva-studio.mjs copies the runtime out of node_modules.
 */
const HERE = document.currentScript?.src;

const ORT_WASM_BASE = (() => {
  try {
    if (HERE) return new URL('ort/', HERE).href;
  } catch {
    /* fall through */
  }
  return '/tools/free-conva-studio/js/ort/';
})();

const MODEL_BASE = (() => {
  try {
    if (HERE) return new URL('../models/', HERE).href;
  } catch {
    /* fall through */
  }
  return '/tools/free-conva-studio/models/';
})();

/**
 * The MODELS table from bgremove.js:25-56, with the URLs repointed.
 *
 * u2netp ships with the site, so the default cut-out works with no download.
 * The two large ones come from a CORS-enabled mirror on demand — GitHub's
 * release assets send no `access-control-allow-origin`, so the rembg release
 * URLs the desktop app used cannot be fetched from a page.
 */
const MIRROR = 'https://huggingface.co/tomjackson2023/rembg/resolve/main/';

const MODELS = {
  u2netp: {
    id: 'u2netp',
    label: 'Fast (U²-Net Lite)',
    note: '4.4 MB · quick, good on clear subjects',
    size: 4574861,
    input: 320,
    mean: [0.485, 0.456, 0.406],
    std: [0.229, 0.224, 0.225],
    url: `${MODEL_BASE}u2netp.onnx`,
    bundled: true,
  },
  u2net: {
    id: 'u2net',
    label: 'Accurate (U²-Net)',
    note: '168 MB · best all-round quality',
    size: 175997641,
    input: 320,
    mean: [0.485, 0.456, 0.406],
    std: [0.229, 0.224, 0.225],
    url: `${MIRROR}u2net.onnx`,
  },
  isnet: {
    id: 'isnet',
    label: 'Sharp edges (IS-Net)',
    note: '170 MB · finest hair/detail cutouts',
    size: 178648008,
    input: 1024,
    mean: [0.5, 0.5, 0.5],
    std: [1.0, 1.0, 1.0],
    url: `${MIRROR}isnet-general-use.onnx`,
  },
};

const CACHE_NAME = 'free-conva-studio-models-v1';

/* ========================================================================== */
/* Model storage                                                              */
/* ========================================================================== */

async function openCache() {
  if (!('caches' in window)) return null;
  try {
    return await caches.open(CACHE_NAME);
  } catch {
    return null; // private mode in some browsers refuses Cache Storage
  }
}

/**
 * Fetch through Cache Storage, reporting real byte progress on a first hit.
 *
 * Everything Cut Out needs on a cold start is large — 13 MB of ONNX runtime
 * plus at least 4 MB of weights — and on anything slower than a LAN that is a
 * long wait. Reading the response stream ourselves is the only way to turn it
 * into a number the visitor can watch, so it is worth doing rather than
 * leaving a bare spinner up for thirty seconds.
 */
async function cachedFetch(url, {
  label, expectedSize = 0, knownSize = 0, onProgress = () => {},
}) {
  const cache = await openCache();
  const hit = cache ? await cache.match(url) : null;
  if (hit) return new Uint8Array(await hit.arrayBuffer());

  const res = await fetch(url);
  if (!res.ok) throw new Error(`${label} failed to download (HTTP ${res.status})`);

  // `expectedSize` is a correctness check; `knownSize` only feeds the bar.
  const total = Number(res.headers.get('content-length')) || expectedSize || knownSize;
  const reader = res.body.getReader();
  const chunks = [];
  let received = 0;
  let lastTick = 0;

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.length;
    const now = Date.now();
    if (now - lastTick > 100) {
      lastTick = now;
      // `pct` stays undefined when the size is unknown, so the caller can keep
      // the bar indeterminate instead of parking it at a misleading 0%.
      onProgress({ label, received, total, pct: total ? received / total : undefined });
    }
  }

  const blob = new Blob(chunks);
  if (expectedSize && blob.size !== expectedSize) {
    throw new Error(`${label} downloaded as ${blob.size} bytes, expected ${expectedSize}. Try again.`);
  }
  if (cache) {
    await cache.put(url, new Response(blob, {
      headers: {
        'content-type': 'application/octet-stream',
        'content-length': String(blob.size),
      },
    }));
  }
  onProgress({ label, received: blob.size, total: blob.size, pct: 1 });
  return new Uint8Array(await blob.arrayBuffer());
}

/** The Cache Storage equivalent of the desktop app's `fs.statSync` check. */
async function status() {
  const cache = await openCache();
  return Promise.all(Object.values(MODELS).map(async (m) => {
    let installed = !!m.bundled;
    let onDiskSize = 0;
    if (!installed && cache) {
      const hit = await cache.match(m.url);
      if (hit) {
        onDiskSize = Number(hit.headers.get('content-length')) || 0;
        // Guard against a half-written entry from an interrupted download.
        installed = onDiskSize === 0 || onDiskSize === m.size;
      }
    }
    return { id: m.id, label: m.label, note: m.note, size: m.size, installed, onDiskSize };
  }));
}

/**
 * Fetch a model, reporting progress off the response stream, and keep it in
 * Cache Storage so the download happens once per browser.
 */
async function download(id, onProgress = () => {}) {
  const m = MODELS[id];
  if (!m) throw new Error(`Unknown model: ${id}`);
  if (m.bundled) return { id, size: m.size };

  const bytes = await cachedFetch(m.url, {
    label: m.label,
    expectedSize: m.size,
    onProgress: ({ received, total, pct }) => onProgress({ id, received, total, pct }),
  });

  onProgress({ id, received: bytes.length, total: bytes.length, pct: 1, done: true });
  return { id, size: bytes.length };
}

async function modelBytes(id, onProgress = () => {}) {
  const m = MODELS[id];
  const cache = await openCache();
  const hit = cache ? await cache.match(m.url) : null;
  if (hit) return new Uint8Array(await hit.arrayBuffer());
  // The large models are opt-in through the Download button; only the bundled
  // one is allowed to fetch itself on demand.
  if (!m.bundled) throw new Error(`Model "${m.label}" is not downloaded yet.`);

  return cachedFetch(m.url, {
    label: m.label,
    expectedSize: m.size,
    onProgress,
  });
}

/* ========================================================================== */
/* Inference                                                                  */
/* ========================================================================== */

/** The runtime binary, ~13 MB. Fetched once per browser and kept in Cache Storage. */
const ORT_WASM_FILE = 'ort-wasm-simd-threaded.wasm';

/**
 * Its exact size, substituted at build time by scripts/build-free-conva-studio.mjs.
 * Next serves .wasm compressed and chunked, so the response carries no
 * content-length and the progress bar would have no denominator without this.
 */
const ORT_WASM_BYTES = typeof __ORT_WASM_BYTES__ === 'number' ? __ORT_WASM_BYTES__ : 0;

let ortReady = null;
function configureOrt(onProgress) {
  if (ortReady) return ortReady;
  ortReady = (async () => {
    // The 24 KB glue module still comes from here; only the big binary is
    // hand-fetched, so that the visitor sees a number instead of a spinner.
    ort.env.wasm.wasmPaths = ORT_WASM_BASE;
    // Threading needs SharedArrayBuffer, which needs COOP/COEP headers we do
    // not set. Ask for one thread rather than letting the runtime try and fail.
    ort.env.wasm.numThreads = 1;
    ort.env.logLevel = 'error';
    ort.env.wasm.wasmBinary = await cachedFetch(`${ORT_WASM_BASE}${ORT_WASM_FILE}`, {
      label: 'Downloading the background remover',
      // Only used as the progress denominator — a mismatch must not be fatal,
      // because a compressed transfer legitimately reports different totals.
      knownSize: ORT_WASM_BYTES,
      onProgress,
    });
  })().catch((err) => {
    ortReady = null; // let a later attempt retry rather than wedge
    throw err;
  });
  return ortReady;
}

/** Sessions are expensive to build; keep the last one warm. */
const sessions = new Map();

/**
 * @param {(s: {stage: string, text: string, pct?: number}) => void} onStage
 *   Called as the cold start walks through its phases. Only the two downloads
 *   can report a fraction; the rest are honestly indeterminate.
 */
async function getSession(id, onStage = () => {}) {
  if (sessions.has(id)) return sessions.get(id);

  const mb = (n) => `${(n / 1048576).toFixed(1)} MB`;
  const download = (stage) => ({ label, received, total, pct }) => onStage({
    stage,
    text: total
      ? `${label} — ${mb(received)} of ${mb(total)}`
      : `${label} — ${mb(received)}`,
    pct,
  });

  onStage({ stage: 'runtime', text: 'Starting the background remover…' });
  await configureOrt(download('runtime'));

  onStage({ stage: 'model', text: `Loading ${MODELS[id]?.label || id}…` });
  const bytes = await modelBytes(id, download('model'));

  // Building the graph is seconds of CPU with nothing to report against.
  onStage({ stage: 'session', text: 'Preparing the model…' });
  const session = await ort.InferenceSession.create(bytes, {
    executionProviders: ['wasm'],
    graphOptimizationLevel: 'all',
  });
  sessions.set(id, session);
  return session;
}

/** Draw an ImageData into an offscreen canvas of a given size. */
function drawScaled(imageData, width, height) {
  const src = document.createElement('canvas');
  src.width = imageData.width;
  src.height = imageData.height;
  src.getContext('2d').putImageData(imageData, 0, 0);

  const dst = document.createElement('canvas');
  dst.width = width;
  dst.height = height;
  const ctx = dst.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, width, height);
  return ctx.getImageData(0, 0, width, height);
}

/**
 * Run the net and return a 0..255 alpha mask at the source resolution.
 * Mirrors saliencyMask() in bgremove.js:155-223.
 */
async function saliencyMask(imageData, id = 'u2netp', onStage = () => {}) {
  const cfg = MODELS[id] || MODELS.u2netp;
  const N = cfg.input;
  const W = imageData.width;
  const H = imageData.height;

  // Preprocess: RGB, NxN, normalised, planar NCHW float32.
  const small = drawScaled(imageData, N, N);
  const plane = N * N;
  const tensorData = new Float32Array(3 * plane);
  const [mr, mg, mb] = cfg.mean;
  const [sr, sg, sb] = cfg.std;
  for (let i = 0; i < plane; i++) {
    const o = i * 4;
    tensorData[i] = (small.data[o] / 255 - mr) / sr;
    tensorData[plane + i] = (small.data[o + 1] / 255 - mg) / sg;
    tensorData[2 * plane + i] = (small.data[o + 2] / 255 - mb) / sb;
  }

  const session = await getSession(id, onStage);

  // Inference itself is one long synchronous WASM call — no sub-progress to
  // report, so say what is happening and let the spinner carry it.
  onStage({ stage: 'run', text: 'Finding the subject…' });
  const inputName = session.inputNames[0];
  const results = await session.run({
    [inputName]: new ort.Tensor('float32', tensorData, [1, 3, N, N]),
  });

  // These nets emit several side outputs; the first is the full-resolution one.
  const pred = results[session.outputNames[0]].data;

  // Min-max normalise the saliency map, as the reference implementation does.
  let mi = Infinity;
  let ma = -Infinity;
  for (let i = 0; i < plane; i++) {
    const v = pred[i];
    if (v < mi) mi = v;
    if (v > ma) ma = v;
  }
  const range = ma - mi || 1;

  // Back up to the source resolution. The mask rides all four channels of a
  // scratch ImageData so the browser's resampler can do the work.
  const maskSmall = new ImageData(N, N);
  for (let i = 0; i < plane; i++) {
    const v = Math.round(((pred[i] - mi) / range) * 255);
    const o = i * 4;
    maskSmall.data[o] = v;
    maskSmall.data[o + 1] = v;
    maskSmall.data[o + 2] = v;
    maskSmall.data[o + 3] = 255;
  }
  const big = drawScaled(maskSmall, W, H);

  const mask = new Uint8Array(W * H);
  for (let i = 0; i < mask.length; i++) mask[i] = big.data[i * 4];
  return { mask, width: W, height: H };
}

/** S-curve used to tighten or soften the cutout edge. Verbatim port. */
function buildLut({ bias = 0, contrast = 1, feather = 0 }) {
  const lut = new Uint8Array(256);
  for (let i = 0; i < 256; i++) {
    let v = i / 255;
    v = v + bias; // push the whole mask in or out
    // Contrast around the midpoint: >1 hardens the edge, <1 softens it.
    v = 0.5 + (v - 0.5) * contrast;
    v = Math.min(1, Math.max(0, v));
    if (feather <= 0) {
      // Fully hard edge requested: snap.
      v = v < 0.5 ? 0 : 1;
    }
    lut[i] = Math.round(v * 255);
  }
  return lut;
}

/**
 * Separable box blur, run three times — a close enough stand-in for sharp's
 * gaussian, and it avoids `ctx.filter`, which Safari only grew recently.
 */
function blurMask(mask, w, h, sigma) {
  if (sigma <= 0) return mask;
  const r = Math.max(1, Math.round(sigma * 1.5));
  const win = r * 2 + 1;
  let cur = Float32Array.from(mask);
  const tmp = new Float32Array(w * h);

  for (let pass = 0; pass < 3; pass++) {
    for (let y = 0; y < h; y++) {
      let sum = 0;
      for (let k = -r; k <= r; k++) sum += cur[y * w + Math.min(w - 1, Math.max(0, k))];
      for (let x = 0; x < w; x++) {
        tmp[y * w + x] = sum / win;
        sum += cur[y * w + Math.min(w - 1, x + r + 1)] - cur[y * w + Math.max(0, x - r)];
      }
    }
    for (let x = 0; x < w; x++) {
      let sum = 0;
      for (let k = -r; k <= r; k++) sum += tmp[Math.min(h - 1, Math.max(0, k)) * w + x];
      for (let y = 0; y < h; y++) {
        cur[y * w + x] = sum / win;
        sum += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
      }
    }
  }

  const out = new Uint8Array(w * h);
  for (let i = 0; i < out.length; i++) out[i] = Math.min(255, Math.max(0, Math.round(cur[i])));
  return out;
}

/**
 * Knock the background out of an ImageData.
 *
 * @param {ImageData} imageData
 * @param {string} id         model id
 * @param {object} options
 * @param {number} [options.bias]     -0.5..0.5, negative shrinks the subject
 * @param {number} [options.contrast] 1..30, edge hardness
 * @param {number} [options.feather]  blur sigma applied to the mask, in px
 * @param {Function} [onStage]        progress callback; see getSession
 * @returns {Promise<ImageData>}
 */
async function removeBackground(imageData, id = 'u2netp', options = {}, onStage = () => {}) {
  const { bias = 0, contrast = 6, feather = 1 } = options;

  const { mask, width, height } = await saliencyMask(imageData, id, onStage);
  onStage({ stage: 'compose', text: 'Cutting out the edges…' });

  const lut = buildLut({ bias, contrast, feather });
  for (let i = 0; i < mask.length; i++) mask[i] = lut[mask[i]];

  const alpha = feather > 0 ? blurMask(mask, width, height, Math.max(0.3, feather)) : mask;

  const out = new ImageData(width, height);
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    out.data[o] = imageData.data[o];
    out.data[o + 1] = imageData.data[o + 1];
    out.data[o + 2] = imageData.data[o + 2];
    out.data[o + 3] = alpha[i];
  }
  return out;
}

window.BgRemove = { MODELS, status, download, removeBackground, saliencyMask, buildLut };
