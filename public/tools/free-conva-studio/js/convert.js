/**
 * Batch converter view.
 *
 * The desktop build sent filesystem paths to the main process, which read them
 * from disk, grouped outputs by source folder and wrote results alongside each
 * source. A browser has none of that, so a file is now a `File` object and the
 * conversion loop runs right here — decode, resize, encode, write — with the
 * same per-file progress payload the old IPC channel emitted.
 *
 * Output lands in a folder the visitor picks (File System Access, Chromium) or
 * in a single ZIP (everywhere else).
 */
(function () {
  'use strict';

  const { $, $$, on, toast, fmtBytes, slider, busy } = window.U;
  const F = window.Files;

  const Convert = {
    files: [],      // { id, file, name, size, width, height, format, hasAlpha, state }
    outDir: null,
    running: false,
    _seq: 0,
  };

  const PRESET_NOTES = {
    max: 'Quality 100 with 4:4:4 chroma, encoded without MozJPEG\'s extensions — the closest thing to a plain libjpeg file. Visually identical to the PNG. Files will be large; that is the trade for keeping every detail.',
    maxSmaller: 'Same quality 100 / 4:4:4 settings, with MozJPEG\'s trellis quantisation on. Typically 15–30% smaller than the plain maximum with no visible difference.',
    high: 'Quality 95, full colour detail. Essentially indistinguishable from the source at a fraction of the size.',
    balanced: 'Quality 85 with 4:2:0 chroma. Standard web quality — noticeably smaller, slight softening in saturated colour edges.',
    custom: 'Pick your own settings. 4:4:4 keeps colour detail; 4:2:0 halves colour resolution for a smaller file.',
  };

  /** Past this, holding every result in memory before zipping gets risky. */
  const ZIP_WARN_FILES = 50;
  const ZIP_WARN_BYTES = 500 * 1024 * 1024;

  Convert.init = function () {
    on('conv-add', 'click', () => this.pickFiles());
    on('conv-clear', 'click', () => { this.files = []; this.render(); });
    on('conv-run', 'click', () => this.run());
    on('conv-outdir', 'click', async () => {
      const dir = await F.pickDirectory();
      if (dir) {
        this.outDir = dir;
        $('#conv-outdir-label').textContent = `${dir.name}/`;
      }
    });

    on('conv-format', 'change', () => this.syncFormat());
    on('conv-preset', 'change', () => this.syncPreset());
    ['conv-pdf-combine', 'conv-pdf-page', 'conv-pdf-img']
      .forEach((id) => on(id, 'change', () => this.syncFormat()));
    slider('conv-quality', () => {});
    this.syncPreset();
    this.syncFormat();
    this.syncDestination();

    const dz = $('#conv-drop');
    ['dragenter', 'dragover'].forEach((ev) => dz.addEventListener(ev, (e) => {
      e.preventDefault();
      dz.classList.add('dragover');
    }));
    ['dragleave', 'drop'].forEach((ev) => dz.addEventListener(ev, (e) => {
      e.preventDefault();
      dz.classList.remove('dragover');
    }));
    dz.addEventListener('drop', (e) => {
      const files = Array.from(e.dataTransfer.files).filter((f) => f.type.startsWith('image/'));
      if (files.length) this.addFiles(files);
      else toast('Those do not look like images.', 'bad');
    });
  };

  /**
   * Without the File System Access API there is no folder to write into, so the
   * controls that imply one are replaced by the ZIP story.
   */
  Convert.syncDestination = function () {
    const row = $('#conv-outdir').closest('.row');
    if (F.canPickDir) return;
    row.style.display = 'none';
    $('#conv-overwrite').closest('.row').style.display = 'none';
    $('#conv-outdir-label').textContent =
      'This browser cannot write to a folder — results download as a single ZIP.';
  };

  Convert.syncPreset = function () {
    const v = $('#conv-preset').value;
    $('#conv-custom').classList.toggle('hidden', v !== 'custom');
    $('#conv-preset-note').textContent = PRESET_NOTES[v] || '';
  };

  Convert.syncFormat = function () {
    const f = $('#conv-format').value;
    const isPdf = f === 'pdf';
    const pdfImg = $('#conv-pdf-img').value;

    // The matte only matters when the destination cannot store alpha.
    const usesJpeg = f === 'jpeg' || (isPdf && pdfImg === 'jpeg');
    $('#conv-bg').closest('.row').style.opacity = usesJpeg ? '1' : '.4';
    $('#conv-bg').disabled = !usesJpeg;

    $('#conv-pdf').classList.toggle('hidden', !isPdf);
    // Quality presets are meaningless when the PDF carries lossless PNG.
    $('#conv-preset').closest('.row').style.display =
      f === 'png' || (isPdf && pdfImg === 'png') ? 'none' : '';
    $('#conv-preset-note').style.display =
      f === 'png' || (isPdf && pdfImg === 'png') ? 'none' : '';

    const combine = $('#conv-pdf-combine').checked;
    $('#conv-pdf-name-row').classList.toggle('hidden', !combine);
    $('#conv-pdf-margin-row').classList.toggle('hidden', $('#conv-pdf-page').value === 'auto');
    // A combined PDF is one output file, so per-file suffixes do not apply.
    $('#conv-suffix').closest('.row').style.display = isPdf && combine ? 'none' : '';

    $('#conv-run').textContent = isPdf && combine ? 'Build PDF' : 'Convert';
    this.render();
  };

  Convert.pickFiles = async function () {
    const files = await F.pickImages({ multi: true });
    if (files.length) this.addFiles(files);
  };

  Convert.addFiles = async function (files) {
    // Name + size is a good enough identity to keep a double-drop from
    // duplicating the queue; two genuinely different files matching on both is
    // not worth guarding against.
    const known = new Set(this.files.map((f) => `${f.name}:${f.size}`));
    const fresh = files.filter((f) => !known.has(`${f.name}:${f.size}`));
    if (!fresh.length) return;

    const Codecs = await window.Lazy.codecs().catch((err) => {
      toast(err.message, 'bad');
      return null;
    });
    if (!Codecs) return;

    // Probing decodes anything carrying an alpha channel to find out whether
    // it is actually used, which is ~0.4s for a large PNG. Silence through a
    // folder's worth of those looks like nothing happened.
    const reading = fresh.length > 2 ? busy(`Reading ${fresh.length} files…`) : null;

    for (let i = 0; i < fresh.length; i++) {
      const file = fresh[i];
      const row = { id: ++this._seq, file, name: file.name, size: file.size, state: '' };
      this.files.push(row);
      if (reading) {
        reading.label(`Reading ${i + 1} of ${fresh.length} — ${file.name}`);
        reading.progress(i / fresh.length);
        await window.U.paint();
      }
      try {
        Object.assign(row, await Codecs.probe(file), { name: file.name, size: file.size });
      } catch (err) {
        row.state = 'err';
        row.error = err.message;
      }
      this.render();
    }
    reading?.();
  };

  Convert.render = function () {
    const list = $('#conv-list');
    list.innerHTML = '';
    for (const f of this.files) {
      const li = document.createElement('li');
      const dims = f.width ? `${f.width}×${f.height}` : '';
      const st = f.state === 'ok' ? '✓' : f.state === 'err' ? '✕' : f.state === 'run' ? '…' : '';
      li.innerHTML = `
        <span class="st ${f.state}">${st}</span>
        <span class="nm"></span>
        ${f.hasTransparency ? '<span class="alpha">transparency</span>' : ''}
        <span class="meta"></span>
        <span class="rm">✕</span>`;
      li.querySelector('.nm').textContent = f.name;
      li.querySelector('.meta').textContent = f.outSize
        ? `${fmtBytes(f.size)} → ${fmtBytes(f.outSize)}`
        : `${dims}  ${fmtBytes(f.size)}`;
      li.querySelector('.rm').addEventListener('click', () => {
        this.files = this.files.filter((x) => x !== f);
        this.render();
      });
      if (f.error) li.title = f.error;
      list.appendChild(li);
    }
    const n = this.files.length;
    $('#conv-count').textContent = n ? `${n} file${n > 1 ? 's' : ''}` : 'No files';
    $('#conv-run').disabled = !n || this.running;

    // Draw attention to the matte colour only when it will actually be used.
    const alphaCount = this.files.filter((f) => f.hasTransparency).length;
    const matters = alphaCount > 0 && $('#conv-format').value === 'jpeg';
    $('#conv-bg').style.outline = matters ? '2px solid var(--warn)' : '';
    $('#conv-bg').closest('.row').nextElementSibling.textContent = matters
      ? `${alphaCount} of these file${alphaCount > 1 ? 's have' : ' has'} transparency. JPG cannot store it — those pixels will be painted with this colour.`
      : 'JPG has no transparency. Any transparent pixels land on this colour.';
  };

  Convert.options = function () {
    const base = {
      format: $('#conv-format').value,
      preset: $('#conv-preset').value,
      quality: Number($('#conv-quality').value),
      chromaSubsampling: $('#conv-chroma').value,
      mozjpeg: $('#conv-mozjpeg').checked,
      background: $('#conv-bg').value,
      maxWidth: Number($('#conv-maxw').value) || 0,
      maxHeight: Number($('#conv-maxh').value) || 0,
      suffix: $('#conv-suffix').value.trim(),
      overwrite: $('#conv-overwrite').checked,
    };
    if (base.format !== 'pdf') return base;

    return {
      ...base,
      imageFormat: $('#conv-pdf-img').value,
      pageSize: $('#conv-pdf-page').value,
      dpi: Number($('#conv-pdf-dpi').value),
      margin: Number($('#conv-pdf-margin').value),
      fit: 'contain',
      combinedName: $('#conv-pdf-name').value.trim(),
    };
  };

  Convert.isCombinedPdf = function () {
    return $('#conv-format').value === 'pdf' && $('#conv-pdf-combine').checked;
  };

  /** Failure messages can carry a filename the visitor chose. */
  function esc(s) {
    const el = document.createElement('span');
    el.textContent = String(s ?? '');
    return el.innerHTML;
  }

  function outputName(srcName, format, suffix) {
    const ext = format === 'jpeg' ? 'jpg' : format;
    const base = srcName.replace(/\.[^./\\]+$/, '');
    return `${base}${suffix}.${ext}`;
  }

  /**
   * Warn before a ZIP run that will sit entirely in memory.
   * @returns {boolean} whether to go ahead
   */
  Convert.confirmZipSize = function () {
    if (this.outDir) return true;
    const bytes = this.files.reduce((a, f) => a + f.size, 0);
    if (this.files.length <= ZIP_WARN_FILES && bytes <= ZIP_WARN_BYTES) return true;
    return window.confirm(
      `${this.files.length} files (${fmtBytes(bytes)}) have to be held in memory before the ZIP `
      + 'can be built, and the tab may run out. Convert in smaller batches, or continue anyway?'
    );
  };

  Convert.run = async function () {
    if (!this.files.length || this.running) return;
    if (!this.confirmZipSize()) return;

    this.running = true;
    $('#conv-run').disabled = true;
    $('#conv-summary').classList.add('hidden');
    const prog = $('#conv-progress');
    prog.classList.remove('hidden');
    prog.querySelector('.bar').style.width = '0%';
    prog.querySelector('span').textContent = 'Starting…';

    for (const f of this.files) { f.state = ''; f.outSize = null; }
    this.render();

    const opts = this.options();
    try {
      const results = this.isCombinedPdf()
        ? await this.runCombinedPdf(opts)
        : await this.runPerFile(opts);
      this.summarise(results);
    } catch (err) {
      if (!F.isAbort(err)) toast(`Conversion failed: ${err.message}`, 'bad');
    } finally {
      this.running = false;
      prog.classList.add('hidden');
      $('#conv-run').disabled = false;
      this.render();
    }
  };

  /**
   * One file in, one file out. Never lets a single bad file abort the run —
   * same contract as converter.js's `batch`.
   */
  Convert.runPerFile = async function (opts) {
    const Codecs = await window.Lazy.codecs();
    const PdfOut = opts.format === 'pdf' ? await window.Lazy.pdf() : null;
    const zipEntries = this.outDir ? null : {};
    const results = [];

    for (let i = 0; i < this.files.length; i++) {
      const row = this.files[i];
      this.onProgress({ index: i, total: this.files.length, file: row.id, state: 'start', name: row.name });
      // The encode below blocks the main thread, so the row we just marked as
      // running would not repaint until after it finished without this.
      await window.U.paint();
      try {
        let bytes;
        let pageSize;

        if (PdfOut) {
          const res = await PdfOut.buildPdf([{ bytes: row.file }], opts);
          bytes = res.bytes;
          pageSize = res.pages[0];
        } else {
          ({ bytes } = await Codecs.encode(row.file, opts));
        }

        const name = outputName(row.name, opts.format, opts.suffix || '');
        let dest = name;
        if (this.outDir) dest = await F.writeInto(this.outDir, name, bytes, { overwrite: opts.overwrite });
        else zipEntries[uniqueKey(zipEntries, name)] = bytes;

        const done = {
          state: 'done',
          index: i,
          total: this.files.length,
          file: row.id,
          name: row.name,
          dest,
          srcSize: row.size,
          outSize: bytes.length,
          srcFormat: row.format,
          hadAlpha: row.hasTransparency,
          pageSize,
        };
        results.push(done);
        this.onProgress(done);
      } catch (err) {
        const bad = {
          state: 'error',
          index: i,
          total: this.files.length,
          file: row.id,
          name: row.name,
          error: err.message,
        };
        results.push(bad);
        this.onProgress(bad);
      }
    }

    if (zipEntries && Object.keys(zipEntries).length) {
      const stop = busy('Building ZIP…');
      try {
        // level 0: the payloads are already compressed images, so deflating
        // them again costs time and saves nothing.
        F.downloadBytes(Codecs.zipSync(zipEntries, { level: 0 }), 'converted.zip', 'application/zip');
      } finally {
        stop();
      }
    }

    return results;
  };

  /** "Combine all into one PDF" — every file, in list order, one document. */
  Convert.runCombinedPdf = async function (opts) {
    await window.Lazy.codecs();
    const PdfOut = await window.Lazy.pdf();

    const name = `${opts.combinedName || 'combined'}.pdf`;
    const target = this.outDir ? null : await F.saveTarget({ defaultName: name, ext: 'pdf' });
    if (!this.outDir && !target) return [];

    const res = await PdfOut.buildPdf(
      this.files.map((f) => ({ bytes: f.file })),
      {
        ...opts,
        onPage: (i, n) => {
          this.onProgress({
            index: i, total: n, file: this.files[i].id, name: this.files[i].name, state: 'start',
          });
          if (i > 0) {
            this.onProgress({
              index: i - 1, total: n, file: this.files[i - 1].id, name: this.files[i - 1].name,
              state: 'done', srcSize: this.files[i - 1].size, outSize: 0,
            });
          }
        },
      }
    );

    const dest = this.outDir
      ? await F.writeInto(this.outDir, name, res.bytes, { overwrite: opts.overwrite })
      : (await target.write(res.bytes), target.name);

    const srcBytes = this.files.reduce((a, f) => a + f.size, 0);
    for (const f of this.files) { f.state = 'ok'; }
    this.render();

    return [{
      state: 'done',
      index: 0,
      total: 1,
      file: this.files[0].id,
      dest,
      combined: true,
      pages: res.pages.length,
      srcSize: srcBytes,
      outSize: res.bytes.length,
      pageSize: res.pages[0],
      hadAlpha: this.files.some((f) => f.hasTransparency),
    }];
  };

  /** ZIP entries are keyed by name, so a collision would silently drop a file. */
  function uniqueKey(entries, name) {
    if (!(name in entries)) return name;
    const dot = name.lastIndexOf('.');
    const base = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot) : '';
    let i = 1;
    let candidate = `${base} (${i})${ext}`;
    while (candidate in entries) candidate = `${base} (${++i})${ext}`;
    return candidate;
  }

  Convert.onProgress = function (p) {
    const f = this.files.find((x) => x.id === p.file);
    if (f) {
      if (p.state === 'start') f.state = 'run';
      else if (p.state === 'done') { f.state = 'ok'; f.outSize = p.outSize; }
      else if (p.state === 'error') { f.state = 'err'; f.error = p.error; }
    }
    const prog = $('#conv-progress');
    const pct = Math.round(((p.index + (p.state === 'start' ? 0 : 1)) / p.total) * 100);
    prog.querySelector('.bar').style.width = `${pct}%`;
    prog.querySelector('span').textContent = `${p.index + 1} / ${p.total} — ${p.name || ''}`;
    this.render();
  };

  Convert.summarise = function (results) {
    const ok = results.filter((r) => r.state === 'done');
    const bad = results.filter((r) => r.state === 'error');
    if (!ok.length && !bad.length) return;

    const inBytes = ok.reduce((a, r) => a + r.srcSize, 0);
    const outBytes = ok.reduce((a, r) => a + (r.outSize || 0), 0);
    const delta = inBytes ? ((outBytes - inBytes) / inBytes) * 100 : 0;
    const alpha = ok.filter((r) => r.hadAlpha).length;
    const combined = ok.length && ok[0].combined;

    const headline = combined
      ? `<div><b>${ok[0].pages}</b>-page PDF built from ${this.files.length} image${this.files.length > 1 ? 's' : ''}</div>
         <div class="dest" style="color:var(--text-dim)"></div>`
      : `<div><b>${ok.length}</b> converted${bad.length ? `, <b style="color:var(--bad)">${bad.length}</b> failed` : ''}</div>`;

    // A page-size readout is the thing worth checking on a print PDF.
    const page = ok.find((r) => r.pageSize)?.pageSize;
    const pageLine = page
      ? `<div style="color:var(--text-dim)">Page ${page.widthIn.toFixed(2)} × ${page.heightIn.toFixed(2)} in at ${page.effectiveDpi} DPI</div>`
      : '';

    const where = this.outDir
      ? `<div style="color:var(--text-dim)">Written to ${this.outDir.name}/</div>`
      : '<div style="color:var(--text-dim)">Downloaded to your browser\'s downloads folder</div>';

    const box = $('#conv-summary');
    box.classList.remove('hidden');
    box.innerHTML = `
      ${headline}
      <div>${fmtBytes(inBytes)} → ${fmtBytes(outBytes)}
        <span style="color:${delta > 0 ? 'var(--warn)' : 'var(--good)'}">
        (${delta > 0 ? '+' : ''}${delta.toFixed(0)}%)</span></div>
      ${pageLine}
      ${where}
      ${alpha ? `<div style="color:var(--text-dim)">${alpha} file${alpha > 1 ? 's had' : ' had'} transparency, flattened onto ${$('#conv-bg').value}</div>` : ''}
      ${bad.length ? `<div style="color:var(--bad);font-size:11px">${bad.map((b) => esc(b.error)).join('<br>')}</div>` : ''}`;

    // Filenames come from the visitor, so they go in as text, never as markup.
    const destEl = box.querySelector('.dest');
    if (destEl) destEl.textContent = ok[0].dest;

    if (ok.length) {
      toast(combined
        ? `Built a ${ok[0].pages}-page PDF.`
        : `Converted ${ok.length} file${ok.length > 1 ? 's' : ''}.`, 'good');
    }
  };

  window.Convert = Convert;
})();
