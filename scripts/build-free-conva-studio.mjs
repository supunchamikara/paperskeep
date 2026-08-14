/**
 * Bundles Free Conva Studio's npm-backed layers into public/tools/free-conva-studio/js/.
 *
 * The tool is served as a static app under public/ so its 6,500 lines of
 * imperative DOM code stay fully isolated from the Next site (see
 * NEXTJS-INTEGRATION.md §5, Option A). Files in public/ do not go through the
 * Next build, so a bare `import '@jsquash/jpeg'` would never resolve — this
 * script is what makes those imports work.
 *
 * Runs from `prebuild` and `predev`, so Vercel and local dev both get it.
 * Everything it writes is generated and gitignored.
 */
import { build } from 'esbuild';
import { cp, mkdir, rm, stat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const src = resolve(root, 'tools/free-conva-studio');
const out = resolve(root, 'public/tools/free-conva-studio/js');
const wasmOut = resolve(out, 'wasm');
const ortOut = resolve(out, 'ort');

/**
 * One bundle per concern, each assigning a single global, each loaded on
 * demand by js/lazy.js rather than at page load. Splitting them keeps the
 * editor's first paint free of pdf-lib and the ONNX runtime.
 */
const ENTRIES = [
  { in: 'codecs.entry.js', out: 'codecs.bundle.js' },
  { in: 'pdfout.entry.js', out: 'pdfout.bundle.js' },
  { in: 'bgremove.entry.js', out: 'bgremove.bundle.js' },
];

/**
 * The codec WASM. @jsquash resolves these relative to its own module URL,
 * which no longer exists once bundled, so codecs.entry.js loads them from here
 * by explicit path instead.
 */
const WASM = [
  '@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm',
  '@jsquash/png/codec/pkg/squoosh_png_bg.wasm',
  '@jsquash/webp/codec/enc/webp_enc.wasm',
  '@jsquash/webp/codec/enc/webp_enc_simd.wasm',
  '@jsquash/resize/lib/resize/pkg/squoosh_resize_bg.wasm',
];

/**
 * The ONNX runtime, for background removal.
 *
 * Served from our own origin rather than a CDN: the runtime loads its glue
 * with a dynamic `import()`, so a CDN would have to go in `script-src`. These
 * are large (~13 MB) but gitignored, copied at build time, and only fetched
 * when a visitor opens the Cut Out tool.
 *
 * The plain SIMD build is enough — bgremove.entry.js asks for the `wasm`
 * execution provider with one thread, so the 26 MB WebGPU/jsep build and the
 * jspi and asyncify variants are all dead weight.
 */
const ORT = [
  'onnxruntime-web/dist/ort-wasm-simd-threaded.mjs',
  'onnxruntime-web/dist/ort-wasm-simd-threaded.wasm',
];

async function main() {
  await rm(wasmOut, { recursive: true, force: true });
  await rm(ortOut, { recursive: true, force: true });
  await mkdir(wasmOut, { recursive: true });
  await mkdir(ortOut, { recursive: true });

  const copies = [
    ...WASM.map((spec) => [spec, wasmOut]),
    ...ORT.map((spec) => [spec, ortOut]),
  ];
  for (const [spec, dir] of copies) {
    await cp(resolve(root, 'node_modules', spec), resolve(dir, spec.split('/').pop()));
  }

  /*
   * The runtime's byte size, baked in so the Cut Out progress bar has a real
   * denominator. It cannot be read from the response: Next serves .wasm
   * compressed and chunked, so there is no content-length on the wire, and
   * without a total the bar would sit at 0% through a 13 MB download.
   */
  const ortWasm = ORT.find((s) => s.endsWith('.wasm'));
  const { size: ortBytes } = await stat(resolve(ortOut, ortWasm.split('/').pop()));

  await Promise.all(ENTRIES.map((entry) => build({
    entryPoints: [resolve(src, entry.in)],
    outfile: resolve(out, entry.out),
    bundle: true,
    minify: true,
    format: 'iife',
    target: ['es2020'],
    platform: 'browser',
    legalComments: 'none',
    logLevel: 'warning',
    define: { __ORT_WASM_BYTES__: String(ortBytes) },
  })));

  const sizes = await Promise.all(ENTRIES.map(async (e) => {
    const { size } = await stat(resolve(out, e.out));
    return `${e.out} ${(size / 1024).toFixed(0)} KB`;
  }));
  console.log(
    `free-conva-studio: ${sizes.join(', ')}, ${WASM.length} codec wasm, ONNX runtime`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
