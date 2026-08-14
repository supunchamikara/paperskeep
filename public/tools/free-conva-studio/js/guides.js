/**
 * Rulers and drag-out guides.
 *
 * Guides are held in *page-local* document pixels and drawn on every page, so
 * one dragged to y = 300 sits 300 px below the top of each page in the stack.
 * That is the only reading of "common to all pages" that survives pages of
 * different sizes — a single document-space Y would be meaningless once the
 * pages stack vertically at different heights.
 *
 * They are DOM overlays inside each `.page-body`, never Fabric objects. That
 * keeps them out of `canvas.toCanvasElement()` by construction, so a guide can
 * never end up in an export, and out of the canvas JSON, so it cannot confuse
 * layer counts or the undo snapshots of individual objects.
 */
(function () {
  'use strict';

  const { $, $$ } = window.U;

  /** Ruler thickness, in CSS px. Must match --ruler in app.css. */
  const SIZE = 22;
  /** Minimum screen gap between labelled ticks. */
  const LABEL_GAP = 68;
  /** How close, in screen px, a drag has to be to snap. */
  const SNAP = 6;
  /** Grab band around a guide line, in screen px. */
  const GRAB = 7;

  const Guides = {
    visible: true,
    _drag: null,
    _ready: false,
  };

  const E = () => window.Editor;

  /* ------------------------------ geometry ------------------------------- */

  /** The active page's on-screen rectangle, relative to the stage viewport. */
  function activeFrame() {
    const ed = E();
    if (!ed || !ed.hasDocument()) return null;
    const body = document.querySelector('.page-slot.active .page-body');
    const stage = $('#stage');
    if (!body || !stage) return null;
    const b = body.getBoundingClientRect();
    const s = stage.getBoundingClientRect();
    return {
      // Live rects, so stage scrolling needs no bookkeeping of its own.
      x: b.left - s.left,
      y: b.top - s.top,
      w: b.width,
      h: b.height,
      zoom: ed.zoom,
      docW: ed.docW,
      docH: ed.docH,
      stageW: s.width,
      stageH: s.height,
    };
  }

  /**
   * A "nice" tick interval: the smallest of 1/2/5 × 10ⁿ document pixels that
   * still leaves room for a label at the current zoom.
   */
  function tickStep(zoom) {
    const raw = LABEL_GAP / zoom;
    const pow = 10 ** Math.floor(Math.log10(raw));
    for (const m of [1, 2, 5]) if (pow * m >= raw) return pow * m;
    return pow * 10;
  }

  /* ------------------------------- rulers -------------------------------- */

  function paintRuler(canvas, horizontal, frame) {
    const dpr = window.devicePixelRatio || 1;
    const cssW = horizontal ? frame.stageW : SIZE;
    const cssH = horizontal ? SIZE : frame.stageH;
    if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
    }
    canvas.style.width = `${cssW}px`;
    canvas.style.height = `${cssH}px`;

    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    const styles = getComputedStyle(document.body);
    const ink = styles.getPropertyValue('--text-faint').trim() || '#6b7482';
    const accent = styles.getPropertyValue('--accent').trim() || '#5b8cff';

    ctx.fillStyle = styles.getPropertyValue('--bg-2').trim() || '#1a1d23';
    ctx.fillRect(0, 0, cssW, cssH);

    const { zoom } = frame;
    const origin = horizontal ? frame.x : frame.y;
    const docLen = horizontal ? frame.docW : frame.docH;
    const viewLen = horizontal ? cssW : cssH;

    // Shade the span the page actually occupies, so the page edges read even
    // when the stack is scrolled away from them.
    ctx.fillStyle = styles.getPropertyValue('--bg-3').trim() || '#21252c';
    ctx.fillRect(
      horizontal ? origin : 0,
      horizontal ? 0 : origin,
      horizontal ? docLen * zoom : SIZE,
      horizontal ? SIZE : docLen * zoom
    );

    const step = tickStep(zoom);
    const minor = step / 5;
    ctx.font = '9px -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif';
    ctx.textBaseline = 'top';
    ctx.strokeStyle = ink;
    ctx.fillStyle = ink;
    ctx.lineWidth = 1;

    // Only tick across the page itself; the surrounding stage is not measured.
    const first = Math.max(0, Math.floor((-origin / zoom) / minor) * minor);
    const last = Math.min(docLen, ((viewLen - origin) / zoom));

    ctx.beginPath();
    for (let d = first; d <= last + 0.5; d += minor) {
      const pos = Math.round(origin + d * zoom) + 0.5;
      if (pos < -1 || pos > viewLen + 1) continue;
      const major = Math.abs(d % step) < 0.001 || Math.abs((d % step) - step) < 0.001;
      const len = major ? SIZE : 4;
      if (horizontal) {
        ctx.moveTo(pos, SIZE - len);
        ctx.lineTo(pos, SIZE);
      } else {
        ctx.moveTo(SIZE - len, pos);
        ctx.lineTo(SIZE, pos);
      }
      if (major) {
        const label = String(Math.round(d));
        if (horizontal) {
          ctx.fillText(label, pos + 3, 3);
        } else {
          // Rotated so the digits read bottom-to-top down the left edge.
          ctx.save();
          ctx.translate(3, pos - 3);
          ctx.rotate(-Math.PI / 2);
          ctx.fillText(label, 0, 0);
          ctx.restore();
        }
      }
    }
    ctx.stroke();

    // Every existing guide gets a mark on its ruler.
    const list = horizontal ? E().guides.x : E().guides.y;
    ctx.strokeStyle = accent;
    ctx.beginPath();
    for (const d of list) {
      const pos = Math.round(origin + d * zoom) + 0.5;
      if (pos < 0 || pos > viewLen) continue;
      if (horizontal) {
        ctx.moveTo(pos, 0);
        ctx.lineTo(pos, SIZE);
      } else {
        ctx.moveTo(0, pos);
        ctx.lineTo(SIZE, pos);
      }
    }
    ctx.stroke();
  }

  /* ------------------------------- guides -------------------------------- */

  /** Rebuild the guide overlay inside every page body. */
  function paintGuides() {
    const ed = E();
    const zoom = ed.zoom;

    for (const body of $$('.page-body')) {
      let layer = body.querySelector('.guide-layer');
      if (!layer) {
        layer = document.createElement('div');
        layer.className = 'guide-layer';
        body.appendChild(layer);
      }
      layer.innerHTML = '';
      layer.classList.toggle('hidden', !Guides.visible);
      // Only the page being edited offers a grab target; guides on the preview
      // pages are there to be seen, not dragged.
      const live = body.closest('.page-slot')?.classList.contains('active');

      const add = (axis, d) => {
        const el = document.createElement('div');
        el.className = `guide ${axis}${live ? ' live' : ''}`;
        el.style[axis === 'x' ? 'left' : 'top'] = `${d * zoom}px`;
        if (live) {
          el.dataset.axis = axis;
          el.dataset.pos = String(d);
        }
        layer.appendChild(el);
      };
      for (const d of ed.guides.x) add('x', d);
      for (const d of ed.guides.y) add('y', d);
    }
  }

  /* -------------------------------- drag --------------------------------- */

  /** Candidate snap positions along one axis, in document px. */
  function snapTargets(axis) {
    const ed = E();
    const len = axis === 'x' ? ed.docW : ed.docH;
    const others = axis === 'x' ? ed.guides.x : ed.guides.y;
    return [0, len / 2, len, ...others];
  }

  function applySnap(value, axis, zoom, disabled) {
    if (disabled) return Math.round(value);
    let best = value;
    let bestDist = SNAP / zoom;
    for (const t of snapTargets(axis)) {
      const dist = Math.abs(t - value);
      if (dist < bestDist) {
        bestDist = dist;
        best = t;
      }
    }
    return Math.round(best);
  }

  function docCoord(event, axis, frame) {
    const stage = $('#stage').getBoundingClientRect();
    const local = axis === 'x'
      ? event.clientX - stage.left - frame.x
      : event.clientY - stage.top - frame.y;
    return local / frame.zoom;
  }

  /**
   * @param {'x'|'y'} axis
   * @param {number} index  position in Editor.guides[axis], or -1 for a new one
   */
  function beginDrag(event, axis, index) {
    const frame = activeFrame();
    if (!frame) return;
    event.preventDefault();

    const ed = E();
    const list = ed.guides[axis];
    let i = index;
    if (i < 0) {
      list.push(applySnap(docCoord(event, axis, frame), axis, frame.zoom, event.shiftKey));
      i = list.length - 1;
    }
    Guides._drag = { axis, i };
    document.body.classList.add(axis === 'x' ? 'guide-dragging-x' : 'guide-dragging-y');

    const move = (ev) => {
      const f = activeFrame();
      if (!f) return;
      list[i] = applySnap(docCoord(ev, axis, f), axis, f.zoom, ev.shiftKey);
      $('#status-hint').textContent =
        `${axis.toUpperCase()} ${list[i]} px — drag back to the ruler to remove, hold Shift to ignore snapping`;
      Guides.refresh();
    };

    const up = () => {
      document.removeEventListener('mousemove', move);
      document.removeEventListener('mouseup', up);
      document.body.classList.remove('guide-dragging-x', 'guide-dragging-y');
      Guides._drag = null;

      // Dropped off the page: that is how a guide is thrown away.
      const len = axis === 'x' ? ed.docW : ed.docH;
      if (list[i] < 0 || list[i] > len) list.splice(i, 1);
      else list.sort((a, b) => a - b);

      Guides.refresh();
      ed.updateStatus();
      ed.history.push('guide');
      ed.scheduleSave();
    };

    document.addEventListener('mousemove', move);
    document.addEventListener('mouseup', up);
    move(event);
  }

  /* -------------------------------- setup -------------------------------- */

  /**
   * Repaint the rulers only.
   *
   * This is the scroll path. The guide overlays live inside `.page-body`, so
   * they travel with the page and need no work when the stage scrolls — only
   * the rulers, which are pinned, have to be redrawn against the new offset.
   */
  Guides.refreshRulers = function () {
    const ed = E();
    if (!ed) return;
    const h = $('#ruler-h');
    const v = $('#ruler-v');
    if (!h || !v) return;

    const frame = ed.hasDocument() ? activeFrame() : null;
    if (frame && Guides.visible) {
      paintRuler(h, true, frame);
      paintRuler(v, false, frame);
    } else {
      h.getContext('2d').clearRect(0, 0, h.width, h.height);
      v.getContext('2d').clearRect(0, 0, v.width, v.height);
    }
  };

  Guides.refresh = function () {
    const ed = E();
    if (!ed) return;
    $('#stage-area')?.classList.toggle('no-rulers', !Guides.visible);

    this.refreshRulers();
    if (ed.hasDocument()) paintGuides();

    const clear = $('#guides-clear');
    if (clear) clear.classList.toggle('hidden', !(ed.guides.x.length || ed.guides.y.length));
  };

  Guides.toggle = function () {
    this.visible = !this.visible;
    $('#guides-toggle')?.classList.toggle('on', this.visible);
    this.refresh();
  };

  Guides.clear = function () {
    const ed = E();
    if (!ed.guides.x.length && !ed.guides.y.length) return;
    ed.guides = { x: [], y: [] };
    this.refresh();
    ed.history.push('clear guides');
    ed.scheduleSave();
  };

  Guides.init = function () {
    if (this._ready) return;
    this._ready = true;

    $('#ruler-h')?.addEventListener('mousedown', (e) => beginDrag(e, 'y', -1));
    $('#ruler-v')?.addEventListener('mousedown', (e) => beginDrag(e, 'x', -1));

    // Grabbing an existing guide is delegated: the overlay is rebuilt on every
    // refresh, so per-element listeners would not survive a drag.
    $('#stage')?.addEventListener('mousedown', (e) => {
      const el = e.target.closest?.('.guide.live');
      if (!el) return;
      const axis = el.dataset.axis;
      const pos = Number(el.dataset.pos);
      const i = E().guides[axis].indexOf(pos);
      if (i >= 0) beginDrag(e, axis, i);
    });

    // Double-clicking a guide removes it without the drag-off gesture.
    $('#stage')?.addEventListener('dblclick', (e) => {
      const el = e.target.closest?.('.guide.live');
      if (!el) return;
      const ed = E();
      const axis = el.dataset.axis;
      const i = ed.guides[axis].indexOf(Number(el.dataset.pos));
      if (i < 0) return;
      ed.guides[axis].splice(i, 1);
      this.refresh();
      ed.history.push('remove guide');
      ed.scheduleSave();
    });

    $('#guides-toggle')?.addEventListener('click', () => this.toggle());
    $('#guides-clear')?.addEventListener('click', () => this.clear());

    // The rulers are anchored to the viewport, so anything that moves the page
    // under them has to repaint. Scrolling only moves the rulers' origin —
    // the guides ride inside the page — so it takes the cheaper path, coalesced
    // to one repaint per frame rather than one per scroll event.
    let queued = false;
    $('#stage')?.addEventListener('scroll', () => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => {
        queued = false;
        this.refreshRulers();
      });
    }, { passive: true });
    window.addEventListener('resize', () => this.refresh());

    $('#guides-toggle')?.classList.toggle('on', this.visible);
    this.refresh();
  };

  window.Guides = Guides;
})();
