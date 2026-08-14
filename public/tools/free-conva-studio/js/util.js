/* Small shared helpers. Loaded first; everything else hangs off window.U. */
(function () {
  'use strict';

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  function fmtBytes(n) {
    if (n == null) return '—';
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / 1048576).toFixed(2)} MB`;
  }

  const MAX_TOASTS = 4;

  function toast(msg, kind = '') {
    const host = $('#toasts');

    // Repeating the same message just bumps a counter instead of stacking.
    const last = host.lastElementChild;
    if (last && last.dataset.msg === msg) {
      const n = Number(last.dataset.n || 1) + 1;
      last.dataset.n = n;
      last.textContent = `${msg}  ×${n}`;
      return;
    }

    const el = document.createElement('div');
    el.className = `toast ${kind}`;
    el.dataset.msg = msg;
    el.textContent = msg;
    host.appendChild(el);

    while (host.children.length > MAX_TOASTS) host.firstElementChild.remove();

    setTimeout(() => {
      el.style.transition = 'opacity .25s';
      el.style.opacity = '0';
      setTimeout(() => el.remove(), 260);
    }, kind === 'bad' ? 5200 : 2800);
  }

  /**
   * A sticky status line for work that now happens on this machine.
   *
   * On the desktop the encode was a fast IPC round-trip to sharp; in the
   * browser a multi-page 1800×2700 export is seconds of WASM, and silence for
   * that long reads as a hang.
   *
   * The spinner is a CSS `transform` animation, which runs on the compositor
   * thread — so it keeps turning even while a multi-second WASM encode has the
   * main thread completely blocked. That is the whole point: without it a 7
   * second lossless WebP looks like a hang.
   *
   * @returns {Function & {label(text): void, progress(f): void,
   *                       node(): HTMLElement}}
   *   call it to dismiss. `progress(0..1)` adds a determinate bar — use it
   *   whenever the fraction is actually known, and leave it alone when it is
   *   not, rather than faking movement. `node()` exposes the element so a
   *   caller can hang a button off it (the host is pointer-events: none, so
   *   anything interactive has to turn that back on).
   */
  function busy(text) {
    const host = $('#toasts');
    const el = document.createElement('div');
    el.className = 'toast busy';

    const label = document.createElement('span');
    label.textContent = text;
    el.appendChild(label);
    host.appendChild(el);

    let fill = null;

    const done = () => el.remove();
    done.label = (next) => { label.textContent = next; };
    done.node = () => el;
    done.progress = (fraction) => {
      if (!fill) {
        const track = document.createElement('div');
        track.className = 'busy-bar';
        fill = document.createElement('i');
        track.appendChild(fill);
        el.appendChild(track);
      }
      fill.style.width = `${clamp(fraction, 0, 1) * 100}%`;
    };
    return done;
  }

  /**
   * Yield long enough for the browser to paint.
   *
   * Everything heavy here is synchronous WASM on the main thread, so an
   * indicator shown immediately before it can be stuck in the same task and
   * never reach the screen. Two frames is the reliable "you have painted"
   * signal — one only guarantees the callback ran, not that pixels landed.
   */
  function paint() {
    return new Promise((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(resolve));
    });
  }

  /** Wire a range input to its <output> sibling and a callback. */
  function slider(id, cb, fmt = (v) => v) {
    const el = document.getElementById(id);
    if (!el) return null;
    const out = el.parentElement.querySelector('output');
    const sync = () => { if (out) out.textContent = fmt(el.value); };
    el.addEventListener('input', () => { sync(); cb(Number(el.value), false); });
    el.addEventListener('change', () => cb(Number(el.value), true));
    sync();
    return el;
  }

  function on(id, evt, cb) {
    const el = document.getElementById(id);
    if (el) el.addEventListener(evt, cb);
    return el;
  }

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  function hexToRgb(hex) {
    const h = String(hex).replace('#', '');
    const f = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
    const n = parseInt(f, 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
  }

  function rgbToHex(r, g, b) {
    return `#${[r, g, b].map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join('')}`;
  }

  /** Canvas element -> Blob -> object URL. Blob URLs keep history snapshots tiny. */
  function canvasToObjectURL(canvas, type = 'image/png') {
    return new Promise((resolve) => {
      canvas.toBlob((blob) => resolve(URL.createObjectURL(blob)), type);
    });
  }

  function bytesToObjectURL(bytes, mime = 'image/png') {
    const blob = new Blob([bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)], {
      type: mime,
    });
    return URL.createObjectURL(blob);
  }

  function loadImage(url) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Could not decode that image.'));
      img.src = url;
    });
  }

  async function urlToBytes(url) {
    const res = await fetch(url);
    const buf = await res.arrayBuffer();
    return new Uint8Array(buf);
  }

  const MIME = {
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
    webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp',
    tif: 'image/tiff', tiff: 'image/tiff', avif: 'image/avif',
  };

  /** Which of a candidate font list the system can actually render. */
  function availableFonts(candidates) {
    const cv = document.createElement('canvas');
    const ctx = cv.getContext('2d');
    const probe = 'MWQ@iljmw 123';
    const baseline = {};
    for (const generic of ['monospace', 'serif', 'sans-serif']) {
      ctx.font = `72px ${generic}`;
      baseline[generic] = ctx.measureText(probe).width;
    }
    return candidates.filter((f) => {
      for (const generic of ['monospace', 'serif', 'sans-serif']) {
        ctx.font = `72px "${f}", ${generic}`;
        if (Math.abs(ctx.measureText(probe).width - baseline[generic]) > 0.5) return true;
      }
      return false;
    });
  }

  function modal(html, wire) {
    const host = $('#modal-host');
    const box = $('#modal');
    box.innerHTML = html;
    host.classList.remove('hidden');
    const close = () => { host.classList.add('hidden'); box.innerHTML = ''; };
    host.onclick = (e) => { if (e.target === host) close(); };
    if (wire) wire(box, close);
    return close;
  }

  window.U = {
    $, $$, fmtBytes, toast, busy, paint, slider, on, clamp, hexToRgb, rgbToHex,
    canvasToObjectURL, bytesToObjectURL, loadImage, urlToBytes, MIME,
    availableFonts, modal,
  };
})();
