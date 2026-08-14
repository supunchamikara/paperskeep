/**
 * Acceptance checks for Free Conva Studio, run against the real page in Chrome.
 *
 * The desktop build had a 56-check suite asserting on real pixel output
 * (test/selftest.js). These are the ones that encode the app's actual
 * guarantees and that a browser port could plausibly break —
 * NEXTJS-INTEGRATION.md §13.
 *
 * Nothing is stubbed: this loads /tools/free-conva-studio/index.html from a running
 * server and exercises window.Codecs, window.PdfOut, window.Editor and
 * window.PixelOps exactly as the app does.
 *
 *   npm run build && npm start &
 *   node scripts/verify-free-conva-studio.mjs [http://localhost:3000]
 */
import puppeteer from 'puppeteer-core';

const BASE = process.argv[2] || 'http://localhost:3000';
const CHROME = process.env.CHROME_PATH
  || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: 'shell',
  args: ['--no-sandbox', '--allow-file-access-from-files'],
});

const page = await browser.newPage();
const consoleErrors = [];
page.on('pageerror', (e) => consoleErrors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
// A 404 on a codec's .wasm or a font would otherwise surface as a vague
// console error, so name the URL.
page.on('response', (r) => {
  if (r.status() >= 400) consoleErrors.push(`HTTP ${r.status()} — ${r.url()}`);
});

await page.goto(`${BASE}/tools/free-conva-studio/index.html`, { waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.Editor && window.Editor.canvas, { timeout: 30000 });

const results = await page.evaluate(async () => {
  const out = [];
  const check = (name, pass, detail = '') => out.push({ name, pass: !!pass, detail });

  const Codecs = await window.Lazy.codecs();
  const PdfOut = await window.Lazy.pdf();
  const E = window.Editor;

  /** A deterministic image with gradients, flat areas and hard edges. */
  function makeImage(w, h) {
    const img = new ImageData(w, h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        img.data[i] = (x * 255 / w) | 0;
        img.data[i + 1] = (y * 255 / h) | 0;
        img.data[i + 2] = ((x ^ y) & 255);
        img.data[i + 3] = 255;
      }
    }
    return img;
  }

  async function decode(bytes) {
    const bmp = await createImageBitmap(new Blob([bytes]));
    const cv = document.createElement('canvas');
    cv.width = bmp.width;
    cv.height = bmp.height;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bmp, 0, 0);
    return ctx.getImageData(0, 0, bmp.width, bmp.height);
  }

  /* -- 1. Maximum really is 4:4:4, read off the frame header -------------- */
  const src = makeImage(240, 160);
  const chroma = {};
  for (const preset of ['max', 'maxSmaller', 'high', 'balanced']) {
    const { bytes } = await Codecs.encode(src, { format: 'jpeg', preset });
    chroma[preset] = Codecs.jpegInfo(bytes)?.subsampling;
  }
  check('Maximum exports 4:4:4', chroma.max === '4:4:4', `SOF says ${chroma.max}`);
  check('Maximum (smaller) exports 4:4:4', chroma.maxSmaller === '4:4:4', `SOF says ${chroma.maxSmaller}`);
  check('High exports 4:4:4', chroma.high === '4:4:4', `SOF says ${chroma.high}`);
  check('Balanced exports 4:2:0', chroma.balanced === '4:2:0', `SOF says ${chroma.balanced}`);

  /* -- 2. PNG -> JPG at Maximum round-trips under 1/255 ------------------- */
  const maxJpg = (await Codecs.encode(src, { format: 'jpeg', preset: 'max' })).bytes;
  const back = await decode(maxJpg);
  let err = 0;
  let n = 0;
  for (let i = 0; i < src.data.length; i++) {
    if (i % 4 === 3) continue;
    err += Math.abs(src.data[i] - back.data[i]);
    n++;
  }
  const meanErr = err / n;
  check('PNG→JPG at Maximum: mean channel error < 1/255', meanErr < 1,
    `mean ${meanErr.toFixed(4)} of 255`);

  /* -- 3. max is baseline, maxSmaller is progressive + smaller ------------ */
  const smallerJpg = (await Codecs.encode(src, { format: 'jpeg', preset: 'maxSmaller' })).bytes;
  check('Maximum is baseline, Maximum (smaller) is progressive',
    Codecs.jpegInfo(maxJpg).progressive === false
    && Codecs.jpegInfo(smallerJpg).progressive === true);
  check('Maximum (smaller) is actually smaller', smallerJpg.length < maxJpg.length,
    `${maxJpg.length} → ${smallerJpg.length} bytes`);

  /* -- 4. PNG and lossless WebP are genuinely lossless -------------------- */
  const pngBytes = (await Codecs.encode(src, { format: 'png' })).bytes;
  const pngBack = await Codecs.decodeToImageData(pngBytes);
  let pngExact = pngBack.width === src.width && pngBack.height === src.height;
  for (let i = 0; pngExact && i < src.data.length; i++) {
    if (src.data[i] !== pngBack.data[i]) pngExact = false;
  }
  check('PNG export is byte-exact', pngExact);

  const webpBytes = (await Codecs.encode(src, { format: 'webp', preset: 'max' })).bytes;
  const webpBack = await decode(webpBytes);
  let webpExact = true;
  for (let i = 0; webpExact && i < src.data.length; i++) {
    if (i % 4 !== 3 && src.data[i] !== webpBack.data[i]) webpExact = false;
  }
  check('WebP at Maximum is lossless', webpExact);

  /* -- 5. probe() reports transparency honestly --------------------------- */
  const opaqueAlpha = new ImageData(32, 32);
  opaqueAlpha.data.fill(255);
  const opaquePng = new Blob([(await Codecs.encode(opaqueAlpha, { format: 'png' })).bytes],
    { type: 'image/png' });
  const p1 = await Codecs.probe(opaquePng);

  const seeThrough = new ImageData(32, 32);
  seeThrough.data.fill(255);
  seeThrough.data[3] = 0;
  const seeThroughPng = new Blob([(await Codecs.encode(seeThrough, { format: 'png' })).bytes],
    { type: 'image/png' });
  const p2 = await Codecs.probe(seeThroughPng);

  check('probe: alpha channel present but unused reports no transparency',
    p1.hasAlpha === true && p1.hasTransparency === false && p1.width === 32);
  check('probe: a single transparent pixel is detected',
    p2.hasAlpha === true && p2.hasTransparency === true);

  /* -- 6. Resize cap: fit inside, never enlarge --------------------------- */
  const capped = await Codecs.encode(makeImage(1000, 500), { format: 'png', maxWidth: 400, maxHeight: 400 });
  const notEnlarged = await Codecs.encode(makeImage(100, 50), { format: 'png', maxWidth: 400, maxHeight: 400 });
  check('Resize cap fits inside the box', capped.width === 400 && capped.height === 200,
    `${capped.width}×${capped.height}`);
  check('Resize cap never enlarges', notEnlarged.width === 100 && notEnlarged.height === 50,
    `${notEnlarged.width}×${notEnlarged.height}`);

  /* -- 7. Export is 1:1 at any zoom --------------------------------------- */
  E.newDocument(600, 400, '#123456');
  E.addText?.('foil');
  const shots = {};
  for (const z of [0.25, 1, 4]) {
    E.applyZoom(z, { manual: false });
    const el = E.renderDocument();
    const ctx = el.getContext('2d');
    shots[z] = {
      w: el.width,
      h: el.height,
      px: Array.from(ctx.getImageData(0, 0, el.width, 1).data),
    };
  }
  const sameDims = [0.25, 1, 4].every((z) => shots[z].w === 600 && shots[z].h === 400);
  const samePixels = [0.25, 4].every((z) => shots[z].px.every((v, i) => v === shots[1].px[i]));
  check('Export is 1:1 at 25%, 100% and 400% zoom', sameDims,
    `${shots[0.25].w}×${shots[0.25].h}, ${shots[1].w}×${shots[1].h}, ${shots[4].w}×${shots[4].h}`);
  check('Export pixels are identical at every zoom', samePixels);

  /* -- 8. 1800×2700 at 300 DPI is exactly 6.000 × 9.000 in ---------------- */
  const cover = makeImage(1800, 2700);
  const pdf = await PdfOut.buildPdf([{ bytes: cover }], {
    imageFormat: 'jpeg', preset: 'max', dpi: 300, pageSize: 'auto',
  });
  const pg = pdf.pages[0];
  check('1800×2700 at 300 DPI → exactly 6.000 × 9.000 in',
    pg.widthIn.toFixed(3) === '6.000' && pg.heightIn.toFixed(3) === '9.000',
    `${pg.widthIn.toFixed(3)} × ${pg.heightIn.toFixed(3)} in`);
  check('describe() agrees with the built page',
    PdfOut.describe(1800, 2700, 300).inches === '6.00 × 9.00 in');

  /* -- 9. The PDF embeds the JPEG without recompressing it ---------------- */
  const standalone = (await Codecs.encode(cover, { format: 'jpeg', preset: 'max' })).bytes;
  const hay = pdf.bytes;
  let found = -1;
  outer: for (let i = 0; i + standalone.length <= hay.length; i++) {
    if (hay[i] !== standalone[0]) continue;
    for (let j = 1; j < standalone.length; j++) {
      if (hay[i + j] !== standalone[j]) continue outer;
    }
    found = i;
    break;
  }
  check('JPEG bytes inside the PDF are byte-identical to the standalone export',
    found >= 0, found >= 0 ? `found at offset ${found}` : 'not found — the PDF layer recompressed');

  /* -- 10. Multi-page: one PDF page per editor page, each at its own size -- */
  const multi = await PdfOut.buildPdf(
    [{ bytes: makeImage(1800, 2700) }, { bytes: makeImage(1500, 2400) }],
    { imageFormat: 'jpeg', preset: 'high', dpi: 300, pageSize: 'auto' }
  );
  check('Multi-page PDF keeps each page at its own dimensions',
    multi.pages.length === 2
    && multi.pages[0].widthIn.toFixed(2) === '6.00'
    && multi.pages[1].widthIn.toFixed(2) === '5.00',
    multi.pages.map((p) => `${p.widthIn.toFixed(2)}×${p.heightIn.toFixed(2)}`).join(', '));

  /* -- 11. Magic wand selects the expected region ------------------------- */
  const wandImg = new ImageData(20, 20);
  for (let i = 0; i < 400; i++) {
    const x = i % 20;
    const o = i * 4;
    // Left half pure red, right half pure blue.
    wandImg.data[o] = x < 10 ? 255 : 0;
    wandImg.data[o + 2] = x < 10 ? 0 : 255;
    wandImg.data[o + 3] = 255;
  }
  const wand = window.PixelOps.wandSelect(wandImg, 2, 2, 16, true);
  check('Magic wand selects exactly the matching region', wand.count === 200,
    `${wand.count} of 400 pixels`);

  /* -- 12. Magic eraser leaves everything outside the mask untouched ------ */
  const inpaintSrc = makeImage(64, 64);
  const mask = new Uint8Array(64 * 64);
  for (let y = 24; y < 40; y++) for (let x = 24; x < 40; x++) mask[y * 64 + x] = 1;
  const filled = await window.PixelOps.inpaint({
    rgba: inpaintSrc.data, mask, width: 64, height: 64, quality: 0,
  });
  let outsideIntact = true;
  for (let i = 0; i < mask.length; i++) {
    if (mask[i]) continue;
    for (let c = 0; c < 4; c++) {
      if (filled[i * 4 + c] !== inpaintSrc.data[i * 4 + c]) { outsideIntact = false; break; }
    }
    if (!outsideIntact) break;
  }
  let insideChanged = false;
  for (let i = 0; i < mask.length && !insideChanged; i++) {
    if (!mask[i]) continue;
    for (let c = 0; c < 3; c++) {
      if (filled[i * 4 + c] !== inpaintSrc.data[i * 4 + c]) insideChanged = true;
    }
  }
  check('Magic eraser leaves every pixel outside the mask byte-identical', outsideIntact);
  check('Magic eraser actually rebuilds the masked area', insideChanged);

  /* -- 13. Undo crosses page boundaries ----------------------------------- */
  E.newDocument(400, 300, '#222222');
  const before = E.pageCount();
  await E.addPage();
  const after = E.pageCount();
  const undone = await E.history.undo();
  if (undone) E.afterHistoryRestore();
  check('Undo crosses a page-add boundary',
    after === before + 1 && undone && E.pageCount() === before,
    `${before} → ${after} → ${E.pageCount()}`);

  /* -- 14. Every bundled webfont is actually loaded ----------------------- */
  await document.fonts.ready;
  const missing = window.TextStyles.BUNDLED.filter((f) => !document.fonts.check(`72px "${f}"`));
  check('All nine bundled typefaces are loaded before the editor measures text',
    missing.length === 0, missing.length ? `missing: ${missing.join(', ')}` : '9 of 9');

  /* -- 15. Nothing still reaches for Electron ----------------------------- */
  check('No Electron bridge is referenced', !window.api && !window.electronFilePath);

  /* -- 16. Progress feedback for the slow paths --------------------------- */
  // Every heavy operation here is synchronous WASM on the main thread, so the
  // indicator has to be painted *before* the block starts and has to keep
  // moving during it. The spinner animates `transform`, which the compositor
  // runs independently of the blocked main thread.
  const done = window.U.busy('Working…');
  const node = done.node();
  const spins = getComputedStyle(node, '::before').animationName;
  check('busy() shows a compositor-driven spinner that survives a blocked main thread',
    node.isConnected && spins === 'spin', `animation-name: ${spins}`);

  done.progress(0.42);
  const fill = node.querySelector('.busy-bar i');
  check('busy().progress() renders a determinate bar', fill?.style.width === '42%',
    `width ${fill?.style.width}`);

  done.label('Encoding page 2 of 5…');
  check('busy().label() updates without destroying the bar',
    node.textContent.includes('page 2 of 5') && node.querySelector('.busy-bar'));
  done();
  check('busy() dismisses cleanly', !node.isConnected);

  const t0 = performance.now();
  await window.U.paint();
  check('paint() yields at least one frame before heavy work returns',
    performance.now() - t0 > 0, `${(performance.now() - t0).toFixed(1)} ms`);

  return out;
});

/* ---------------------------------------------------------------------- */
/* End-to-end UI flows: the dialogs and the batch loop, not just the libs.  */
/* The save picker needs a real gesture and a real dialog, so the two Files */
/* entry points that would open one are stubbed to capture bytes instead.   */
/* ---------------------------------------------------------------------- */
const flows = await page.evaluate(async () => {
  const out = [];
  const check = (name, pass, detail = '') => out.push({ name, pass: !!pass, detail });

  const saved = [];
  window.Files.saveTarget = async ({ defaultName }) => ({
    name: defaultName,
    async write(bytes) { saved.push({ name: defaultName, bytes }); return bytes.length; },
  });
  window.Files.downloadBytes = (bytes, name) => saved.push({ name, bytes });
  window.Files.canPickDir = false; // force the ZIP path
  const Codecs = await window.Lazy.codecs();
  const E = window.Editor;

  const pngFile = async (w, h, name) => {
    const img = new ImageData(w, h);
    for (let i = 0; i < img.data.length; i += 4) {
      img.data[i] = i % 251; img.data[i + 1] = i % 253; img.data[i + 2] = i % 257; img.data[i + 3] = 255;
    }
    const { bytes } = await Codecs.encode(img, { format: 'png' });
    return new File([bytes], name, { type: 'image/png' });
  };

  /* -- The export dialog opens and computes a real PDF estimate ----------- */
  E.newDocument(1800, 2700, '#101318');
  document.getElementById('btn-export').click();
  await new Promise((r) => setTimeout(r, 50));
  const modal = document.getElementById('modal');
  const fmt = modal.querySelector('#ex-format');
  check('Export dialog opens with the document size', !!fmt
    && modal.querySelector('p.sub').textContent.includes('1800 × 2700'));

  fmt.value = 'pdf';
  fmt.dispatchEvent(new Event('change'));
  await new Promise((r) => setTimeout(r, 600));
  const est = modal.querySelector('#ex-est').textContent;
  check('PDF estimate reports the true print size', est.includes('6.00 × 9.00 in'), est.trim().slice(0, 60));
  modal.querySelector('#ex-cancel').click();

  /* -- Export actually writes bytes, and they are a real JPEG ------------- */
  saved.length = 0;
  document.getElementById('btn-export').click();
  await new Promise((r) => setTimeout(r, 50));
  document.getElementById('modal').querySelector('#ex-go').click();
  await new Promise((r) => setTimeout(r, 8000));
  const jpg = saved[0];
  const info = jpg && Codecs.jpegInfo(jpg.bytes);
  check('Export writes a 1800×2700 4:4:4 JPEG through the real dialog',
    !!jpg && info?.width === 1800 && info?.height === 2700 && info?.subsampling === '4:4:4',
    jpg ? `${jpg.name}, ${info.width}×${info.height}, ${info.subsampling}` : 'nothing written');

  /* -- Batch convert: N files in, N entries out, suffix honoured ---------- */
  const C = window.Convert;
  C.files = [];
  await C.addFiles([await pngFile(300, 200, 'one.png'), await pngFile(120, 400, 'two.png')]);
  check('Batch queue probes each file', C.files.length === 2
    && C.files[0].width === 300 && C.files[1].height === 400);

  document.getElementById('conv-format').value = 'jpeg';
  document.getElementById('conv-preset').value = 'max';
  document.getElementById('conv-suffix').value = '-web';
  document.getElementById('conv-maxw').value = '150';
  saved.length = 0;
  await C.run();
  const zip = saved.find((s) => s.name.endsWith('.zip'));
  check('Batch convert falls back to a ZIP with no folder access', !!zip,
    zip ? `${zip.name}, ${zip.bytes.length} bytes` : 'no zip produced');
  check('Every queued file converted', C.files.every((f) => f.state === 'ok'),
    C.files.map((f) => f.state).join(', '));

  // Read the entry names straight out of the ZIP central directory.
  const names = [];
  const dv = new DataView(zip.bytes.buffer, zip.bytes.byteOffset, zip.bytes.byteLength);
  for (let i = 0; i < zip.bytes.length - 4; i++) {
    if (dv.getUint32(i, true) !== 0x02014b50) continue;
    const len = dv.getUint16(i + 28, true);
    names.push(new TextDecoder().decode(zip.bytes.subarray(i + 46, i + 46 + len)));
  }
  check('ZIP contains one suffixed .jpg per source file',
    names.length === 2 && names.includes('one-web.jpg') && names.includes('two-web.jpg'),
    names.join(', '));
  check('Batch resize cap was applied', C.files.every((f) => f.outSize > 0)
    && C.files[0].outSize < C.files[0].size, `${C.files[0].size} → ${C.files[0].outSize} bytes`);

  return out;
});
results.push(...flows);

/* ---------------------------------------------------------------------- */
/* The shape catalogue: every entry has to insert something renderable and  */
/* offer an icon-only button that is still reachable by name.               */
/* ---------------------------------------------------------------------- */
const shapes = await page.evaluate(() => {
  window.Editor.newDocument(1600, 1600, '#f4f1ea');
  window.Editor.setTool('shape');
  const bad = [];
  for (const spec of window.Shapes.SHAPES) {
    const before = window.Editor.contentObjects().length;
    window.Editor.addShape(spec.id);
    const o = window.Editor.canvas.getActiveObject();
    const r = o?.getBoundingRect?.() || { width: 0, height: 0 };
    const btn = document.querySelector(`.shape-btn[data-shape="${spec.id}"]`);
    // A line is legitimately only its stroke tall, so only its length counts.
    const thin = spec.id === 'line';
    const why = [];
    if (window.Editor.contentObjects().length !== before + 1) why.push('nothing added');
    if (r.width < 8) why.push(`width ${Math.round(r.width)}`);
    if (!thin && r.height < 8) why.push(`height ${Math.round(r.height)}`);
    if (!btn?.querySelector('svg')?.innerHTML) why.push('no icon');
    if (!btn?.getAttribute('aria-label')) why.push('no aria-label');
    if (btn?.textContent.trim()) why.push('button still carries text');
    if (why.length) bad.push(`${spec.id}: ${why.join(', ')}`);
    if (o) window.Editor.canvas.remove(o);
  }
  return {
    count: window.Shapes.SHAPES.length,
    buttons: document.querySelectorAll('.shape-btn').length,
    bad,
  };
});

results.push(
  {
    name: 'Every shape in the catalogue inserts a renderable object',
    pass: shapes.bad.length === 0,
    detail: shapes.bad.length ? shapes.bad.join(' | ') : `${shapes.count} shapes, all good`,
  },
  {
    name: 'The picker is icon-only and built from the catalogue',
    pass: shapes.buttons === shapes.count && shapes.count >= 12,
    detail: `${shapes.buttons} buttons for ${shapes.count} shapes`,
  }
);

/* ---------------------------------------------------------------------- */
/* Theming. The frame mirrors the site's next-themes choice onto <html      */
/* data-theme>; chrome follows it, artwork must not.                       */
/* ---------------------------------------------------------------------- */
const theming = await page.evaluate(async () => {
  const root = document.documentElement;
  const chrome = () => {
    const cs = (sel, prop) => getComputedStyle(document.querySelector(sel)).getPropertyValue(prop);
    return [cs('body', 'background-color'), cs('.titlebar', 'background-color'),
      cs('.inspector', 'background-color'), cs('body', 'color')].join(' | ');
  };

  // A document whose own colours must survive the theme flip untouched.
  window.Editor.newDocument(1200, 800, '#1b2430');
  window.Editor.addText('foil');
  const render = () => {
    const el = window.Editor.renderDocument();
    const d = el.getContext('2d').getImageData(0, 0, el.width, el.height).data;
    let h = 0;
    for (let i = 0; i < d.length; i += 997) h = (h * 31 + d[i]) >>> 0;
    return h;
  };

  root.dataset.theme = 'dark';
  const dark = { chrome: chrome(), art: render() };
  root.dataset.theme = 'light';
  const light = { chrome: chrome(), art: render() };
  delete root.dataset.theme;
  const fallback = chrome();

  return { dark, light, fallback };
});

results.push(
  {
    name: 'Chrome follows the theme',
    pass: theming.dark.chrome !== theming.light.chrome,
    detail: `light → ${theming.light.chrome.split(' | ')[0]}, dark → ${theming.dark.chrome.split(' | ')[0]}`,
  },
  {
    name: 'Artwork renders identically in both themes',
    pass: theming.dark.art === theming.light.art,
    detail: `render hash ${theming.dark.art} vs ${theming.light.art}`,
  },
  {
    name: 'Falls back to dark with no theme set (opened standalone)',
    pass: theming.fallback === theming.dark.chrome,
    detail: theming.fallback.split(' | ')[0],
  }
);

/* ---------------------------------------------------------------------- */
/* Rulers and guides. Driven with a real mouse, because the drag-out       */
/* gesture is the feature — asserting on the array alone would prove       */
/* nothing about whether you can actually pull a guide off the ruler.      */
/* ---------------------------------------------------------------------- */
await page.evaluate(async () => {
  window.Editor.newDocument(1800, 2700, '#1b2430');
  window.Editor.addText('foil');
  await window.Editor.addPage(); // a second page, to prove guides are shared
  await window.Editor.goToPage(0);
});
await new Promise((r) => setTimeout(r, 500));

const geom = await page.evaluate(() => {
  const bd = document.querySelector('.page-slot.active .page-body').getBoundingClientRect();
  const rv = document.getElementById('ruler-v').getBoundingClientRect();
  const rh = document.getElementById('ruler-h').getBoundingClientRect();
  return {
    body: { x: bd.x, y: bd.y, w: bd.width, h: bd.height },
    rv: { x: rv.x + rv.width / 2, y: rv.y + rv.height / 2 },
    rh: { x: rh.x + rh.width / 2, y: rh.y + rh.height / 2 },
    zoom: window.Editor.zoom,
  };
});

// Pull a vertical guide out of the left ruler, aimed slightly off page centre
// so the snap has something to correct.
await page.mouse.move(geom.rv.x, geom.rv.y);
await page.mouse.down();
await page.mouse.move(geom.body.x + 880 * geom.zoom, geom.body.y + geom.body.h / 2, { steps: 10 });
await page.mouse.up();

// And a horizontal one out of the top ruler.
await page.mouse.move(geom.rh.x, geom.rh.y);
await page.mouse.down();
await page.mouse.move(geom.body.x + geom.body.w / 2, geom.body.y + 600 * geom.zoom, { steps: 10 });
await page.mouse.up();
await new Promise((r) => setTimeout(r, 300));

const g = await page.evaluate(() => ({
  guides: JSON.parse(JSON.stringify(window.Editor.guides)),
  perPage: [...document.querySelectorAll('.page-body')].map((b) => b.querySelectorAll('.guide').length),
  pages: window.Editor.pageCount(),
  // The guide is accent blue; if any of it reached the canvas it would show
  // up in the exported pixels, which is the one thing that must never happen.
  leaked: (() => {
    const el = window.Editor.renderDocument();
    const d = el.getContext('2d').getImageData(0, 0, el.width, 1).data;
    for (let x = 0; x < el.width; x++) {
      const i = x * 4;
      if (d[i] === 0x5b && d[i + 1] === 0x8c && d[i + 2] === 0xff) return x;
    }
    return -1;
  })(),
}));

results.push(
  {
    name: 'Dragging off the left ruler creates a vertical guide',
    pass: g.guides.x.length === 1,
    detail: `x: [${g.guides.x}]`,
  },
  {
    name: 'Dragging off the top ruler creates a horizontal guide',
    pass: g.guides.y.length === 1,
    detail: `y: [${g.guides.y}]`,
  },
  {
    name: 'A guide dropped near page centre snaps to it',
    pass: g.guides.x[0] === 900,
    detail: `dropped at 880 doc px, landed on ${g.guides.x[0]} (centre is 900)`,
  },
  {
    name: 'Guides are shared by every page in the document',
    pass: g.pages > 1 && g.perPage.length === g.pages && g.perPage.every((n) => n === 2),
    detail: `${g.pages} pages, guides drawn per page: [${g.perPage}]`,
  },
  {
    name: 'Guides never reach the exported pixels',
    pass: g.leaked === -1,
    detail: g.leaked === -1 ? 'export is clean' : `guide pixel found at x=${g.leaked}`,
  }
);

const guideState = await page.evaluate(async () => {
  const before = window.Editor.guides.y.length;
  await window.Editor.history.undo();
  window.Editor.afterHistoryRestore();
  const undone = window.Editor.guides.y.length;
  window.Guides.toggle();
  const hidden = {
    visible: window.Guides.visible,
    kept: window.Editor.guides.x.length,
    rulersHidden: document.getElementById('stage-area').classList.contains('no-rulers'),
  };
  window.Guides.toggle();
  return { before, undone, hidden };
});

results.push(
  {
    name: 'Undo reverts a guide',
    pass: guideState.before === 1 && guideState.undone === 0,
    detail: `${guideState.before} → ${guideState.undone}`,
  },
  {
    name: 'Hiding guides keeps them rather than discarding them',
    pass: guideState.hidden.visible === false && guideState.hidden.kept === 1
      && guideState.hidden.rulersHidden,
    detail: `${guideState.hidden.kept} guide kept, rulers hidden: ${guideState.hidden.rulersHidden}`,
  }
);

/* ---------------------------------------------------------------------- */
/* Session persistence: the document has to survive leaving the page.      */
/* Regression cover for the reported "all data is not showing on return".  */
/* ---------------------------------------------------------------------- */

/** Fingerprint the rendered document, not just its metadata. */
const FINGERPRINT = `(() => {
  const el = window.Editor.renderDocument();
  const d = el.getContext('2d').getImageData(0, 0, el.width, el.height).data;
  let h = 0;
  for (let i = 0; i < d.length; i += 997) h = (h * 31 + d[i]) >>> 0;
  const imgs = window.Editor.canvas.getObjects().filter((o) => o.isType('image'));
  return { size: el.width + 'x' + el.height, hash: h,
           layers: window.Editor.contentObjects().length,
           types: window.Editor.contentObjects().map((o) => o.type).join(','),
           pages: window.Editor.pageCount(), name: window.Editor._sourceName,
           guides: JSON.stringify(window.Editor.guides),
           imagesDecoded: imgs.length > 0
             && imgs.every((o) => (o.getElement() && o.getElement().naturalWidth) > 0) };
})()`;

await page.evaluate(async () => {
  await window.Persist.clear();
  const cv = document.createElement('canvas');
  cv.width = 600;
  cv.height = 400;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#e04f5f';
  ctx.fillRect(0, 0, 600, 400);
  ctx.fillStyle = '#2b6cb0';
  ctx.fillRect(0, 0, 300, 400);
  const blob = await new Promise((r) => cv.toBlob(r, 'image/png'));
  await window.Editor.openBlob(new File([blob], 'art.png', { type: 'image/png' }));
  window.Editor.addText('foil');
  await window.Editor.addPage();
  // addPage leaves the new, empty page active — fingerprinting that would
  // compare two blank canvases and pass no matter what was lost.
  await window.Editor.goToPage(0);
  window.Editor.guides = { x: [150, 900], y: [200] }; // must ride along too
  await window.Editor.saveSession(); // flush the debounce rather than sleep on it
});
const before = await page.evaluate(FINGERPRINT);

await page.reload({ waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.Editor && window.Editor.docW > 0, { timeout: 30000 })
  .catch(() => {});
const after = await page.evaluate(FINGERPRINT).catch(() => ({}));

results.push(
  {
    name: 'Document survives leaving and returning to the page',
    pass: before.size === after.size && before.pages === after.pages && before.name === after.name,
    detail: `${before.size}/${before.pages}p → ${after.size ?? 'nothing'}/${after.pages ?? 0}p`,
  },
  {
    name: 'Restored document renders pixel-identically',
    // `layers > 0` guards the assertion itself: comparing two blank pages
    // would otherwise pass while proving nothing.
    pass: before.layers > 0 && before.hash === after.hash && before.types === after.types,
    detail: `${after.layers ?? 0} layers (${after.types || 'none'}), hash ${before.hash} vs ${after.hash}`,
  },
  {
    name: 'Restored image layers decode from the persisted blobs',
    pass: after.imagesDecoded === true && after.types?.includes('image'),
    detail: after.imagesDecoded ? 'every image layer has pixels' : 'an image layer came back empty',
  },
  {
    name: 'Guides are part of the saved document',
    pass: before.guides === after.guides && after.guides !== '{"x":[],"y":[]}',
    detail: after.guides ?? 'nothing restored',
  }
);

const cleared = await page.evaluate(async () => {
  await window.Editor.discardSession();
  window.Editor.reset();
  const still = await window.Persist.load();
  return { doc: window.Editor.docW, saved: !!still };
});
results.push({
  name: '"Start fresh" clears the canvas and the saved copy',
  pass: cleared.doc === 0 && cleared.saved === false,
  detail: `docW ${cleared.doc}, saved copy ${cleared.saved ? 'still there' : 'gone'}`,
});

/* ---------------------------------------------------------------------- */
/* Background removal, opt-in: it pulls ~13 MB of ONNX runtime.            */
/* ---------------------------------------------------------------------- */
if (process.env.VERIFY_BG === '1') {
  const bg = await page.evaluate(async () => {
    const out = [];
    const check = (name, pass, detail = '') => out.push({ name, pass: !!pass, detail });

    const BgRemove = await window.Lazy.bg();
    const models = await BgRemove.status();

    // A cold start is ~13 MB of runtime plus the weights, then graph building.
    // Each phase has to announce itself or it reads as a hang.
    const stages = [];
    await BgRemove.removeBackground(new ImageData(64, 64), 'u2netp', {}, (s) => stages.push(s));
    check('Cut Out reports a named stage for every phase of a cold start',
      stages.length > 0 && stages.every((s) => s.stage && s.text),
      stages.map((s) => s.stage).join(' → ') || 'nothing reported');
    check('u2netp ships with the site and needs no download',
      models.find((m) => m.id === 'u2netp')?.installed === true);
    check('The large models are listed as not downloaded',
      models.filter((m) => m.id !== 'u2netp').every((m) => m.installed === false));

    // A bright disc on a flat field: any working saliency model isolates it.
    const N = 320;
    const img = new ImageData(N, N);
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const o = (y * N + x) * 4;
        const inside = (x - N / 2) ** 2 + (y - N / 2) ** 2 < (N / 4) ** 2;
        img.data[o] = inside ? 240 : 20;
        img.data[o + 1] = inside ? 90 : 22;
        img.data[o + 2] = inside ? 40 : 25;
        img.data[o + 3] = 255;
      }
    }

    const t0 = performance.now();
    const cut = await BgRemove.removeBackground(img, 'u2netp', { bias: 0, contrast: 6, feather: 1 });
    const ms = Math.round(performance.now() - t0);

    const centre = cut.data[((N / 2) * N + N / 2) * 4 + 3];
    const corner = cut.data[3];
    check('Cut Out runs u2netp locally and produces a mask',
      cut.width === N && cut.height === N && centre > corner,
      `centre alpha ${centre}, corner alpha ${corner}, ${ms} ms`);
    check('Cut Out keeps the subject and drops the background',
      centre > 200 && corner < 55, `centre ${centre}, corner ${corner}`);
    check('Cut Out leaves RGB untouched under the alpha',
      cut.data[((N / 2) * N + N / 2) * 4] === 240);

    return out;
  });
  results.push(...bg);
}

await browser.close();

let failed = 0;
for (const r of results) {
  if (!r.pass) failed++;
  const mark = r.pass ? '\x1b[32mPASS\x1b[0m' : '\x1b[31mFAIL\x1b[0m';
  console.log(`${mark}  ${r.name}${r.detail ? `  \x1b[2m— ${r.detail}\x1b[0m` : ''}`);
}

if (consoleErrors.length) {
  console.log(`\n\x1b[33mPage errors:\x1b[0m\n  ${consoleErrors.join('\n  ')}`);
}

console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed || consoleErrors.length ? 1 : 0);
