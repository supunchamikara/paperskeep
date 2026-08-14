/**
 * The canvas editor: document state, tools, layers, and export.
 *
 * Objects live in document coordinates; zoom is applied through Fabric's
 * viewport so nothing has to be re-laid-out when the view changes.
 */
(function () {
  'use strict';

  const { $, $$, toast, slider, on, clamp, canvasToObjectURL, loadImage } = window.U;
  const PixelOps = window.PixelOps;

  const CROP_NAME = '__crop';
  const MASK_FLAG = '__maskStroke';

  const Editor = {
    canvas: null,
    history: null,
    docW: 0,
    docH: 0,
    zoom: 1,
    tool: 'select',
    fitOnResize: true,
    pages: [],          // [{ id, width, height, background, doc, previewUrl }]
    // Ruler guides, in page-local document px, drawn on every page.
    guides: { x: [], y: [] },
    activeIndex: 0,
    _urls: new Set(),   // blob URLs we own; released only on new document
    _erasing: null,
    _sourceName: 'untitled',
    _pageSeq: 0,
  };

  /* ====================================================================== */
  /* Setup                                                                  */
  /* ====================================================================== */

  Editor.init = function init() {
    const canvas = new fabric.Canvas('c', {
      preserveObjectStacking: true,
      backgroundColor: null,
      selection: true,
      enableRetinaScaling: true,
      controlsAboveOverlay: true,
      uniformScaling: false,
    });
    this.canvas = canvas;

    fabric.FabricObject.prototype.set({
      cornerStyle: 'circle',
      cornerColor: '#ffffff',
      cornerStrokeColor: '#5b8cff',
      borderColor: '#5b8cff',
      cornerSize: 10,
      transparentCorners: false,
      borderScaleFactor: 1.5,
      padding: 0,
      objectCaching: true,
    });

    // History owns the whole document, not just the live canvas, so undo can
    // cross page boundaries and survive page add/delete.
    this.history = new window.History({
      serialize: () => this.serializeDoc(),
      restore: (snap) => this.restoreDoc(snap),
      onChange: () => this.refreshLayers(),
    });

    canvas.on('object:added', (e) => this._onDocChanged(e, 'add'));
    canvas.on('object:removed', (e) => this._onDocChanged(e, 'remove'));
    canvas.on('object:modified', (e) => this._onDocChanged(e, 'modify'));
    canvas.on('selection:created', () => this._onSelectionChanged());
    canvas.on('selection:updated', () => this._onSelectionChanged());
    canvas.on('selection:cleared', () => this._onSelectionChanged());
    canvas.on('text:changed', () => this.refreshLayers());

    canvas.on('path:created', (e) => this._onPathCreated(e));
    canvas.on('mouse:down', (e) => this._onMouseDown(e));
    canvas.on('mouse:move', (e) => this._onMouseMove(e));
    canvas.on('mouse:up', () => this._onMouseUp());

    this._wireStage();
    this._wireInspector();

    window.addEventListener('resize', () => {
      if (this.fitOnResize) this.zoomToFit();
    });
  };

  Editor._onDocChanged = function (e, kind) {
    const obj = e?.target;
    if (obj && (obj[MASK_FLAG] || obj.layerName === CROP_NAME)) {
      this.refreshLayers();
      return; // scaffolding, not document content
    }
    this.history.push(kind);
    this.refreshLayers();
    this.updateStatus();
  };

  /* ====================================================================== */
  /* Document                                                               */
  /* ====================================================================== */

  Editor.newDocument = function (w, h, bg = '#ffffff') {
    for (const u of this._urls) URL.revokeObjectURL(u);
    this._urls.clear();
    for (const p of this.pages) if (p.previewUrl) URL.revokeObjectURL(p.previewUrl);

    this.canvas.clear();
    this.guides = { x: [], y: [] };
    this.docW = Math.round(w);
    this.docH = Math.round(h);
    this.canvas.backgroundColor = bg;

    this.pages = [{
      id: ++this._pageSeq,
      width: this.docW,
      height: this.docH,
      background: bg,
      doc: null,
      previewUrl: null,
    }];
    this.activeIndex = 0;

    this.zoomToFit();
    $('#page-stack').classList.add('ready');
    $('#empty-state').classList.add('hidden');
    this.renderPageStack();
    this.history.reset();
    this.refreshLayers();
    this.updateStatus();
  };

  /**
   * Load a File/Blob — from the picker, a drop, or anywhere else.
   *
   * This is the only entry point now. The desktop build also had `openFile`,
   * which read a path through IPC; on the web the `File` object *is* the file,
   * so there is nothing to read.
   */
  Editor.openBlob = async function (file, { asLayer = false } = {}) {
    const name = file.name || 'image';
    const url = URL.createObjectURL(file);
    this._sourceName = name.replace(/\.[^.]+$/, '');
    try {
      await this.placeImage(url, { asLayer, name });
    } catch (err) {
      URL.revokeObjectURL(url);
      // TIFF is the common one: the desktop app could open it, browsers cannot.
      throw /tif/i.test(name)
        ? new Error('Browsers cannot open TIFF files. Save it as PNG first.')
        : err;
    }
    const el = this.canvas.getObjects().at(-1)?.getElement?.();
    toast(`${name} — ${el ? `${el.naturalWidth}×${el.naturalHeight}, ` : ''}${window.U.fmtBytes(file.size)}`);
  };

  Editor.placeImage = async function (url, { asLayer = false, name = 'Image' } = {}) {
    const el = await loadImage(url);
    const img = new fabric.Image(el, {
      crossOrigin: 'anonymous',
      layerName: name,
      objectCaching: false, // large photos cache badly and go blurry when zoomed
    });

    if (!asLayer || !this.docW) {
      // newDocument releases the previous document's blob URLs, so this one is
      // registered only after that sweep — undo needs the src to stay alive.
      this.newDocument(el.naturalWidth, el.naturalHeight, null);
      this._urls.add(url);
      img.set({ left: 0, top: 0, selectable: true });
      this.canvas.add(img);
      this.canvas.requestRenderAll();
      this.history.reset();
    } else {
      this._urls.add(url);
      // Drop it in centred, scaled to fit inside the current document.
      const s = Math.min(1, (this.docW * 0.8) / el.naturalWidth, (this.docH * 0.8) / el.naturalHeight);
      img.set({
        left: this.docW / 2, top: this.docH / 2,
        originX: 'center', originY: 'center',
        scaleX: s, scaleY: s,
      });
      this.canvas.add(img);
      this.canvas.setActiveObject(img);
      this.canvas.requestRenderAll();
    }
    this.refreshLayers();
    this.updateStatus();
  };

  Editor.hasDocument = function () { return this.docW > 0; };

  /** Objects that are document content, excluding tool scaffolding. */
  Editor.contentObjects = function () {
    return this.canvas.getObjects()
      .filter((o) => !o[MASK_FLAG] && o.layerName !== CROP_NAME);
  };

  /* ====================================================================== */
  /* Pages                                                                  */
  /*                                                                        */
  /* One live Fabric canvas holds the page you are editing; the others are  */
  /* stored as JSON and shown as static previews in the vertical stack.     */
  /* Clicking a preview swaps it in. That keeps memory flat as pages grow   */
  /* while still showing the whole document at once.                        */
  /* ====================================================================== */

  const PREVIEW_MAX_W = 1600;

  Editor.activePage = function () { return this.pages[this.activeIndex] || null; };
  Editor.pageCount = function () { return this.pages.length; };

  /** Fold the live canvas back into its page record and refresh its preview. */
  Editor._commitActivePage = async function () {
    const p = this.activePage();
    if (!p) return;
    const active = this.canvas.getActiveObject();
    this.canvas.discardActiveObject();
    this.canvas.renderAll();

    p.width = this.docW;
    p.height = this.docH;
    p.background = this.canvas.backgroundColor;
    p.doc = this.canvas.toObject(window.HISTORY_PROPS);

    const old = p.previewUrl;
    p.previewUrl = await this._previewFromLiveCanvas(p);
    if (old) URL.revokeObjectURL(old);

    if (active) this.canvas.setActiveObject(active);
  };

  Editor._previewFromLiveCanvas = async function (p) {
    // Multiplier is relative to the on-screen size, so divide the zoom out.
    const targetW = Math.min(p.width, PREVIEW_MAX_W);
    const m = targetW / Math.max(1, this.docW * this.zoom);
    const el = this.canvas.toCanvasElement(m);
    return canvasToObjectURL(el, 'image/png');
  };

  /**
   * Render a stored page without touching the live canvas.
   * `multiplier` 1 gives true document resolution (used by export).
   */
  Editor._renderStoredPage = async function (p, multiplier = 1) {
    const sc = new fabric.StaticCanvas(undefined, {
      width: p.width,
      height: p.height,
      enableRetinaScaling: false,
      renderOnAddRemove: false,
    });
    try {
      if (p.doc) await sc.loadFromJSON(p.doc);
      sc.backgroundColor = p.background ?? null;
      sc.renderAll();
      return sc.toCanvasElement(multiplier);
    } finally {
      sc.dispose();
    }
  };

  /** Fill in previews for any inactive page that lacks one. */
  Editor._refreshPreviews = async function () {
    for (let i = 0; i < this.pages.length; i++) {
      if (i === this.activeIndex) continue;
      const p = this.pages[i];
      if (p.previewUrl) continue;
      const el = await this._renderStoredPage(p, Math.min(1, PREVIEW_MAX_W / p.width));
      p.previewUrl = await canvasToObjectURL(el, 'image/png');
      const img = document.querySelector(`.page-slot[data-i="${i}"] .page-preview`);
      if (img) img.src = p.previewUrl;
    }
  };

  /** Pull a stored page into the live canvas. */
  Editor._loadActivePage = async function () {
    const p = this.activePage();
    if (!p) return;
    this.docW = p.width;
    this.docH = p.height;

    // loadFromJSON fires object:added for every layer; those are not edits.
    this.history.suspended = true;
    try {
      await this.canvas.loadFromJSON(p.doc || { version: fabric.version, objects: [] });
      this.canvas.backgroundColor = p.background ?? null;
    } finally {
      this.history.suspended = false;
    }
    this.applyZoom(this.zoom, { manual: false });
    // A freshly loaded page has no crop box or mask strokes (both are excluded
    // from serialisation), so rebuild whatever the active tool expects.
    this.afterHistoryRestore();
    this.canvas.requestRenderAll();
  };

  Editor.goToPage = async function (i) {
    if (i === this.activeIndex || i < 0 || i >= this.pages.length) return;
    await this._commitActivePage();
    this.activeIndex = i;
    await this._loadActivePage();
    this.renderPageStack();
    this._refreshPreviews();
    this.refreshLayers();
    this.updateStatus();
    this._scrollPageIntoView(i);
  };

  /**
   * Add a page below the current one, matching its size.
   * That default is the whole point: a multi-page document almost always wants
   * uniform pages, and re-entering the dimensions every time is friction.
   */
  Editor.addPage = async function (opts = {}) {
    if (!this.hasDocument()) return null;
    const cur = this.activePage();
    await this._commitActivePage();

    const page = {
      id: ++this._pageSeq,
      width: Math.round(opts.width ?? cur.width),
      height: Math.round(opts.height ?? cur.height),
      // A transparent inherited background would show as a checkerboard, which
      // reads as a bug on a fresh page; fall back to white.
      background: opts.background ?? cur.background ?? '#ffffff',
      doc: opts.doc ?? null,
      previewUrl: null,
    };

    const at = opts.at ?? this.activeIndex + 1;
    this.pages.splice(at, 0, page);
    this.activeIndex = at;

    await this._loadActivePage();
    this.renderPageStack();
    this._refreshPreviews();
    this.history.push('add page');
    this.refreshLayers();
    this.updateStatus();
    this._scrollPageIntoView(at);
    toast(`Page ${at + 1} added — ${page.width} × ${page.height}`);
    return page;
  };

  Editor.duplicatePage = async function (i = this.activeIndex) {
    if (!this.pages[i]) return;
    if (i === this.activeIndex) await this._commitActivePage();
    const src = this.pages[i];
    await this.addPage({
      at: i + 1,
      width: src.width,
      height: src.height,
      background: src.background,
      // Deep copy, or the two pages would share object state.
      doc: src.doc ? JSON.parse(JSON.stringify(src.doc)) : null,
    });
  };

  Editor.deletePage = async function (i = this.activeIndex) {
    if (this.pages.length <= 1) {
      toast('A document needs at least one page.');
      return;
    }
    const [removed] = this.pages.splice(i, 1);
    if (removed.previewUrl) URL.revokeObjectURL(removed.previewUrl);

    if (this.activeIndex >= this.pages.length) this.activeIndex = this.pages.length - 1;
    else if (i < this.activeIndex) this.activeIndex--;

    await this._loadActivePage();
    this.renderPageStack();
    this._refreshPreviews();
    this.history.push('delete page');
    this.refreshLayers();
    this.updateStatus();
    toast(`Page ${i + 1} deleted.`);
  };

  Editor.movePage = async function (from, to) {
    if (to < 0 || to >= this.pages.length || from === to) return;
    if (from === this.activeIndex) await this._commitActivePage();
    const [p] = this.pages.splice(from, 1);
    this.pages.splice(to, 0, p);

    if (this.activeIndex === from) this.activeIndex = to;
    else if (from < this.activeIndex && to >= this.activeIndex) this.activeIndex--;
    else if (from > this.activeIndex && to <= this.activeIndex) this.activeIndex++;

    this.renderPageStack();
    this._refreshPreviews();
    this.history.push('reorder pages');
    this._scrollPageIntoView(to);
  };

  /* ------------------------------ page stack ---------------------------- */

  Editor.renderPageStack = function () {
    const host = $('#page-stack');
    if (!host) return;

    // Detach the live canvas before clearing, so it survives the rebuild.
    const wrapper = this.canvas.wrapperEl;
    if (wrapper && wrapper.parentElement) wrapper.remove();
    host.innerHTML = '';

    this.pages.forEach((p, i) => {
      const slot = document.createElement('div');
      slot.className = `page-slot${i === this.activeIndex ? ' active' : ''}`;
      slot.dataset.i = i;
      slot.innerHTML = `
        <div class="page-bar">
          <span class="pg-num">Page ${i + 1}</span>
          <span class="pg-dims">${p.width} × ${p.height}</span>
          <span class="pg-actions">
            <button data-act="up" title="Move page up" ${i === 0 ? 'disabled' : ''}>&#9650;</button>
            <button data-act="down" title="Move page down" ${i === this.pages.length - 1 ? 'disabled' : ''}>&#9660;</button>
            <button data-act="dup" title="Duplicate page">&#10697;</button>
            <button data-act="del" title="Delete page" ${this.pages.length < 2 ? 'disabled' : ''}>&#10005;</button>
          </span>
        </div>
        <div class="page-body"></div>`;

      const body = slot.querySelector('.page-body');
      body.style.width = `${Math.round(p.width * this.zoom)}px`;
      body.style.height = `${Math.round(p.height * this.zoom)}px`;

      if (i === this.activeIndex) {
        if (wrapper) body.appendChild(wrapper);
      } else {
        const img = document.createElement('img');
        img.className = 'page-preview';
        img.draggable = false;
        if (p.previewUrl) img.src = p.previewUrl;
        body.appendChild(img);
        body.addEventListener('mousedown', (e) => {
          e.preventDefault();
          this.goToPage(i);
        });
      }

      slot.querySelectorAll('.pg-actions button').forEach((b) => {
        b.addEventListener('click', (e) => {
          e.stopPropagation();
          const act = b.dataset.act;
          if (act === 'up') this.movePage(i, i - 1);
          else if (act === 'down') this.movePage(i, i + 1);
          else if (act === 'dup') this.duplicatePage(i);
          else if (act === 'del') this.deletePage(i);
        });
      });

      host.appendChild(slot);
    });

    window.Guides?.refresh();

    const add = document.createElement('button');
    add.className = 'add-page';
    add.id = 'btn-add-page';
    add.innerHTML = '<b>+</b> Add Page';
    add.title = 'Add a page below, same size as this one';
    add.addEventListener('click', () => this.addPage());
    host.appendChild(add);
  };

  /** Zoom changes only resize the slots; no need to rebuild the stack. */
  Editor._syncSlotSizes = function () {
    this.pages.forEach((p, i) => {
      const body = document.querySelector(`.page-slot[data-i="${i}"] .page-body`);
      if (!body) return;
      body.style.width = `${Math.round(p.width * this.zoom)}px`;
      body.style.height = `${Math.round(p.height * this.zoom)}px`;
    });
    window.Guides?.refresh();
  };

  Editor._scrollPageIntoView = function (i) {
    const slot = document.querySelector(`.page-slot[data-i="${i}"]`);
    if (slot) slot.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  };

  /* ---------------------------- serialisation --------------------------- */

  Editor.serializeDoc = function () {
    return {
      active: this.activeIndex,
      guides: { x: [...this.guides.x], y: [...this.guides.y] },
      pages: this.pages.map((p, i) => (i === this.activeIndex
        ? {
          id: p.id,
          width: this.docW,
          height: this.docH,
          background: this.canvas.backgroundColor,
          doc: this.canvas.toObject(window.HISTORY_PROPS),
        }
        : {
          id: p.id, width: p.width, height: p.height,
          background: p.background, doc: p.doc,
        })),
    };
  };

  /**
   * Back to the empty state, as if the tool had just loaded.
   *
   * Rebuilt by hand rather than through `renderPageStack`, which assumes at
   * least one page: with none, it detaches the live canvas from the DOM and
   * has no slot to put it back into.
   */
  Editor.reset = function () {
    for (const u of this._urls) URL.revokeObjectURL(u);
    this._urls.clear();
    for (const p of this.pages) if (p.previewUrl) URL.revokeObjectURL(p.previewUrl);

    this.canvas.clear();
    this.canvas.backgroundColor = null;
    this.docW = 0;
    this.docH = 0;
    this.pages = [];
    this.activeIndex = 0;
    this.guides = { x: [], y: [] };
    this._sourceName = 'untitled';
    this._lastImage = null;
    this.fitOnResize = true;

    const wrapper = this.canvas.wrapperEl;
    $('#page-stack').innerHTML = '';
    $('#page-stack').classList.remove('ready');
    if (wrapper) $('#canvas-host').appendChild(wrapper);
    $('#empty-state').classList.remove('hidden');

    this.history.reset();
    this.refreshLayers();
    this.updateStatus();
  };

  /* ---------------------------- session saving --------------------------- */

  /**
   * Write the document to IndexedDB so navigating away does not lose it.
   *
   * Debounced hard: a save fetches every image layer back out of its blob URL,
   * which is far too expensive to run on each stroke of a brush.
   */
  const SAVE_DEBOUNCE = 1500;
  let saveTimer = null;
  let saveChain = Promise.resolve();
  let saveWarned = false;

  Editor.scheduleSave = function () {
    if (!window.Persist) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => this.saveSession(), SAVE_DEBOUNCE);
  };

  Editor.saveSession = function () {
    if (!window.Persist) return saveChain;
    clearTimeout(saveTimer);
    if (!this.hasDocument()) {
      saveChain = saveChain.then(() => window.Persist.clear()).catch(() => {});
      return saveChain;
    }
    // Serialised in order: two overlapping saves would race on the blob store.
    saveChain = saveChain
      .then(() => window.Persist.save(this.serializeDoc(), {
        name: this._sourceName,
        zoom: this.zoom,
        fitOnResize: this.fitOnResize,
      }))
      .catch((err) => {
        // A full disk or a private-mode block should not interrupt the work.
        if (!saveWarned) {
          saveWarned = true;
          toast(`Could not save your work in this browser: ${err.message}`, 'bad');
        }
      });
    return saveChain;
  };

  /**
   * Bring back the last session, if there is one.
   * @returns {Promise<boolean>} whether anything was restored
   */
  Editor.restoreSession = async function () {
    if (!window.Persist) return false;
    const saved = await window.Persist.load().catch(() => null);
    if (!saved || !saved.snap?.pages?.length) return false;

    // The object URLs minted during load are ours now; newDocument revokes
    // everything in this set, which is exactly the right lifetime for them.
    for (const url of saved.urls) this._urls.add(url);

    await this.restoreDoc(saved.snap);
    this._sourceName = saved.meta.name || 'cover';
    $('#page-stack').classList.add('ready');
    $('#empty-state').classList.add('hidden');
    this.history.reset();
    if (saved.meta.fitOnResize === false && saved.meta.zoom) this.applyZoom(saved.meta.zoom);
    else this.zoomToFit();
    return true;
  };

  Editor.discardSession = async function () {
    clearTimeout(saveTimer);
    await window.Persist?.clear().catch(() => {});
  };

  Editor.restoreDoc = async function (snap) {
    // Previews are cheap to rebuild and would otherwise leak across undos.
    for (const p of this.pages) if (p.previewUrl) URL.revokeObjectURL(p.previewUrl);

    this.pages = snap.pages.map((p) => ({ ...p, previewUrl: null }));
    this.activeIndex = clamp(snap.active ?? 0, 0, this.pages.length - 1);
    this.guides = {
      x: [...(snap.guides?.x || [])],
      y: [...(snap.guides?.y || [])],
    };

    await this._loadActivePage();
    this.renderPageStack();
    this._refreshPreviews();
    this.refreshLayers();
    this.updateStatus();
  };

  /** Every page rendered at true document resolution, for export. */
  Editor.renderAllPages = async function () {
    await this._commitActivePage();
    const out = [];
    for (const p of this.pages) out.push(await this._renderStoredPage(p, 1));
    return out;
  };

  /* ====================================================================== */
  /* Zoom & viewport                                                        */
  /* ====================================================================== */

  Editor.applyZoom = function (z, { manual = true } = {}) {
    if (!this.docW) return;
    this.zoom = clamp(z, 0.02, 16);
    if (manual) this.fitOnResize = false;
    this.canvas.setZoom(this.zoom);
    this.canvas.setDimensions({
      width: Math.round(this.docW * this.zoom),
      height: Math.round(this.docH * this.zoom),
    });
    $('#zoom-label').textContent = `${Math.round(this.zoom * 100)}%`;
    this._syncSlotSizes();
    window.Guides?.refresh();
    this.canvas.requestRenderAll();
  };

  /** Fit a single page in the viewport; the stack scrolls for the rest. */
  Editor.zoomToFit = function () {
    if (!this.docW) return;
    const stage = $('#stage');
    const pad = 64;
    const chrome = this.pages.length > 1 ? 34 : 0; // page label bar
    const z = Math.min(
      (stage.clientWidth - pad) / this.docW,
      (stage.clientHeight - pad - chrome) / this.docH
    );
    this.fitOnResize = true;
    this.applyZoom(Math.min(z, 1), { manual: false });
  };

  Editor._wireStage = function () {
    on('zoom-in', 'click', () => this.applyZoom(this.zoom * 1.25));
    on('zoom-out', 'click', () => this.applyZoom(this.zoom / 1.25));
    on('zoom-fit', 'click', () => this.zoomToFit());

    // ⌘/ctrl + wheel zooms, plain wheel scrolls the stage as usual.
    $('#stage').addEventListener('wheel', (e) => {
      if (!(e.ctrlKey || e.metaKey) || !this.docW) return;
      e.preventDefault();
      this.applyZoom(this.zoom * (e.deltaY < 0 ? 1.08 : 1 / 1.08));
    }, { passive: false });
  };

  Editor.updateStatus = function () {
    const dims = this.docW ? `${this.docW} × ${this.docH} px` : '—';
    const n = this.canvas ? this.contentObjects().length : 0;
    const pages = this.pages.length > 1
      ? `  ·  page ${this.activeIndex + 1} of ${this.pages.length}`
      : '';
    $('#status-dims').textContent =
      `${dims}${n ? `  ·  ${n} layer${n > 1 ? 's' : ''}` : ''}${pages}`;
  };

  /* ====================================================================== */
  /* Tools                                                                  */
  /* ====================================================================== */

  const HINTS = {
    select: 'Drag to move. Handles scale and rotate.',
    paint: 'Drag to paint. Each stroke becomes its own layer.',
    erase: 'Drag to erase pixels from the selected image layer.',
    'magic-erase': 'Paint over what you want gone, then press Erase Marked Area.',
    wand: 'Click a colour on the image to knock it out.',
    crop: 'Drag the box, then Apply Crop.',
    text: 'Pick a preset and add a text layer. Double-click text to edit it.',
    shape: 'Add a shape, then style it on the right.',
    bg: 'Select an image layer and press Cut Out Subject.',
  };

  Editor.setTool = function (tool) {
    if (!this.hasDocument() && tool !== 'select') {
      toast('Open an image first.');
      return;
    }
    this.tool = tool;

    // Leaving crop or magic-erase tears down their scaffolding.
    if (tool !== 'crop') this._removeCropRect();
    if (tool !== 'magic-erase') this.clearMaskStrokes();

    const c = this.canvas;
    c.isDrawingMode = false;
    c.selection = tool === 'select';
    c.defaultCursor = 'default';
    c.skipTargetFind = false;

    $$('.tool').forEach((b) => b.classList.toggle('active', b.dataset.tool === tool));
    $$('.panel').forEach((p) => p.classList.toggle('hidden', p.dataset.panel !== tool));
    $('#status-hint').textContent = HINTS[tool] || '';

    // Cut Out acts on a chosen image layer, so selection has to stay live there.
    const selectableTools = ['select', 'text', 'shape', 'bg'];
    c.forEachObject((o) => {
      o.selectable = selectableTools.includes(tool);
      o.evented = o.selectable;
    });

    if (tool === 'paint') {
      this._setupBrush();
      c.isDrawingMode = true;
    } else if (tool === 'magic-erase') {
      this._setupMaskBrush();
      c.isDrawingMode = true;
    } else if (tool === 'erase') {
      c.defaultCursor = 'crosshair';
      c.skipTargetFind = true;
    } else if (tool === 'wand') {
      c.defaultCursor = 'crosshair';
    } else if (tool === 'crop') {
      this._createCropRect();
    }

    // Crop and mask scaffolding must stay grabbable.
    const cropRect = this._cropRect();
    if (cropRect) { cropRect.selectable = true; cropRect.evented = true; }

    c.requestRenderAll();
  };

  /* ------------------------------- brushes ------------------------------ */

  Editor._setupBrush = function () {
    const c = this.canvas;
    const type = $('#brush-type').value;
    const Brush = { Pencil: fabric.PencilBrush, Spray: fabric.SprayBrush, Circle: fabric.CircleBrush }[type]
      || fabric.PencilBrush;
    const brush = new Brush(c);
    brush.color = this._brushColorWithOpacity();
    brush.width = Number($('#brush-size').value);
    const soft = Number($('#brush-soft').value);
    brush.shadow = soft > 0
      ? new fabric.Shadow({ color: brush.color, blur: soft * 0.6, offsetX: 0, offsetY: 0 })
      : null;
    if (type === 'Spray') { brush.density = 22; brush.dotWidth = 2; }
    c.freeDrawingBrush = brush;
  };

  Editor._brushColorWithOpacity = function () {
    const { r, g, b } = window.U.hexToRgb($('#brush-color').value);
    const a = Number($('#brush-opacity').value) / 100;
    return `rgba(${r},${g},${b},${a})`;
  };

  Editor._setupMaskBrush = function () {
    const c = this.canvas;
    const brush = new fabric.PencilBrush(c);
    brush.color = 'rgba(255,60,90,0.55)';
    brush.width = Number($('#mg-size').value);
    brush.shadow = null;
    c.freeDrawingBrush = brush;
  };

  Editor._onPathCreated = function (e) {
    const path = e.path;
    if (this.tool === 'magic-erase') {
      path.set({
        [MASK_FLAG]: true,
        excludeFromExport: true,
        selectable: false,
        evented: false,
        layerName: 'mask',
        strokeLineCap: 'round',
        strokeLineJoin: 'round',
      });
      this.canvas.requestRenderAll();
    } else {
      path.set({ layerName: 'Brush stroke' });
    }
  };

  /* --------------------------- pixel eraser ----------------------------- */

  Editor._onMouseDown = function (e) {
    if (this.tool === 'erase') return this._eraseStart(e);
    if (this.tool === 'wand') return this._wandClick(e);
  };

  Editor._onMouseMove = function (e) {
    if (this.tool === 'erase' && this._erasing) this._eraseMove(e);
  };

  Editor._onMouseUp = function () {
    if (this._erasing) this._eraseEnd();
  };

  /**
   * Which image layer a pixel tool should act on.
   *
   * Order: whatever is under the cursor, then the live selection, then the last
   * image the user selected (tools like Magic and Cut Out clear the selection,
   * so without this a two-image document would always hit the topmost layer),
   * then the topmost image.
   */
  Editor._targetImage = function (scenePoint) {
    const objs = this.canvas.getObjects().filter((o) => o.isType('image'));
    if (!objs.length) return null;

    if (scenePoint) {
      for (let i = objs.length - 1; i >= 0; i--) {
        if (objs[i].containsPoint(new fabric.Point(scenePoint.x, scenePoint.y))) return objs[i];
      }
    }
    const active = this.canvas.getActiveObject();
    if (active && active.isType('image')) return active;
    if (this._lastImage && objs.includes(this._lastImage)) return this._lastImage;
    return objs[objs.length - 1];
  };

  Editor._eraseStart = function (e) {
    const p = this.canvas.getScenePoint(e.e);
    const img = this._targetImage(p);
    if (!img) { toast('No image layer to erase from.'); return; }

    const { canvas: cv, ctx } = PixelOps.getPixelCanvas(img);
    img.setElement(cv);
    img.set('dirty', true);
    this._erasing = { img, cv, ctx, last: null };
    this._eraseMove(e);
  };

  Editor._eraseMove = function (e) {
    const st = this._erasing;
    if (!st) return;
    const scene = this.canvas.getScenePoint(e.e);
    const p = PixelOps.sceneToImage(st.img, scene);
    const soft = Number($('#erase-soft').value) / 100;

    // The slider is in on-screen pixels: divide by zoom to reach scene units,
    // then by the layer's own scale to reach its source pixels.
    const ppu = PixelOps.imagePixelsPerSceneUnit(st.img);
    const r = Math.max(1, (Number($('#erase-size').value) / 2 / this.zoom) * ppu);

    const ctx = st.ctx;
    ctx.save();
    ctx.globalCompositeOperation = 'destination-out';

    const paintDab = (x, y) => {
      if (soft > 0) {
        const g = ctx.createRadialGradient(x, y, r * (1 - soft), x, y, r);
        g.addColorStop(0, 'rgba(0,0,0,1)');
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
      } else {
        ctx.fillStyle = 'rgba(0,0,0,1)';
      }
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    };

    if (st.last) {
      // Interpolate, or fast drags leave a dotted trail.
      const dx = p.x - st.last.x;
      const dy = p.y - st.last.y;
      const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / Math.max(1, r * 0.35)));
      for (let i = 1; i <= steps; i++) {
        paintDab(st.last.x + (dx * i) / steps, st.last.y + (dy * i) / steps);
      }
    } else {
      paintDab(p.x, p.y);
    }
    ctx.restore();

    st.last = p;
    st.img.set('dirty', true);
    this.canvas.requestRenderAll();
  };

  Editor._eraseEnd = async function () {
    const st = this._erasing;
    this._erasing = null;
    if (!st) return;
    const url = await PixelOps.commit(st.img, st.cv);
    this._urls.add(url);
    this.history.push('erase');
  };

  /* ------------------------------ magic wand ---------------------------- */

  Editor._wandClick = async function (e) {
    const scene = this.canvas.getScenePoint(e.e);
    const img = this._targetImage(scene);
    if (!img) { toast('No image layer under the cursor.'); return; }

    const p = PixelOps.sceneToImage(img, scene);
    const { canvas: cv, ctx, w, h } = PixelOps.getPixelCanvas(img);
    if (p.x < 0 || p.y < 0 || p.x >= w || p.y >= h) return;

    const data = ctx.getImageData(0, 0, w, h);
    const tol = Number($('#wand-tol').value);
    const contig = $('#wand-contig').checked;
    const feather = Number($('#wand-feather').value);

    const { mask, count } = PixelOps.wandSelect(data, p.x, p.y, tol, contig);
    if (!mask || !count) { $('#wand-status').textContent = 'Nothing matched — raise the tolerance.'; return; }

    PixelOps.eraseWithMask(data, mask, w, h, feather);
    ctx.putImageData(data, 0, 0);
    const url = await PixelOps.commit(img, cv);
    this._urls.add(url);
    this.history.push('wand');

    const pct = ((count / (w * h)) * 100).toFixed(1);
    $('#wand-status').textContent = `Removed ${count.toLocaleString()} px (${pct}% of the layer).`;
  };

  /* --------------------------- magic eraser ----------------------------- */

  Editor.maskStrokes = function () {
    return this.canvas.getObjects().filter((o) => o[MASK_FLAG]);
  };

  Editor.clearMaskStrokes = function () {
    const strokes = this.maskStrokes();
    if (!strokes.length) return;
    strokes.forEach((s) => this.canvas.remove(s));
    this.canvas.requestRenderAll();
  };

  /**
   * Rasterise a document-space canvas into an image layer's pixel space,
   * undoing the layer's position, scale and rotation.
   */
  function sceneCanvasToImageSpace(sceneCv, imgObj) {
    const el = imgObj.getElement();
    const nw = el.naturalWidth || el.width;
    const nh = el.naturalHeight || el.height;

    const out = document.createElement('canvas');
    out.width = nw;
    out.height = nh;
    const ctx = out.getContext('2d', { willReadFrequently: true });

    const s = imgObj.width / nw;
    const toLocal = [s, 0, 0, imgObj.height / nh, -imgObj.width / 2, -imgObj.height / 2];
    const C = fabric.util.multiplyTransformMatrices(imgObj.calcTransformMatrix(), toLocal);
    const inv = fabric.util.invertTransform(C);

    ctx.setTransform(inv[0], inv[1], inv[2], inv[3], inv[4], inv[5]);
    ctx.drawImage(sceneCv, 0, 0);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    return { canvas: out, ctx, w: nw, h: nh };
  }

  Editor.applyMagicErase = async function () {
    const strokes = this.maskStrokes();
    if (!strokes.length) { toast('Paint over something first.'); return; }

    const img = this._targetImage(null);
    if (!img) { toast('No image layer to repair.'); return; }

    const prog = $('#mg-progress');
    const bar = prog.querySelector('.bar');
    const lbl = prog.querySelector('span');
    prog.classList.remove('hidden');
    bar.style.width = '2%';
    lbl.textContent = 'Preparing…';
    $('#mg-apply').disabled = true;

    try {
      // 1. Paint the strokes, opaque white on black, at document resolution.
      const sceneCv = document.createElement('canvas');
      sceneCv.width = this.docW;
      sceneCv.height = this.docH;
      const sctx = sceneCv.getContext('2d');
      for (const s of strokes) {
        sctx.save();
        const saved = { stroke: s.stroke, opacity: s.opacity, shadow: s.shadow };
        s.set({ stroke: '#ffffff', opacity: 1, shadow: null });
        s.render(sctx);
        s.set(saved);
        sctx.restore();
      }

      // 2. Move that into the layer's own pixel grid.
      const { ctx: mctx, w, h } = sceneCanvasToImageSpace(sceneCv, img);
      const maskData = mctx.getImageData(0, 0, w, h).data;
      const mask = new Uint8Array(w * h);
      let marked = 0;
      for (let i = 0; i < w * h; i++) {
        if (maskData[i * 4 + 3] > 24) { mask[i] = 1; marked++; }
      }
      if (!marked) { toast('Those marks fall outside the image.'); return; }

      // 3. Fill.
      const { canvas: cv, ctx, w: iw, h: ih } = PixelOps.getPixelCanvas(img);
      const imgData = ctx.getImageData(0, 0, iw, ih);
      const result = await PixelOps.inpaint({
        rgba: imgData.data,
        mask,
        width: iw,
        height: ih,
        quality: Number($('#mg-quality').value),
        onProgress: (pct, stage) => {
          bar.style.width = `${Math.round(pct * 100)}%`;
          lbl.textContent = stage ? `${stage} — ${Math.round(pct * 100)}%` : `${Math.round(pct * 100)}%`;
        },
      });

      imgData.data.set(result);
      ctx.putImageData(imgData, 0, 0);
      const url = await PixelOps.commit(img, cv);
      this._urls.add(url);

      this.clearMaskStrokes();
      this.history.push('magic erase');
      toast(`Filled ${marked.toLocaleString()} px.`, 'good');
    } catch (err) {
      toast(`Magic eraser failed: ${err.message}`, 'bad');
    } finally {
      prog.classList.add('hidden');
      $('#mg-apply').disabled = false;
    }
  };

  /* ------------------------------- crop --------------------------------- */

  Editor._cropRect = function () {
    return this.canvas.getObjects().find((o) => o.layerName === CROP_NAME) || null;
  };

  Editor._removeCropRect = function () {
    const r = this._cropRect();
    if (r) { this.canvas.remove(r); this.canvas.requestRenderAll(); }
  };

  Editor._createCropRect = function () {
    if (this._cropRect()) return;
    const inset = 0.08;
    const rect = new fabric.Rect({
      left: this.docW * inset,
      top: this.docH * inset,
      width: this.docW * (1 - inset * 2),
      height: this.docH * (1 - inset * 2),
      fill: 'rgba(91,140,255,0.10)',
      stroke: '#5b8cff',
      strokeWidth: 2 / this.zoom,
      strokeDashArray: [8 / this.zoom, 6 / this.zoom],
      strokeUniform: true,
      layerName: CROP_NAME,
      excludeFromExport: true,
      hasRotatingPoint: false,
      lockRotation: true,
      objectCaching: false,
    });
    rect.setControlsVisibility({ mtr: false });
    this.canvas.add(rect);
    this.canvas.setActiveObject(rect);

    const sync = () => this._syncCropInputs();
    rect.on('scaling', () => { this._enforceCropRatio(rect); sync(); });
    rect.on('moving', sync);
    rect.on('modified', sync);
    sync();
    this.canvas.requestRenderAll();
  };

  Editor._enforceCropRatio = function (rect) {
    const v = $('#crop-ratio').value;
    if (v === 'free') return;
    const ratio = Number(v);
    const w = rect.width * rect.scaleX;
    rect.set('scaleY', w / ratio / rect.height);
  };

  Editor._syncCropInputs = function () {
    const r = this._cropRect();
    if (!r) return;
    $('#crop-w').value = Math.round(r.width * r.scaleX);
    $('#crop-h').value = Math.round(r.height * r.scaleY);
    $('#crop-x').value = Math.round(r.left);
    $('#crop-y').value = Math.round(r.top);
  };

  Editor.applyCrop = function () {
    const r = this._cropRect();
    if (!r) return;
    const x = Math.round(r.left);
    const y = Math.round(r.top);
    const w = Math.round(r.width * r.scaleX);
    const h = Math.round(r.height * r.scaleY);
    if (w < 2 || h < 2) { toast('Crop area is too small.'); return; }

    this.canvas.remove(r);
    // Shift every layer instead of rasterising, so nothing is destroyed.
    this.canvas.forEachObject((o) => {
      o.set({ left: o.left - x, top: o.top - y });
      o.setCoords();
    });

    this.docW = w;
    this.docH = h;
    const pg = this.activePage();
    if (pg) { pg.width = w; pg.height = h; }
    this.zoomToFit();
    this.renderPageStack();
    this.history.push('crop');
    this.updateStatus();
    this._createCropRect();
    toast(`Cropped to ${w} × ${h}.`, 'good');
  };

  Editor.resizeCanvas = function (w, h) {
    w = Math.round(w); h = Math.round(h);
    if (!(w > 0 && h > 0)) return;
    this.docW = w;
    this.docH = h;
    const pg = this.activePage();
    if (pg) { pg.width = w; pg.height = h; }
    this.zoomToFit();
    this.renderPageStack();
    this.history.push('canvas size');
    this.updateStatus();
  };

  /* -------------------------------- text -------------------------------- */

  Editor.addText = function (presetId) {
    const t = new window.CoverText('YOUR TITLE', {
      left: this.docW / 2,
      top: this.docH / 2,
      originX: 'center',
      originY: 'center',
      width: this.docW * 0.8,
      fontSize: Math.round(this.docH * 0.09),
      textAlign: 'center',
      fill: '#ffffff',
      layerName: 'Title',
      editable: true,
      splitByGrapheme: false,
    });
    if (presetId) window.TextStyles.apply(t, presetId);
    this.canvas.add(t);
    this.canvas.setActiveObject(t);
    this.canvas.requestRenderAll();
    this._syncTextInputs(t);
    return t;
  };

  Editor.activeText = function () {
    const o = this.canvas.getActiveObject();
    return o && (o.isType('CoverText') || o.isType('textbox') || o.isType('i-text')) ? o : null;
  };

  Editor.updateText = function (props) {
    const t = this.activeText();
    if (!t) return null;
    t.set(props);
    t.set('dirty', true);
    this.canvas.requestRenderAll();
    return t;
  };

  Editor._syncTextInputs = function (t) {
    if (!t) return;
    $('#text-size').value = Math.round(t.fontSize);
    $('#text-size').parentElement.querySelector('output').textContent = Math.round(t.fontSize);
    $('#text-weight').value = String(t.fontWeight);
    $('#text-track').value = Math.round(t.charSpacing);
    $('#text-track').parentElement.querySelector('output').textContent = Math.round(t.charSpacing);
    $('#text-lead').value = Math.round((t.lineHeight || 1.1) * 100);
    $('#text-italic').checked = t.fontStyle === 'italic';
    $('#stroke-w').value = t.strokeWidth || 0;
    $('#stroke-w').parentElement.querySelector('output').textContent = t.strokeWidth || 0;
    if (t.stroke) $('#stroke-c').value = toHex(t.stroke);
    $('#ex-depth').value = t.extrude || 0;
    $('#ex-depth').parentElement.querySelector('output').textContent = t.extrude || 0;
    $('#ex-angle').value = t.extrudeAngle ?? 45;
    if (t.extrudeColor) $('#ex-color').value = toHex(t.extrudeColor);
    const sh = t.shadow;
    $('#sh-blur').value = sh?.blur || 0;
    $('#sh-x').value = sh?.offsetX || 0;
    $('#sh-y').value = sh?.offsetY || 0;
    $$('.style-chip').forEach((c) => c.classList.toggle('on', c.dataset.id === t.stylePreset));
    $$('#text-align button').forEach((b) => b.classList.toggle('on', b.dataset.v === t.textAlign));
  };

  function toHex(color) {
    try {
      const c = new fabric.Color(color);
      return `#${c.toHex().toLowerCase()}`;
    } catch { return '#000000'; }
  }

  /* ------------------------------- shapes ------------------------------- */

  Editor.addShape = function (kind) {
    const spec = window.Shapes.SHAPES.find((s) => s.id === kind);
    if (!spec) return;

    const stroke = $('#shape-stroke').value;
    const sw = Number($('#shape-sw').value);
    const common = {
      left: this.docW / 2, top: this.docH / 2,
      originX: 'center', originY: 'center',
      fill: $('#shape-fill').value,
      stroke: sw > 0 ? stroke : '',
      strokeWidth: sw,
      strokeUniform: true,
    };
    // Half-extent, so every shape in the catalogue lands at a comparable size
    // whatever the page's aspect ratio.
    const size = Math.min(this.docW, this.docH) * 0.18;

    const o = spec.build(size, common, {
      radius: Number($('#shape-radius').value),
      stroke,
      strokeWidth: sw,
    });
    // The layer list reads this; taking it from the catalogue keeps the label
    // and the button that made it in step. Trim the explanatory half of names
    // like "Banner — series or award strip".
    o.set('layerName', spec.name.split(' — ')[0]);

    this.canvas.add(o);
    this.canvas.setActiveObject(o);
    this.canvas.requestRenderAll();
  };

  /** A gradient bed at the bottom of a cover so a title stays readable. */
  Editor.addScrim = function () {
    const h = this.docH * 0.45;
    const rect = new fabric.Rect({
      left: 0, top: this.docH - h, width: this.docW, height: h,
      layerName: 'Title scrim', selectable: true,
      fill: new fabric.Gradient({
        type: 'linear',
        gradientUnits: 'percentage',
        coords: { x1: 0, y1: 0, x2: 0, y2: 1 },
        colorStops: [
          { offset: 0, color: 'rgba(0,0,0,0)' },
          { offset: 0.55, color: 'rgba(0,0,0,0.62)' },
          { offset: 1, color: 'rgba(0,0,0,0.92)' },
        ],
      }),
    });
    this.canvas.add(rect);
    this.canvas.requestRenderAll();
  };

  Editor.addVignette = function () {
    const rect = new fabric.Rect({
      left: 0, top: 0, width: this.docW, height: this.docH,
      layerName: 'Vignette', selectable: true,
      fill: new fabric.Gradient({
        type: 'radial',
        gradientUnits: 'percentage',
        coords: { x1: 0.5, y1: 0.5, r1: 0.25, x2: 0.5, y2: 0.5, r2: 0.75 },
        colorStops: [
          { offset: 0, color: 'rgba(0,0,0,0)' },
          { offset: 1, color: 'rgba(0,0,0,0.75)' },
        ],
      }),
    });
    this.canvas.add(rect);
    this.canvas.requestRenderAll();
  };

  /* --------------------------- background removal ----------------------- */

  Editor.removeBackground = async function () {
    const img = this._targetImage(null);
    if (!img) { toast('Select an image layer first.'); return; }

    const model = $('#bg-model').value;
    const prog = $('#bg-run-progress');
    const bar = prog.querySelector('.bar');
    const lbl = prog.querySelector('span');

    /**
     * A cold start is ~13 MB of ONNX runtime plus the weights, then seconds of
     * graph building — long enough that a bare "Working…" reads as a hang. The
     * bar goes determinate for the two downloads, which are the only phases
     * with a real fraction, and indeterminate again for the rest.
     */
    const stage = ({ text, pct }) => {
      lbl.textContent = text;
      if (typeof pct === 'number') {
        bar.classList.remove('indeterminate');
        bar.style.width = `${Math.round(pct * 100)}%`;
      } else {
        bar.classList.add('indeterminate');
        bar.style.width = '';
      }
    };

    stage({ text: 'Starting…' });
    prog.classList.remove('hidden');
    $('#bg-run').disabled = true;
    // Let the panel paint before the first synchronous stretch of WASM.
    await window.U.paint();

    try {
      const BgRemove = await window.Lazy.bg();

      // No PNG round-trip any more: the model runs on the pixels directly.
      const { ctx, w, h } = PixelOps.getPixelCanvas(img);
      const src = ctx.getImageData(0, 0, w, h);

      const out = await BgRemove.removeBackground(src, model, {
        bias: Number($('#bg-bias').value) / 100,
        contrast: Number($('#bg-contrast').value),
        feather: Number($('#bg-feather').value),
      }, stage);

      const cv = document.createElement('canvas');
      cv.width = out.width;
      cv.height = out.height;
      cv.getContext('2d').putImageData(out, 0, 0);

      const url = await window.U.canvasToObjectURL(cv, 'image/png');
      this._urls.add(url);
      await img.setSrc(url, { crossOrigin: 'anonymous' });
      img.set('dirty', true);
      this.canvas.requestRenderAll();
      this.history.push('remove background');
      toast('Background removed.', 'good');
    } catch (err) {
      toast(err.message, 'bad');
    } finally {
      prog.classList.add('hidden');
      // Leave the bar as the markup found it, or the next cold start would
      // begin stuck at whatever fraction this run ended on.
      bar.classList.add('indeterminate');
      bar.style.width = '';
      lbl.textContent = 'Working…';
      $('#bg-run').disabled = false;
    }
  };

  /** Drop a solid colour behind everything (useful right after a cut-out). */
  Editor.fillBackground = function (color) {
    const rect = new fabric.Rect({
      left: 0, top: 0, width: this.docW, height: this.docH,
      fill: color, layerName: 'Background', selectable: true,
    });
    this.canvas.add(rect);
    this.canvas.sendObjectToBack(rect);
    this.canvas.requestRenderAll();
  };

  /* ====================================================================== */
  /* Layers                                                                 */
  /* ====================================================================== */

  function layerLabel(o) {
    if (o.layerName && o.layerName !== CROP_NAME) return o.layerName;
    if (o.isType('CoverText') || o.isType('textbox') || o.isType('i-text')) {
      return (o.text || 'Text').slice(0, 22);
    }
    if (o.isType('image')) return 'Image';
    if (o.isType('path')) return 'Brush stroke';
    return o.type;
  }

  function layerIcon(o) {
    if (o.isType('image')) return '🖼';
    if (o.isType('CoverText') || o.isType('textbox') || o.isType('i-text')) return 'T';
    if (o.isType('path')) return '✎';
    return '◼';
  }

  Editor.refreshLayers = function () {
    const list = $('#layer-list');
    if (!list) return;
    const objs = this.contentObjects();
    $('#layer-count').textContent = objs.length;
    list.innerHTML = '';

    const active = this.canvas.getActiveObject();
    for (let i = objs.length - 1; i >= 0; i--) {
      const o = objs[i];
      const li = document.createElement('li');
      if (o === active) li.classList.add('on');
      li.innerHTML = `<span class="thumb">${layerIcon(o)}</span>
        <span class="nm"></span>
        <span class="eye">${o.visible === false ? '◌' : '●'}</span>`;
      li.querySelector('.nm').textContent = layerLabel(o);
      li.addEventListener('click', (e) => {
        if (e.target.classList.contains('eye')) {
          o.visible = o.visible === false;
          this.canvas.requestRenderAll();
          this.refreshLayers();
          return;
        }
        this.canvas.setActiveObject(o);
        this.canvas.requestRenderAll();
        this.refreshLayers();
      });
      list.appendChild(li);
    }
  };

  Editor._onSelectionChanged = function () {
    const o = this.canvas.getActiveObject();
    const isText = !!this.activeText();
    const isImage = !!(o && o.isType('image'));
    if (isImage) this._lastImage = o;

    $('#sel-none').classList.toggle('hidden', !!o);
    $('#sel-props').classList.toggle('hidden', !o);
    $('#adj-none').classList.toggle('hidden', isImage);
    $('#adj-props').classList.toggle('hidden', !isImage);

    if (o) {
      $('#obj-opacity').value = Math.round((o.opacity ?? 1) * 100);
      $('#obj-opacity-v').textContent = Math.round((o.opacity ?? 1) * 100);
      $('#obj-blend').value = o.globalCompositeOperation || 'source-over';
    }
    if (isText) this._syncTextInputs(o);
    if (isImage) this._syncAdjustInputs(o);
    this.refreshLayers();
  };

  /* --------------------------- image adjustments ------------------------ */

  const FILTER_KEYS = ['bright', 'contrast', 'sat', 'blur', 'gray', 'sepia'];

  Editor._syncAdjustInputs = function (img) {
    const st = img.__adjust || {};
    $('#adj-bright').value = st.bright ?? 0;
    $('#adj-contrast').value = st.contrast ?? 0;
    $('#adj-sat').value = st.sat ?? 0;
    $('#adj-blur').value = st.blur ?? 0;
    $('#adj-gray').checked = !!st.gray;
    $('#adj-sepia').checked = !!st.sepia;
    for (const k of FILTER_KEYS) {
      const el = document.getElementById(`adj-${k}`);
      const out = el?.parentElement.querySelector('output');
      if (out) out.textContent = el.value;
    }
  };

  Editor.applyAdjustments = function () {
    const img = this.canvas.getActiveObject();
    if (!img || !img.isType('image')) return;
    const st = {
      bright: Number($('#adj-bright').value),
      contrast: Number($('#adj-contrast').value),
      sat: Number($('#adj-sat').value),
      blur: Number($('#adj-blur').value),
      gray: $('#adj-gray').checked,
      sepia: $('#adj-sepia').checked,
    };
    img.__adjust = st;

    const f = [];
    if (st.bright) f.push(new fabric.filters.Brightness({ brightness: st.bright / 100 }));
    if (st.contrast) f.push(new fabric.filters.Contrast({ contrast: st.contrast / 100 }));
    if (st.sat) f.push(new fabric.filters.Saturation({ saturation: st.sat / 100 }));
    if (st.gray) f.push(new fabric.filters.Grayscale());
    if (st.sepia) f.push(new fabric.filters.Sepia());
    if (st.blur) f.push(new fabric.filters.Blur({ blur: st.blur / 200 }));

    img.filters = f;
    img.applyFilters();
    this.canvas.requestRenderAll();
  };

  /* ====================================================================== */
  /* Export                                                                 */
  /* ====================================================================== */

  /**
   * Render the document at exactly 1:1, whatever the current zoom is.
   *
   * The viewport is snapped to 100% for the duration rather than dividing the
   * zoom out through a multiplier: the on-screen canvas size is rounded to
   * whole pixels, so a fractional zoom would otherwise drift the export by a
   * pixel or two.
   */
  Editor.renderDocument = function () {
    const active = this.canvas.getActiveObject();
    this.canvas.discardActiveObject();

    const strokes = this.maskStrokes();
    const hidden = [];
    for (const s of strokes) { if (s.visible !== false) { s.visible = false; hidden.push(s); } }
    const crop = this._cropRect();
    if (crop) crop.visible = false;

    const prevZoom = this.zoom;
    const prevFit = this.fitOnResize;
    this.applyZoom(1, { manual: false });
    this.canvas.renderAll();

    const el = this.canvas.toCanvasElement(1);

    this.applyZoom(prevZoom, { manual: false });
    this.fitOnResize = prevFit;
    for (const s of hidden) s.visible = true;
    if (crop) crop.visible = true;
    if (active) this.canvas.setActiveObject(active);
    this.canvas.requestRenderAll();
    return el;
  };

  Editor.suggestedName = function () { return this._sourceName || 'cover'; };

  /**
   * Undo/redo rebuilds the object list from JSON, which drops the crop box and
   * mask strokes (both are excluded from export by design). Put the current
   * tool's scaffolding back so the UI does not end up in a half state.
   */
  Editor.afterHistoryRestore = function () {
    this._lastImage = null;
    if (this.tool === 'crop' && this.hasDocument() && !this._cropRect()) this._createCropRect();
    const selectableTools = ['select', 'text', 'shape', 'bg'];
    this.canvas.forEachObject((o) => {
      if (o.layerName === CROP_NAME) return;
      o.selectable = selectableTools.includes(this.tool);
      o.evented = o.selectable;
    });
    this.canvas.requestRenderAll();
    this.refreshLayers();
    this.updateStatus();
  };

  window.Editor = Editor;

  /* ====================================================================== */
  /* Inspector wiring                                                       */
  /* ====================================================================== */

  Editor._wireInspector = function () {
    const E = this;

    /* --- object --- */
    slider('obj-opacity', (v) => {
      const o = E.canvas.getActiveObject();
      if (o) { o.set('opacity', v / 100); E.canvas.requestRenderAll(); }
    });
    on('obj-blend', 'change', (e) => {
      const o = E.canvas.getActiveObject();
      if (o) { o.set('globalCompositeOperation', e.target.value); E.canvas.requestRenderAll(); E.history.push('blend'); }
    });
    const withActive = (fn) => () => {
      const o = E.canvas.getActiveObject();
      if (!o) return;
      fn(o);
      E.canvas.requestRenderAll();
      E.history.push('object');
      E.refreshLayers();
    };
    on('obj-front', 'click', withActive((o) => E.canvas.bringObjectToFront(o)));
    on('obj-back', 'click', withActive((o) => E.canvas.sendObjectToBack(o)));
    on('obj-del', 'click', withActive((o) => E.canvas.remove(o)));
    on('obj-fliph', 'click', withActive((o) => o.set('flipX', !o.flipX)));
    on('obj-flipv', 'click', withActive((o) => o.set('flipY', !o.flipY)));
    on('obj-reset', 'click', withActive((o) => o.rotate(0)));
    on('obj-center', 'click', withActive((o) => {
      o.set({ left: E.docW / 2 - (o.width * o.scaleX) / 2, top: E.docH / 2 - (o.height * o.scaleY) / 2 });
      if (o.originX === 'center') o.set({ left: E.docW / 2, top: E.docH / 2 });
      o.setCoords();
    }));
    on('obj-dup', 'click', async () => {
      const o = E.canvas.getActiveObject();
      if (!o) return;
      const clone = await o.clone(window.HISTORY_PROPS);
      clone.set({ left: o.left + 24, top: o.top + 24 });
      E.canvas.add(clone);
      E.canvas.setActiveObject(clone);
      E.canvas.requestRenderAll();
    });

    /* --- adjustments --- */
    for (const k of ['bright', 'contrast', 'sat', 'blur']) {
      slider(`adj-${k}`, (_v, done) => { E.applyAdjustments(); if (done) E.history.push('adjust'); });
    }
    on('adj-gray', 'change', () => { E.applyAdjustments(); E.history.push('adjust'); });
    on('adj-sepia', 'change', () => { E.applyAdjustments(); E.history.push('adjust'); });
    on('adj-reset', 'click', () => {
      ['bright', 'contrast', 'sat', 'blur'].forEach((k) => { $(`#adj-${k}`).value = 0; });
      $('#adj-gray').checked = false;
      $('#adj-sepia').checked = false;
      E.applyAdjustments();
      E._syncAdjustInputs(E.canvas.getActiveObject() || {});
      E.history.push('adjust');
    });

    /* --- paint --- */
    ['brush-size', 'brush-opacity', 'brush-soft'].forEach((id) => slider(id, () => {
      if (E.tool === 'paint') E._setupBrush();
    }));
    on('brush-color', 'input', () => { if (E.tool === 'paint') E._setupBrush(); });
    on('brush-type', 'change', () => { if (E.tool === 'paint') E._setupBrush(); });

    const SWATCHES = ['#ffffff', '#000000', '#f5d76e', '#e8b338', '#c0392b', '#e74c3c',
      '#8e44ad', '#2980b9', '#39d8ff', '#16a085', '#27ae60', '#f39c12',
      '#d35400', '#7f8c8d', '#2c3e50', '#ff2d6f'];
    const sw = $('#brush-swatches');
    for (const c of SWATCHES) {
      const i = document.createElement('i');
      i.style.background = c;
      i.title = c;
      i.addEventListener('click', () => {
        $('#brush-color').value = c;
        if (E.tool === 'paint') E._setupBrush();
      });
      sw.appendChild(i);
    }

    /* --- eraser / magic --- */
    slider('erase-size', () => {});
    slider('erase-soft', () => {});
    slider('mg-size', () => { if (E.tool === 'magic-erase') E._setupMaskBrush(); });
    on('mg-apply', 'click', () => E.applyMagicErase());
    on('mg-clear', 'click', () => E.clearMaskStrokes());

    /* --- wand --- */
    slider('wand-tol', () => {});
    slider('wand-feather', () => {});

    /* --- crop --- */
    on('crop-ratio', 'change', () => {
      const r = E._cropRect();
      if (r) { E._enforceCropRatio(r); r.setCoords(); E._syncCropInputs(); E.canvas.requestRenderAll(); }
    });
    on('crop-apply', 'click', () => E.applyCrop());
    on('crop-reset', 'click', () => { E._removeCropRect(); E._createCropRect(); });
    ['crop-w', 'crop-h', 'crop-x', 'crop-y'].forEach((id) => on(id, 'change', () => {
      const r = E._cropRect();
      if (!r) return;
      r.set({
        left: Number($('#crop-x').value) || 0,
        top: Number($('#crop-y').value) || 0,
        scaleX: (Number($('#crop-w').value) || 1) / r.width,
        scaleY: (Number($('#crop-h').value) || 1) / r.height,
      });
      r.setCoords();
      E.canvas.requestRenderAll();
    }));
    on('canvas-resize', 'click', () => E.resizeCanvas(Number($('#canvas-w').value), Number($('#canvas-h').value)));

    /* --- text --- */
    const grid = $('#style-grid');
    for (const p of window.TextStyles.PRESETS) {
      const chip = document.createElement('div');
      chip.className = 'style-chip';
      chip.dataset.id = p.id;
      chip.title = p.name;
      chip.innerHTML = `<span style="${p.chip.css}">${p.chip.text}</span><em>${p.name}</em>`;
      chip.addEventListener('click', () => {
        const t = E.activeText();
        if (t) {
          window.TextStyles.apply(t, p.id);
          E.canvas.requestRenderAll();
          E._syncTextInputs(t);
          E.history.push('text style');
        } else {
          E.addText(p.id);
        }
        $$('.style-chip').forEach((c) => c.classList.toggle('on', c === chip));
      });
      grid.appendChild(chip);
    }

    on('text-add', 'click', () => {
      const on_ = $('.style-chip.on');
      E.addText(on_ ? on_.dataset.id : null);
    });

    // Only offer fonts the machine can actually render — plus the nine this
    // site ships, which everyone has because they came down with the page.
    const CANDIDATES = ['Impact', 'Helvetica Neue', 'Arial Black', 'Avenir Next', 'Futura',
      'Optima', 'Georgia', 'Baskerville', 'Didot', 'Bodoni 72', 'Palatino', 'Times New Roman',
      'Hoefler Text', 'American Typewriter', 'Rockwell', 'Copperplate', 'Trattatello',
      'Papyrus', 'Chalkduster', 'Marker Felt', 'Snell Roundhand', 'Zapfino', 'Menlo',
      'Courier New', 'Verdana', 'Tahoma', 'Trebuchet MS', 'Gill Sans', 'Cochin', 'Luminari'];
    const fontSel = $('#text-font');
    const opt0 = document.createElement('option');
    opt0.value = '';
    opt0.textContent = '— preset font —';
    fontSel.appendChild(opt0);

    const bundled = window.TextStyles.BUNDLED;
    const system = window.U.availableFonts(CANDIDATES).filter((f) => !bundled.includes(f));
    const groups = [['Bundled with this tool', bundled], ['On your machine', system]];
    for (const [label, families] of groups) {
      if (!families.length) continue;
      const group = document.createElement('optgroup');
      group.label = label;
      for (const f of families) {
        const o = document.createElement('option');
        o.value = `"${f}"`;
        o.textContent = f;
        o.style.fontFamily = `"${f}"`;
        group.appendChild(o);
      }
      fontSel.appendChild(group);
    }
    on('text-font', 'change', (e) => {
      if (!e.target.value) return;
      E.updateText({ fontFamily: e.target.value });
      E.history.push('font');
    });

    slider('text-size', (v, done) => { E.updateText({ fontSize: v }); if (done) E.history.push('size'); });
    slider('text-track', (v, done) => { E.updateText({ charSpacing: v }); if (done) E.history.push('tracking'); });
    slider('text-lead', (v, done) => { E.updateText({ lineHeight: v / 100 }); if (done) E.history.push('leading'); });
    on('text-weight', 'change', (e) => { E.updateText({ fontWeight: e.target.value }); E.history.push('weight'); });
    on('text-italic', 'change', (e) => { E.updateText({ fontStyle: e.target.checked ? 'italic' : 'normal' }); E.history.push('italic'); });
    on('text-upper', 'change', (e) => {
      const t = E.activeText();
      if (!t) return;
      t.set('text', e.target.checked ? t.text.toUpperCase() : t.text.toLowerCase());
      E.canvas.requestRenderAll();
      E.history.push('case');
    });
    $$('#text-align button').forEach((b) => b.addEventListener('click', () => {
      $$('#text-align button').forEach((x) => x.classList.toggle('on', x === b));
      E.updateText({ textAlign: b.dataset.v });
      E.history.push('align');
    }));

    const applyFill = () => {
      const t = E.activeText();
      if (!t) return;
      if ($('#fill-type').value === 'solid') {
        t.set('fill', $('#fill-c1').value);
      } else {
        const angle = Number($('#fill-angle').value);
        t.set('fill', window.TextStyles.resolveFill(window.TextStyles.grad([
          { offset: 0, color: $('#fill-c1').value },
          { offset: 1, color: $('#fill-c2').value },
        ], angle)));
      }
      t.set('dirty', true);
      E.canvas.requestRenderAll();
    };
    on('fill-type', 'change', (e) => {
      $$('.grad-only').forEach((r) => r.classList.toggle('hidden', e.target.value !== 'gradient'));
      applyFill();
      E.history.push('fill');
    });
    on('fill-c1', 'input', applyFill);
    on('fill-c2', 'input', applyFill);
    slider('fill-angle', () => applyFill());
    ['fill-c1', 'fill-c2'].forEach((id) => on(id, 'change', () => E.history.push('fill')));

    slider('stroke-w', (v, done) => {
      E.updateText({ strokeWidth: v, stroke: $('#stroke-c').value, paintFirst: 'stroke' });
      if (done) E.history.push('outline');
    });
    on('stroke-c', 'input', () => E.updateText({ stroke: $('#stroke-c').value }));

    const applyShadow = () => {
      const t = E.activeText();
      if (!t) return;
      const blur = Number($('#sh-blur').value);
      const ox = Number($('#sh-x').value);
      const oy = Number($('#sh-y').value);
      t.set('shadow', (blur || ox || oy)
        ? new fabric.Shadow({ color: $('#sh-c').value, blur, offsetX: ox, offsetY: oy })
        : null);
      t.set('dirty', true);
      E.canvas.requestRenderAll();
    };
    ['sh-blur', 'sh-x', 'sh-y'].forEach((id) => slider(id, (_v, done) => { applyShadow(); if (done) E.history.push('shadow'); }));
    on('sh-c', 'input', applyShadow);

    ['ex-depth', 'ex-angle'].forEach((id) => slider(id, (_v, done) => {
      E.updateText({
        extrude: Number($('#ex-depth').value),
        extrudeAngle: Number($('#ex-angle').value),
        extrudeColor: $('#ex-color').value,
      });
      if (done) E.history.push('extrude');
    }));
    on('ex-color', 'input', () => E.updateText({ extrudeColor: $('#ex-color').value }));

    /* --- shapes --- */
    // Built from the catalogue rather than the markup, so a new shape is one
    // entry in js/shapes.js and nothing here has to change. Icon-only, with
    // the name on `title` and `aria-label` so it stays discoverable and
    // reachable by screen reader.
    const shapeGrid = $('#shape-grid');
    for (const spec of window.Shapes.SHAPES) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'shape-btn';
      b.dataset.shape = spec.id;
      b.title = spec.name;
      b.setAttribute('aria-label', `Add ${spec.name.split(' — ')[0].toLowerCase()}`);
      b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${spec.icon}</svg>`;
      b.addEventListener('click', () => E.addShape(spec.id));
      shapeGrid.appendChild(b);
    }
    slider('shape-sw', () => {});
    slider('shape-radius', (v) => {
      const o = E.canvas.getActiveObject();
      if (o && o.isType('rect')) { o.set({ rx: v, ry: v }); E.canvas.requestRenderAll(); }
    });
    on('shape-fill', 'input', (e) => {
      const o = E.canvas.getActiveObject();
      if (o && !E.activeText() && !o.isType('image')) { o.set('fill', e.target.value); E.canvas.requestRenderAll(); }
    });
    on('shape-stroke', 'input', (e) => {
      const o = E.canvas.getActiveObject();
      if (o && !o.isType('image')) { o.set('stroke', e.target.value); E.canvas.requestRenderAll(); }
    });
    on('shape-scrim', 'click', () => E.addScrim());
    on('shape-vignette', 'click', () => E.addVignette());

    /* --- background removal --- */
    ['bg-contrast', 'bg-bias', 'bg-feather'].forEach((id) => slider(id, () => {}));
    on('bg-run', 'click', () => E.removeBackground());
    on('bg-fill', 'click', () => { E.fillBackground($('#bg-fill-color').value); E.history.push('bg fill'); });
  };
})();
