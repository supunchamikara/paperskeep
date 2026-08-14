/**
 * Free Conva Studio's browser codec layer — the replacement for `window.api.encode`
 * and `window.api.probe`, which used sharp in the Electron main process.
 *
 * This file is bundled by scripts/build-free-conva-studio.mjs into
 * public/tools/free-conva-studio/js/codecs.bundle.js and assigns `window.Codecs`.
 * It is loaded lazily (see js/lazy.js) because the WASM behind it is a couple
 * of megabytes that most visitors never need until they export.
 *
 * The whole point of this app is that a PNG→JPG conversion loses nothing it
 * does not have to: quality 100, 4:4:4 chroma, and a real JPEG encoder. The
 * browser's own `canvas.toBlob('image/jpeg')` silently subsamples chroma to
 * 4:2:0, so it is never used for JPEG here. MozJPEG-via-WASM is.
 */
import encodeJpeg, { init as initJpegEncode } from '@jsquash/jpeg/encode.js';
import encodePng, { init as initPngEncode } from '@jsquash/png/encode.js';
import decodePng, { init as initPngDecode } from '@jsquash/png/decode.js';
import encodeWebp, { init as initWebpEncode } from '@jsquash/webp/encode.js';
import resizeImageData, { initResize } from '@jsquash/resize';
import { zipSync } from 'fflate';

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, Number.isFinite(n) ? n : lo));

/* ========================================================================== */
/* Presets — copied verbatim from src/main/converter.js:18-56                 */
/* ========================================================================== */

/**
 * `max` is the point of this app: JPEG is a lossy format, but quality 100 +
 * 4:4:4 chroma means no chroma downsampling and the finest quantisation table
 * libjpeg offers, which is visually indistinguishable from the source on
 * everything except extreme gradients.
 */
const PRESETS = {
  max: {
    quality: 100,
    chromaSubsampling: '4:4:4',
    mozjpeg: false,
    trellisQuantisation: false,
    overshootDeringing: false,
    optimiseScans: false,
    optimiseCoding: true,
  },
  // Same visual fidelity, smaller file. mozjpeg's trellis quantisation removes
  // bits the eye cannot see rather than bits the image needs.
  maxSmaller: {
    quality: 100,
    chromaSubsampling: '4:4:4',
    mozjpeg: true,
    trellisQuantisation: true,
    overshootDeringing: true,
    optimiseScans: true,
    optimiseCoding: true,
  },
  high: {
    quality: 95,
    chromaSubsampling: '4:4:4',
    mozjpeg: true,
    trellisQuantisation: true,
    overshootDeringing: true,
    optimiseScans: true,
    optimiseCoding: true,
  },
  balanced: {
    quality: 85,
    chromaSubsampling: '4:2:0',
    mozjpeg: true,
    trellisQuantisation: true,
    overshootDeringing: true,
    optimiseScans: true,
    optimiseCoding: true,
  },
};

/**
 * sharp option -> MozJPEG (`@jsquash/jpeg`) option. Key names are taken from
 * the package's own `EncodeOptions` interface in
 * node_modules/@jsquash/jpeg/codec/enc/mozjpeg_enc.d.ts — a wrong key here is
 * silently ignored and would cost us 4:4:4 without raising anything.
 *
 * `baseline` is how the plain-libjpeg path survives: MozJPEG's wrapper maps it
 * onto the JCP_FASTEST compress profile, which turns the mozjpeg-specific
 * extensions off. That is what the `max` preset (sharp's `mozjpeg: false`)
 * asked for. `maxSmaller` leaves them on, which is the 15-30% saving.
 */
function toMozJpegOptions(sharpOpts) {
  const usesMozjpeg = sharpOpts.mozjpeg !== false;
  const quality = clamp(Number(sharpOpts.quality), 1, 100);
  return {
    quality,
    baseline: !usesMozjpeg,
    arithmetic: false,
    progressive: usesMozjpeg && sharpOpts.optimiseScans !== false,
    optimize_coding: sharpOpts.optimiseCoding !== false,
    smoothing: 0,
    color_space: 3, // MozJpegColorSpace.YCbCr
    // 0 = the JPEG Annex K table libjpeg ships with, 3 = ImageMagick's, which
    // is what mozjpeg tunes for. Match whichever encoder we asked for.
    quant_table: usesMozjpeg ? 3 : 0,
    trellis_multipass: !!sharpOpts.trellisQuantisation,
    trellis_opt_zero: !!sharpOpts.trellisQuantisation,
    trellis_opt_table: !!sharpOpts.trellisQuantisation,
    trellis_loops: 1,
    // Never let the encoder decide. `auto_subsample` at quality 100 happens to
    // pick 4:4:4 today, but the guarantee has to be explicit.
    auto_subsample: false,
    chroma_subsample: sharpOpts.chromaSubsampling === '4:2:0' ? 2 : 1,
    separate_chroma_quality: false,
    chroma_quality: quality,
  };
}

/** Resolve `preset` (+ the custom overrides) into a sharp-shaped option bag. */
function presetOptions(options) {
  const preset = options.preset || 'max';
  const base = preset === 'custom' ? PRESETS.high : PRESETS[preset] || PRESETS.max;
  const opts = { ...base };
  if (preset === 'custom') {
    opts.quality = clamp(Number(options.quality ?? 95), 1, 100);
    if (options.chromaSubsampling) opts.chromaSubsampling = options.chromaSubsampling;
    if (typeof options.mozjpeg === 'boolean') opts.mozjpeg = options.mozjpeg;
  }
  return opts;
}

/* ========================================================================== */
/* WASM loading                                                               */
/* ========================================================================== */

/**
 * Where the `.wasm` files sit. Derived from this bundle's own URL so the tool
 * keeps working if the route ever moves; the literal is only the fallback for
 * browsers that give us no `currentScript`.
 */
const WASM_BASE = (() => {
  try {
    const src = document.currentScript?.src;
    if (src) return new URL('wasm/', src).href;
  } catch {
    /* fall through */
  }
  return '/tools/free-conva-studio/js/wasm/';
})();

const wasmUrl = (name) => `${WASM_BASE}${name}`;

/**
 * Emscripten's glue resolves its `.wasm` sibling from `import.meta.url` — which
 * esbuild replaces with an empty object in IIFE output, so that line throws
 * "Invalid URL" before any of our code runs. Supplying `locateFile` takes the
 * other branch and points it here instead.
 *
 * It also removes the need to match the SIMD binary to the SIMD glue: whichever
 * build @jsquash/webp picks asks for its own filename by name.
 */
const EMSCRIPTEN_OPTS = { locateFile: (file) => wasmUrl(file) };

// One promise per codec: initialised on first use, reused forever after.
const ready = {};
function once(key, fn) {
  if (!ready[key]) {
    ready[key] = fn().catch((err) => {
      ready[key] = null; // let a later attempt retry rather than wedge
      throw err;
    });
  }
  return ready[key];
}

const jpegReady = () => once('jpeg', () => initJpegEncode(EMSCRIPTEN_OPTS));
const webpReady = () => once('webp', () => initWebpEncode(EMSCRIPTEN_OPTS));
const pngReady = () => once('png', () => Promise.all([
  // encode.js and decode.js each hold their own module handle, so both need it.
  initPngEncode(wasmUrl('squoosh_png_bg.wasm')),
  initPngDecode(wasmUrl('squoosh_png_bg.wasm')),
]));
const resizeReady = () => once('resize', () => initResize(wasmUrl('squoosh_resize_bg.wasm')));

/* ========================================================================== */
/* Decode                                                                     */
/* ========================================================================== */

async function toBytes(source) {
  if (source instanceof Uint8Array) return source;
  if (source instanceof ArrayBuffer) return new Uint8Array(source);
  if (ArrayBuffer.isView(source)) return new Uint8Array(source.buffer, source.byteOffset, source.byteLength);
  if (source instanceof Blob) return new Uint8Array(await source.arrayBuffer());
  throw new Error('Unsupported image source.');
}

/** Format from the magic bytes. The browser will not tell us reliably. */
function sniffFormat(b) {
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png';
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
  if (b.length > 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46
    && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'webp';
  if (b.length > 3 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'gif';
  if (b.length > 2 && b[0] === 0x42 && b[1] === 0x4d) return 'bmp';
  if (b.length > 4 && ((b[0] === 0x49 && b[1] === 0x49) || (b[0] === 0x4d && b[1] === 0x4d))
    && (b[2] === 0x2a || b[3] === 0x2a)) return 'tiff';
  if (b.length > 12 && b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70
    && b[8] === 0x61 && b[9] === 0x76 && b[10] === 0x69 && b[11] === 0x66) return 'avif';
  return 'unknown';
}

/**
 * PNG dimensions and colour type straight out of IHDR, plus whether a tRNS
 * chunk exists. Reading 30-odd bytes beats decoding a 20 MB image to answer
 * "could this have transparency?".
 */
function readPngHeader(b) {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  const bitDepth = b[24];
  const colorType = b[25];
  let hasAlpha = colorType === 4 || colorType === 6;

  if (colorType === 3) {
    // Palette images carry transparency in a tRNS chunk instead of a channel.
    let p = 8;
    while (p + 8 <= b.length) {
      const len = view.getUint32(p);
      const type = String.fromCharCode(b[p + 4], b[p + 5], b[p + 6], b[p + 7]);
      if (type === 'tRNS') { hasAlpha = true; break; }
      if (type === 'IDAT' || type === 'IEND') break;
      p += 12 + len;
    }
  }
  return { width, height, bitDepth, colorType, hasAlpha };
}

/**
 * Decode to ImageData.
 *
 * PNG goes through WASM rather than the browser on purpose: a canvas stores
 * pixels premultiplied, so `drawImage` + `getImageData` perturbs colour in
 * partly-transparent areas, and PNG→PNG is supposed to be lossless. Formats
 * whose only alpha-bearing paths are rare here use the browser decoder, which
 * is free and much faster.
 */
async function decodeToImageData(source) {
  const bytes = await toBytes(source);
  const format = sniffFormat(bytes);

  if (format === 'png') {
    await pngReady();
    return decodePng(bytes);
  }

  let bitmap;
  try {
    bitmap = await createImageBitmap(new Blob([bytes]));
  } catch {
    throw new Error(
      format === 'tiff'
        ? 'Browsers cannot decode TIFF. Convert it to PNG first.'
        : 'Could not decode that image.'
    );
  }
  const cv = document.createElement('canvas');
  cv.width = bitmap.width;
  cv.height = bitmap.height;
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close?.();
  return ctx.getImageData(0, 0, cv.width, cv.height);
}

/* ========================================================================== */
/* Probe — the port of src/main/converter.js:67-92                            */
/* ========================================================================== */

/** True when any pixel is less than fully opaque. */
function scanForTransparency(imageData) {
  const d = imageData.data;
  for (let i = 3; i < d.length; i += 4) if (d[i] !== 255) return true;
  return false;
}

/**
 * Dimensions, format and alpha for one file.
 *
 * `hasAlpha` only says an alpha channel exists — most PNGs carry one even when
 * every pixel is opaque. Warning about a matte colour on those would be noise,
 * so when a channel is present we pay for a decode to find out whether it is
 * actually used. Files without the channel skip that cost entirely.
 */
async function probe(file) {
  const bytes = await toBytes(file);
  const format = sniffFormat(bytes);
  const size = file instanceof Blob ? file.size : bytes.length;
  const name = (file && file.name) || 'image';

  let width = 0;
  let height = 0;
  let hasAlpha = false;

  if (format === 'png') {
    ({ width, height, hasAlpha } = readPngHeader(bytes));
  } else if (format === 'jpeg' || format === 'bmp') {
    hasAlpha = false; // neither format has an alpha channel at all
  } else {
    hasAlpha = true; // webp/gif/avif may; assume so until the decode says otherwise
  }

  let hasTransparency = false;
  if (hasAlpha) {
    const img = await decodeToImageData(bytes);
    width = img.width;
    height = img.height;
    hasTransparency = scanForTransparency(img);
  } else if (!width) {
    const bitmap = await createImageBitmap(new Blob([bytes]));
    width = bitmap.width;
    height = bitmap.height;
    bitmap.close?.();
  }

  return {
    name, size, width, height, format,
    hasAlpha,
    hasTransparency,
    isAnimated: false,
  };
}

/* ========================================================================== */
/* Pixel work                                                                 */
/* ========================================================================== */

function hexToRgb(hex) {
  const h = String(hex || '#ffffff').replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const n = parseInt(full, 16);
  if (Number.isNaN(n)) return { r: 255, g: 255, b: 255 };
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

/**
 * Composite onto a solid colour. JPEG has no alpha channel, so anything
 * transparent has to land on something; making that explicit beats letting the
 * encoder pick black.
 */
function flatten(imageData, background) {
  const { r, g, b } = hexToRgb(background);
  const src = imageData.data;
  const out = new Uint8ClampedArray(src.length);
  for (let i = 0; i < src.length; i += 4) {
    const a = src[i + 3] / 255;
    const inv = 1 - a;
    out[i] = src[i] * a + r * inv;
    out[i + 1] = src[i + 1] * a + g * inv;
    out[i + 2] = src[i + 2] * a + b * inv;
    out[i + 3] = 255;
  }
  return new ImageData(out, imageData.width, imageData.height);
}

/**
 * sharp's `fit: 'inside'` + `withoutEnlargement: true` + lanczos3, which is
 * what the batch resize cap means. Zero for a dimension means "unconstrained".
 */
async function resizeInside(imageData, maxWidth, maxHeight) {
  const scale = Math.min(
    maxWidth > 0 ? maxWidth / imageData.width : Infinity,
    maxHeight > 0 ? maxHeight / imageData.height : Infinity,
    1
  );
  if (!(scale < 1)) return imageData;

  const width = Math.max(1, Math.round(imageData.width * scale));
  const height = Math.max(1, Math.round(imageData.height * scale));
  await resizeReady();
  return resizeImageData(imageData, { width, height, method: 'lanczos3', premultiply: true, linearRGB: true });
}

/* ========================================================================== */
/* Encode                                                                     */
/* ========================================================================== */

/**
 * Encode to bytes. Deliberately keeps `src/main/converter.js`'s option shape so
 * the existing call sites in app.js, convert.js and pdfout.js barely change.
 *
 * @param {ImageData|Uint8Array|Blob} source
 * @param {object} options  format, preset, quality, chromaSubsampling, mozjpeg,
 *                          background, maxWidth, maxHeight
 * @returns {Promise<{bytes: Uint8Array, width: number, height: number, format: string}>}
 */
async function encode(source, options = {}) {
  const {
    format = 'jpeg',
    background = '#ffffff',
    maxWidth = 0,
    maxHeight = 0,
  } = options;

  let img = source instanceof ImageData ? source : await decodeToImageData(source);
  if (maxWidth > 0 || maxHeight > 0) img = await resizeInside(img, maxWidth, maxHeight);

  let bytes;
  if (format === 'jpeg') {
    const sharpOpts = presetOptions(options);
    await jpegReady();
    bytes = new Uint8Array(await encodeJpeg(flatten(img, background), toMozJpegOptions(sharpOpts)));
  } else if (format === 'png') {
    await pngReady();
    bytes = new Uint8Array(await encodePng(img));
  } else if (format === 'webp') {
    const preset = options.preset || 'max';
    // Mirrors converter.js:164-167 — only `max` is lossless, everything else
    // rides quality 100 unless the user picked custom.
    const quality = preset === 'custom' ? clamp(Number(options.quality ?? 95), 1, 100) : 100;
    await webpReady();
    bytes = new Uint8Array(await encodeWebp(img, {
      quality,
      lossless: preset === 'max' ? 1 : 0,
      method: 6, // sharp's effort: 6
    }));
  } else {
    throw new Error(`Unsupported output format: ${format}`);
  }

  return { bytes, width: img.width, height: img.height, format };
}

/* ========================================================================== */
/* JPEG marker parse — the 4:4:4 guarantee, verified rather than assumed      */
/* ========================================================================== */

/**
 * Read the frame header out of a JPEG. Progressive files use SOF2 rather than
 * SOF0, so every non-differential SOF marker is accepted.
 *
 * @returns {{width, height, components, subsampling, progressive}|null}
 */
function jpegInfo(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  let p = 2;
  while (p + 3 < b.length) {
    if (b[p] !== 0xff) { p++; continue; }
    const marker = b[p + 1];
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { p += 2; continue; }
    if (marker === 0xd9 || marker === 0xda) return null; // hit the scan, no SOF
    const len = (b[p + 2] << 8) | b[p + 3];
    const isSof = (marker >= 0xc0 && marker <= 0xcf)
      && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isSof) {
      const height = (b[p + 5] << 8) | b[p + 6];
      const width = (b[p + 7] << 8) | b[p + 8];
      const n = b[p + 9];
      const components = [];
      for (let i = 0; i < n; i++) {
        const o = p + 10 + i * 3;
        components.push({ id: b[o], h: b[o + 1] >> 4, v: b[o + 1] & 15 });
      }
      const y = components[0] || { h: 1, v: 1 };
      return {
        width,
        height,
        components,
        progressive: marker === 0xc2,
        // Luma sampling factors of 1×1 mean the chroma planes are full size.
        subsampling: n < 3 ? 'grayscale'
          : y.h === 1 && y.v === 1 ? '4:4:4'
            : y.h === 2 && y.v === 2 ? '4:2:0'
              : y.h === 2 && y.v === 1 ? '4:2:2'
                : `${y.h}x${y.v}`,
      };
    }
    p += 2 + len;
  }
  return null;
}

/* ========================================================================== */

window.Codecs = {
  PRESETS,
  probe,
  encode,
  decodeToImageData,
  resizeInside,
  flatten,
  hexToRgb,
  jpegInfo,
  toMozJpegOptions,
  presetOptions,
  /** fflate, for the batch-convert ZIP fallback. */
  zipSync,
};
