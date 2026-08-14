/**
 * App shell: view switching, file open/drop, export, keyboard shortcuts and
 * the background-removal model manager.
 */
(function () {
  'use strict';

  const { $, $$, on, toast, fmtBytes, modal, busy } = window.U;
  const E = window.Editor;
  const F = window.Files;

  /* ------------------------------- views -------------------------------- */

  function showView(name) {
    $$('.tab').forEach((t) => t.classList.toggle('active', t.dataset.view === name));
    $$('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${name}`));
    if (name === 'editor' && E.hasDocument() && E.fitOnResize) E.zoomToFit();
  }

  /* -------------------------------- open -------------------------------- */

  async function openDialog({ asLayer = false } = {}) {
    const files = await F.pickImages({ multi: false });
    if (!files.length) return;
    try {
      await E.openBlob(files[0], { asLayer });
      showView('editor');
    } catch (err) {
      toast(err.message, 'bad');
    }
  }

  function wireDrops() {
    const stage = $('#stage');
    ['dragenter', 'dragover'].forEach((ev) => stage.addEventListener(ev, (e) => {
      e.preventDefault();
      stage.classList.add('dragover');
    }));
    ['dragleave', 'drop'].forEach((ev) => stage.addEventListener(ev, (e) => {
      e.preventDefault();
      stage.classList.remove('dragover');
    }));
    stage.addEventListener('drop', async (e) => {
      const files = Array.from(e.dataTransfer.files);
      if (!files.length) return;
      const asLayer = E.hasDocument() && e.altKey;
      try {
        await E.openBlob(files[0], { asLayer });
      } catch (err) {
        toast(err.message, 'bad');
      }
    });
    // Never let a stray drop navigate the window away.
    window.addEventListener('dragover', (e) => e.preventDefault());
    window.addEventListener('drop', (e) => e.preventDefault());
  }

  /* ------------------------------- export ------------------------------- */

  async function exportDialog() {
    if (!E.hasDocument()) { toast('Nothing to export yet.'); return; }

    const name = E.suggestedName();
    modal(`
      <h2>Export</h2>
      <p class="sub">${E.docW} × ${E.docH} px${E.pageCount() > 1 ? ` · ${E.pageCount()} pages` : ''}</p>
      ${E.pageCount() > 1 ? `
      <div class="row"><label>Pages</label>
        <select id="ex-scope">
          <option value="all" selected>All ${E.pageCount()} pages</option>
          <option value="current">This page only (page ${E.activeIndex + 1})</option>
        </select>
      </div>` : ''}
      <div class="row"><label>Format</label>
        <select id="ex-format">
          <option value="jpeg" selected>JPG</option>
          <option value="png">PNG (keeps transparency)</option>
          <option value="webp">WebP</option>
          <option value="pdf">PDF (print-ready)</option>
        </select>
      </div>
      <div class="row" id="ex-q-row"><label>Quality</label>
        <select id="ex-preset">
          <option value="max" selected>Maximum — no quality loss</option>
          <option value="maxSmaller">Maximum — smaller file (MozJPEG)</option>
          <option value="high">High (95)</option>
          <option value="balanced">Balanced (85)</option>
        </select>
      </div>
      <div class="row" id="ex-bg-row"><label>Matte</label><input type="color" id="ex-bg" value="#ffffff"></div>

      <div id="ex-pdf" class="hidden">
        <div class="row"><label>Page</label>
          <select id="ex-page">
            <option value="auto" selected>Match artwork (recommended)</option>
            <option value="letter">US Letter</option>
            <option value="a4">A4</option>
            <option value="a5">A5</option>
            <option value="legal">US Legal</option>
            <option value="a3">A3</option>
            <option value="tabloid">Tabloid</option>
          </select>
        </div>
        <div class="row"><label>DPI</label>
          <select id="ex-dpi">
            <option value="300" selected>300 — print</option>
            <option value="600">600 — fine art</option>
            <option value="150">150 — proof</option>
            <option value="72">72 — screen</option>
          </select>
        </div>
        <div class="row" id="ex-margin-row"><label>Margin</label>
          <select id="ex-margin">
            <option value="0" selected>None (full bleed)</option>
            <option value="18">0.25 in</option>
            <option value="36">0.5 in</option>
            <option value="72">1 in</option>
          </select>
        </div>
        <div class="row"><label>Image</label>
          <select id="ex-pdfimg">
            <option value="jpeg" selected>JPG inside PDF — smaller file</option>
            <option value="png">PNG inside PDF — lossless, keeps transparency</option>
          </select>
        </div>
        <div class="row"><label>Title</label><input type="text" id="ex-title" placeholder="optional" maxlength="120"></div>
        <div class="row"><label>Author</label><input type="text" id="ex-author" placeholder="optional" maxlength="120"></div>
      </div>

      <div class="est" id="ex-est"></div>
      <div class="actions">
        <button class="btn ghost" id="ex-cancel">Cancel</button>
        <button class="btn primary" id="ex-go">Save…</button>
      </div>
    `, (box, close) => {
      const fmtSel = box.querySelector('#ex-format');
      const pageSel = box.querySelector('#ex-page');
      const dpiSel = box.querySelector('#ex-dpi');

      const sync = async () => {
        const f = fmtSel.value;
        const isPdf = f === 'pdf';
        const pdfImg = box.querySelector('#ex-pdfimg').value;
        const usesJpeg = f === 'jpeg' || (isPdf && pdfImg === 'jpeg');

        box.querySelector('#ex-pdf').classList.toggle('hidden', !isPdf);
        box.querySelector('#ex-bg-row').style.display = usesJpeg ? '' : 'none';
        box.querySelector('#ex-q-row').style.display = (f === 'png' || (isPdf && pdfImg === 'png'))
          ? 'none' : '';
        box.querySelector('#ex-margin-row').style.display =
          pageSel.value === 'auto' ? 'none' : '';

        const est = box.querySelector('#ex-est');
        const scope = box.querySelector('#ex-scope')?.value || 'current';
        const many = scope === 'all' && E.pageCount() > 1;
        if (isPdf && many) {
          const dpi = Number(dpiSel.value);
          est.innerHTML = `One PDF with <b>${E.pageCount()} pages</b>, each sized from its own page at ${dpi} DPI.`;
        } else if (!isPdf && many) {
          est.innerHTML = `Writes <b>${E.pageCount()} numbered files</b> next to the name you choose
            (name-01, name-02, …). Pick PDF if you want a single document.`;
        } else if (isPdf) {
          const dpi = Number(dpiSel.value);
          // Loading the PDF bundle here doubles as a warm-up: the visitor has
          // told us they want a PDF, and Save is the very next click.
          const d = (await window.Lazy.pdf()).describe(E.docW, E.docH, dpi);
          est.innerHTML = pageSel.value === 'auto'
            ? `Page will be <b>${d.inches}</b> (${d.mm}) at ${dpi} DPI, artwork edge to edge.<br>
               ${usesJpeg ? 'The JPG is embedded unchanged — the PDF does not recompress it.'
                          : 'Lossless PNG inside the PDF; transparency is preserved.'}`
            : `Artwork is <b>${d.inches}</b> at ${dpi} DPI and will be centred on the chosen page.`;
        } else {
          est.textContent = usesJpeg
            ? 'JPG has no transparency; transparent areas are painted with the matte colour.'
            : f === 'png'
              ? 'PNG is lossless and keeps transparency. Larger files than JPG.'
              : 'WebP at Maximum is encoded losslessly.';
        }
      };

      [fmtSel, pageSel, dpiSel, box.querySelector('#ex-pdfimg'), box.querySelector('#ex-scope')]
        .filter(Boolean)
        .forEach((el) => el.addEventListener('change', sync));
      sync();

      box.querySelector('#ex-cancel').addEventListener('click', close);
      box.querySelector('#ex-go').addEventListener('click', async () => {
        const cfg = {
          scope: box.querySelector('#ex-scope')?.value || 'current',
          format: fmtSel.value,
          preset: box.querySelector('#ex-preset').value,
          background: box.querySelector('#ex-bg').value,
          name,
          pageSize: pageSel.value,
          dpi: Number(dpiSel.value),
          margin: Number(box.querySelector('#ex-margin').value),
          imageFormat: box.querySelector('#ex-pdfimg').value,
          title: box.querySelector('#ex-title').value.trim(),
          author: box.querySelector('#ex-author').value.trim(),
        };
        close();
        await doExport(cfg);
      });
    });
  }

  /**
   * Canvas element -> ImageData at 1:1.
   *
   * The desktop build handed PNG bytes to sharp over IPC; there is no process
   * boundary any more, so the pixels go straight to the encoder. What must not
   * change is where they come from: `renderDocument` / `renderAllPages` render
   * at true document resolution whatever the zoom, and export depends on that.
   */
  function canvasPixels(el) {
    return el.getContext('2d').getImageData(0, 0, el.width, el.height);
  }

  async function doExport(cfg) {
    const { format, preset, background, name } = cfg;
    const ext = format === 'jpeg' ? 'jpg' : format;
    const allPages = cfg.scope === 'all' && E.pageCount() > 1;
    // Numbered per-page images are many files, so they need a folder (or a ZIP)
    // rather than a Save dialog. Everything else is a single file.
    const seriesExport = allPages && format !== 'pdf';

    // The picker has to run while the click that opened it still counts as user
    // activation — encoding first would burn it.
    let target = null;
    let dir = null;
    if (seriesExport) {
      dir = F.canPickDir ? await F.pickDirectory() : null;
      if (!dir && F.canPickDir) return; // cancelled, as opposed to unsupported
    } else {
      target = await F.saveTarget({ defaultName: `${name}.${ext}`, ext });
      if (!target) return;
    }

    // Lossless WebP on a 1800×2700 cover is ~7 seconds of blocked main thread,
    // and Maximum JPG ~2 — long enough that "Encoding…" alone reads as a hang.
    // Naming the format sets the expectation.
    const FORMAT_LABEL = {
      jpeg: 'Encoding JPG…',
      png: 'Encoding PNG…',
      webp: 'Encoding lossless WebP — this one is slow…',
      pdf: 'Building the PDF…',
    };

    const done = busy(FORMAT_LABEL[format] || 'Encoding…');
    // A second Export while one is running would fight over the same canvas.
    $('#btn-export').disabled = true;
    // Everything below is synchronous WASM; without a yield the indicator can
    // be stuck in the same task and never reach the screen.
    await window.U.paint();

    try {
      const pdfOpts = {
        imageFormat: cfg.imageFormat,
        preset, background,
        dpi: cfg.dpi,
        pageSize: cfg.pageSize,
        margin: cfg.margin,
        fit: 'contain',
        meta: { title: cfg.title || name, author: cfg.author || undefined },
      };

      /* ---- every page into one PDF ---- */
      if (allPages && format === 'pdf') {
        const PdfOut = await window.Lazy.pdf();
        await window.Lazy.codecs();
        const els = await E.renderAllPages();
        const res = await PdfOut.buildPdf(
          els.map((el) => ({ bytes: canvasPixels(el) })),
          {
            ...pdfOpts,
            onPage: (i, n) => {
              done.label(`Encoding page ${i + 1} of ${n}…`);
              done.progress(i / n);
            },
          }
        );
        const size = await target.write(res.bytes);
        toast(`Saved ${target.name} — ${res.pages.length} pages, ${fmtBytes(size)}`, 'good');
        return;
      }

      /* ---- every page as numbered image files ---- */
      if (seriesExport) {
        const Codecs = await window.Lazy.codecs();
        const els = await E.renderAllPages();
        const pad = String(els.length).length;
        const outputs = [];
        let total = 0;

        for (let i = 0; i < els.length; i++) {
          done.label(`Encoding page ${i + 1} of ${els.length}…`);
          done.progress(i / els.length);
          // Each encode blocks the main thread, so without a yield the label
          // for page N would only ever paint after page N had finished.
          await window.U.paint();
          const res = await Codecs.encode(canvasPixels(els[i]), { format, preset, background });
          outputs.push([`${name}-${String(i + 1).padStart(pad, '0')}.${ext}`, res.bytes]);
          total += res.bytes.length;
        }

        if (dir) {
          for (const [fname, bytes] of outputs) await F.writeInto(dir, fname, bytes, { overwrite: false });
          toast(`Saved ${outputs.length} files — ${fmtBytes(total)}`, 'good');
        } else {
          // No folder access: one ZIP with the same numbered files inside.
          const zip = Codecs.zipSync(Object.fromEntries(outputs), { level: 0 });
          F.downloadBytes(zip, `${name}.zip`, 'application/zip');
          toast(`Downloaded ${name}.zip — ${outputs.length} files, ${fmtBytes(total)}`, 'good');
        }
        return;
      }

      /* ---- the current page only ---- */
      const pixels = canvasPixels(E.renderDocument());

      let out;
      let extra = '';
      if (format === 'pdf') {
        const PdfOut = await window.Lazy.pdf();
        await window.Lazy.codecs();
        const res = await PdfOut.buildPdf([{ bytes: pixels }], pdfOpts);
        out = res.bytes;
        const p = res.pages[0];
        extra = ` · ${p.widthIn.toFixed(2)} × ${p.heightIn.toFixed(2)} in @ ${p.effectiveDpi} DPI`;
      } else {
        // Never `canvas.toBlob('image/jpeg')` — it silently subsamples chroma
        // to 4:2:0 and undoes the whole point of the Maximum preset.
        const Codecs = await window.Lazy.codecs();
        const res = await Codecs.encode(pixels, { format, preset, background });
        out = res.bytes;
      }

      const size = await target.write(out);
      toast(`Saved ${target.name} — ${fmtBytes(size)}${extra}`, 'good');
    } catch (err) {
      if (!F.isAbort(err)) toast(`Export failed: ${err.message}`, 'bad');
    } finally {
      done();
      $('#btn-export').disabled = false;
    }
  }

  /* -------------------------- background models ------------------------- */

  /**
   * The model manager, rebuilt against Cache Storage. The UI shape is
   * unchanged — `bgStatus` is now a cache lookup and `bgDownload` a fetch whose
   * stream reader feeds the same progress bar.
   */
  async function refreshModels() {
    const sel = $('#bg-model');
    let BgRemove;
    let models;
    try {
      BgRemove = await window.Lazy.bg();
      models = await BgRemove.status();
    } catch {
      // Nothing else depends on Cut Out; leave the rest of the app alone.
      $('#bg-run').disabled = true;
      return;
    }
    const prev = sel.value;
    sel.innerHTML = '';
    for (const m of models) {
      const o = document.createElement('option');
      o.value = m.id;
      o.textContent = `${m.label}${m.installed ? '' : ' — not downloaded'}`;
      o.dataset.installed = m.installed ? '1' : '';
      o.title = m.note;
      sel.appendChild(o);
    }
    sel.value = prev && models.some((m) => m.id === prev) ? prev : models[0].id;
    syncModelState(models);

    sel.onchange = () => syncModelState(models);
    $('#bg-download').onclick = async () => {
      const id = sel.value;
      const prog = $('#bg-progress');
      const bar = prog.querySelector('.bar');
      const lbl = prog.querySelector('span');
      prog.classList.remove('hidden');
      $('#bg-download').disabled = true;
      try {
        await BgRemove.download(id, (p) => {
          bar.style.width = `${Math.round(p.pct * 100)}%`;
          lbl.textContent = `${fmtBytes(p.received)} / ${fmtBytes(p.total)}`;
        });
        toast('Model ready.', 'good');
        await refreshModels();
      } catch (err) {
        toast(`Download failed: ${err.message}`, 'bad');
      } finally {
        prog.classList.add('hidden');
        $('#bg-download').disabled = false;
      }
    };
  }

  function syncModelState(models) {
    const id = $('#bg-model').value;
    const m = models.find((x) => x.id === id);
    const installed = !!m?.installed;
    $('#bg-install').classList.toggle('hidden', installed);
    $('#bg-run').disabled = !installed;
    if (!installed && m) {
      $('#bg-install').querySelector('.hint').textContent =
        `${m.label} isn't downloaded yet (${fmtBytes(m.size)}). It is kept in this browser and reused.`;
    }
  }

  /* ------------------------------ shortcuts ----------------------------- */

  const TOOL_KEYS = {
    v: 'select', b: 'paint', e: 'erase', g: 'magic-erase',
    w: 'wand', c: 'crop', t: 'text', s: 'shape',
  };

  function wireKeys() {
    window.addEventListener('keydown', async (ev) => {
      const editing = document.activeElement &&
        /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
      const typingOnCanvas = E.canvas && E.canvas.getActiveObject()?.isEditing;
      const mod = ev.metaKey || ev.ctrlKey;

      if (mod && ev.key.toLowerCase() === 'o') { ev.preventDefault(); openDialog(); return; }
      if (mod && ev.key.toLowerCase() === 's') { ev.preventDefault(); exportDialog(); return; }
      if (mod && ev.key.toLowerCase() === 'z') {
        if (typingOnCanvas) return;
        ev.preventDefault();
        await undo(ev.shiftKey);
        return;
      }
      if (mod && ev.key === 'Enter') { ev.preventDefault(); E.addPage(); return; }
      // ⌘; — the same key Photoshop and Figma use for guide visibility.
      if (mod && ev.key === ';') { ev.preventDefault(); window.Guides.toggle(); return; }
      if (mod && ev.key === '0') { ev.preventDefault(); E.zoomToFit(); return; }
      if (mod && (ev.key === '=' || ev.key === '+')) { ev.preventDefault(); E.applyZoom(E.zoom * 1.25); return; }
      if (mod && ev.key === '-') { ev.preventDefault(); E.applyZoom(E.zoom / 1.25); return; }

      if (editing || typingOnCanvas || mod) return;

      if (ev.key === 'Backspace' || ev.key === 'Delete') {
        const o = E.canvas.getActiveObject();
        if (o) { ev.preventDefault(); E.canvas.remove(o); E.canvas.requestRenderAll(); }
        return;
      }
      if (ev.key === 'Escape') {
        E.canvas.discardActiveObject();
        E.canvas.requestRenderAll();
        return;
      }
      if (ev.key === 'PageDown') { ev.preventDefault(); E.goToPage(E.activeIndex + 1); return; }
      if (ev.key === 'PageUp') { ev.preventDefault(); E.goToPage(E.activeIndex - 1); return; }
      const tool = TOOL_KEYS[ev.key.toLowerCase()];
      if (tool) { ev.preventDefault(); E.setTool(tool); }
    });
  }

  /* -------------------------------- boot -------------------------------- */

  function newBlankDialog() {
    modal(`
      <h2>New Cover</h2>
      <p class="sub">Common print sizes at 300 DPI.</p>
      <div class="row"><label>Preset</label>
        <select id="nb-preset">
          <option value="1800x2700">6 × 9 in — 1800 × 2700</option>
          <option value="1500x2400">5 × 8 in — 1500 × 2400</option>
          <option value="1650x2550">5.5 × 8.5 in — 1650 × 2550</option>
          <option value="2550x3300">8.5 × 11 in — 2550 × 3300</option>
          <option value="3000x3000">Audiobook — 3000 × 3000</option>
          <option value="1600x2560">Kindle eBook — 1600 × 2560</option>
          <option value="custom">Custom…</option>
        </select>
      </div>
      <div class="row"><label>Width</label><input type="number" id="nb-w" value="1800"></div>
      <div class="row"><label>Height</label><input type="number" id="nb-h" value="2700"></div>
      <div class="row"><label>Colour</label><input type="color" id="nb-bg" value="#141821"></div>
      <div class="actions">
        <button class="btn ghost" id="nb-cancel">Cancel</button>
        <button class="btn primary" id="nb-go">Create</button>
      </div>
    `, (box, close) => {
      const sel = box.querySelector('#nb-preset');
      sel.addEventListener('change', () => {
        if (sel.value === 'custom') return;
        const [w, h] = sel.value.split('x');
        box.querySelector('#nb-w').value = w;
        box.querySelector('#nb-h').value = h;
      });
      box.querySelector('#nb-cancel').addEventListener('click', close);
      box.querySelector('#nb-go').addEventListener('click', () => {
        const w = Number(box.querySelector('#nb-w').value);
        const h = Number(box.querySelector('#nb-h').value);
        const bg = box.querySelector('#nb-bg').value;
        close();
        E.newDocument(w, h, bg);
        E._sourceName = 'cover';
        showView('editor');
      });
    });
  }

  async function undo(redo = false) {
    const ok = redo ? await E.history.redo() : await E.history.undo();
    if (!ok) toast(redo ? 'Nothing to redo.' : 'Nothing to undo.');
    else E.afterHistoryRestore();
    syncUndoButtons();
  }

  function syncUndoButtons() {
    const s = E.history.state();
    $('#btn-undo').disabled = !s.canUndo;
    $('#btn-redo').disabled = !s.canRedo;
  }

  /**
   * Follow the host page's theme.
   *
   * FreeConvaStudioFrame.tsx writes `data-theme` onto this document's <html>.
   * Almost everything picks that up through CSS custom properties on its own —
   * the exception is the rulers, which are canvases that bake their colours in
   * at paint time and so have to be redrawn.
   */
  function watchTheme() {
    new MutationObserver(() => window.Guides.refreshRulers())
      .observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['data-theme'],
      });
  }

  /**
   * The shortcuts themselves already accept metaKey || ctrlKey, so only the
   * visible hints need help. Written with ⌘ in the markup and rewritten here.
   */
  function localiseShortcuts() {
    const apple = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
    if (apple) return;
    const swap = (s) => s.replace(/⇧⌘/g, 'Ctrl+Shift+').replace(/⌘/g, 'Ctrl+').replace(/⏎/g, 'Enter');
    $$('[title*="⌘"]').forEach((el) => { el.title = swap(el.title); });
    $$('kbd').forEach((el) => { el.textContent = swap(el.textContent); });
  }

  /**
   * Bring back whatever was on the canvas last time.
   *
   * Announced rather than silent, and reversible: waking up to someone else's
   * half-finished cover with no way back to a blank page is worse than losing
   * it. "Start fresh" throws the saved copy away for good.
   */
  async function restoreSession() {
    let restored = false;
    try {
      restored = await E.restoreSession();
    } catch (err) {
      toast(`Could not restore your last session: ${err.message}`, 'bad');
      return;
    }
    if (!restored) return;

    const pages = E.pageCount();
    const done = busy(`Restored your last session — ${E.docW} × ${E.docH}${pages > 1 ? `, ${pages} pages` : ''}.`);
    const discard = document.createElement('button');
    discard.className = 'btn tiny';
    discard.style.marginLeft = '10px';
    discard.textContent = 'Start fresh';
    discard.addEventListener('click', async () => {
      done();
      await E.discardSession();
      E.reset();
    });
    // Not actually busy — drop the spinner the class would otherwise show.
    done.node().className = 'toast good';
    done.node().style.pointerEvents = 'auto';
    done.node().appendChild(discard);
    setTimeout(done, 12000);
  }

  /** The Cut Out panel pulls the ONNX runtime in; nothing else should. */
  let modelsReady = null;
  function ensureModels() {
    if (!modelsReady) modelsReady = refreshModels();
    return modelsReady;
  }

  /**
   * iOS Safari caps canvas area hard and drops backgrounded canvases, so a
   * 1800×2700 cover on a phone fails in ways that look like bugs. Say so.
   */
  function warnSmallViewport() {
    if (window.innerWidth >= 900) return;
    const note = document.createElement('div');
    note.className = 'small-screen-note';
    note.innerHTML = `<b>Best on a desktop.</b> Free Conva Studio works on a full-size
      screen — a phone or small tablet may run out of memory on print-resolution
      artwork.<button class="btn tiny" type="button">Got it</button>`;
    note.querySelector('button').addEventListener('click', () => note.remove());
    document.body.appendChild(note);
  }

  /**
   * Pull every bundled face down before Fabric measures anything.
   *
   * Fabric caches text metrics on first measure, so a webfont arriving late
   * shifts every text layer and the export stops matching the screen.
   * `document.fonts.ready` alone does not prevent that: a declared but unused
   * @font-face is never fetched, so `ready` resolves with nothing loaded and
   * the first title drawn in Anton gets measured in the fallback. Asking for
   * each family by name is what actually starts the fetches.
   */
  async function loadFonts() {
    const families = window.TextStyles.BUNDLED;
    await Promise.all(families.flatMap((f) => [
      document.fonts.load(`400 72px "${f}"`),
      document.fonts.load(`700 72px "${f}"`),
    ].map((p) => p.catch(() => {}))));
    await document.fonts.ready;

    const missing = families.filter((f) => !document.fonts.check(`72px "${f}"`));
    if (missing.length) {
      // Not fatal — the presets fall through to the next stack entry — but the
      // covers will not look like their swatches, so say so.
      toast(`${missing.length} typeface${missing.length > 1 ? 's' : ''} failed to load.`, 'bad');
    }
  }

  window.addEventListener('DOMContentLoaded', async () => {
    try {
      await loadFonts();
    } catch {
      /* not fatal; presets fall back to the next stack entry */
    }

    E.init();
    window.Guides.init();
    window.Convert.init();
    watchTheme();
    localiseShortcuts();
    warnSmallViewport();

    // Keep the toolbar in step with the history stack — and use the same
    // signal to autosave, since it already fires on every document change.
    const origOnChange = E.history.onChange;
    E.history.onChange = (s) => { origOnChange(s); syncUndoButtons(); E.scheduleSave(); };

    // A debounced save can still be in flight when the tab goes away, and
    // `pagehide` is the only event that reliably fires on iOS Safari.
    for (const ev of ['pagehide', 'visibilitychange']) {
      window.addEventListener(ev, () => {
        if (ev === 'visibilitychange' && document.visibilityState !== 'hidden') return;
        E.saveSession();
      });
    }

    restoreSession();

    $$('.tab').forEach((t) => t.addEventListener('click', () => showView(t.dataset.view)));
    $$('.tool').forEach((b) => b.addEventListener('click', () => {
      E.setTool(b.dataset.tool);
      if (b.dataset.tool === 'bg') ensureModels();
    }));

    on('btn-open', 'click', () => openDialog());
    on('btn-open-2', 'click', () => openDialog());
    on('btn-add-layer', 'click', () => {
      if (!E.hasDocument()) return openDialog();
      return openDialog({ asLayer: true });
    });
    on('btn-page-add', 'click', () => {
      if (!E.hasDocument()) { toast('Open an image or start a blank cover first.'); return; }
      E.addPage();
    });
    on('btn-undo', 'click', () => undo(false));
    on('btn-redo', 'click', () => undo(true));
    on('btn-blank', 'click', () => newBlankDialog());
    on('btn-export', 'click', () => exportDialog());

    wireDrops();
    wireKeys();
    E.setTool('select');
  });
})();
