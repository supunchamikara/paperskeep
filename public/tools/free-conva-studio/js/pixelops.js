/**
 * Pixel-level operations on Fabric image layers: magic wand, content-aware
 * fill, and the plumbing that maps canvas coordinates onto image pixels.
 */
(function () {
  'use strict';

  const { toast } = window.U;

  // Captured while this file is still evaluating — `document.currentScript` is
  // null by the time the worker is first needed.
  const HERE = document.currentScript?.src || location.href;

  /* --------------------------- source plumbing --------------------------- */

  /** Draw an image layer into an offscreen canvas at its natural pixel size. */
  function getPixelCanvas(imgObj) {
    const el = imgObj.getElement();
    const w = el.naturalWidth || el.width;
    const h = el.naturalHeight || el.height;
    const cv = document.createElement('canvas');
    cv.width = w;
    cv.height = h;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(el, 0, 0, w, h);
    return { canvas: cv, ctx, w, h };
  }

  /**
   * Swap an image layer's pixels, keeping its position, scale and rotation.
   * The new source is a blob URL so history snapshots stay small.
   */
  async function commit(imgObj, cv) {
    const url = await window.U.canvasToObjectURL(cv, 'image/png');
    await imgObj.setSrc(url, { crossOrigin: 'anonymous' });
    imgObj.set('dirty', true);
    imgObj.canvas?.requestRenderAll();
    return url;
  }

  /**
   * Scene point -> pixel coordinate inside the image layer.
   * Accounts for the layer's scale, rotation, flip and position.
   */
  function sceneToImage(imgObj, scenePoint) {
    const inv = fabric.util.invertTransform(imgObj.calcTransformMatrix());
    const p = fabric.util.transformPoint(scenePoint, inv);
    const el = imgObj.getElement();
    const nw = el.naturalWidth || el.width;
    const nh = el.naturalHeight || el.height;
    // Local space is centred on the object; shift to top-left, then rescale
    // from the object's declared size to the source's true pixel size.
    return {
      x: (p.x + imgObj.width / 2) * (nw / imgObj.width),
      y: (p.y + imgObj.height / 2) * (nh / imgObj.height),
    };
  }

  /** How many image pixels one scene unit covers (for brush sizing). */
  function imagePixelsPerSceneUnit(imgObj) {
    const el = imgObj.getElement();
    const nw = el.naturalWidth || el.width;
    return nw / (imgObj.width * Math.abs(imgObj.scaleX || 1));
  }

  /* ------------------------------ magic wand ----------------------------- */

  /**
   * Knock out pixels matching the colour at (x, y).
   *
   * @param {ImageData} data
   * @param {number} tolerance  0..120, compared against squared RGB distance
   * @param {boolean} contiguous  flood fill from the seed vs. whole image
   * @returns {{mask: Uint8Array, count: number}} 1 where the pixel matched
   */
  function wandSelect(data, x, y, tolerance, contiguous) {
    const { width: w, height: h, data: px } = data;
    const sx = Math.round(x);
    const sy = Math.round(y);
    if (sx < 0 || sy < 0 || sx >= w || sy >= h) return { mask: null, count: 0 };

    const si = (sy * w + sx) * 4;
    const sr = px[si];
    const sg = px[si + 1];
    const sb = px[si + 2];
    const tol = tolerance * tolerance * 3;

    const mask = new Uint8Array(w * h);
    let count = 0;

    const matches = (i) => {
      const p = i * 4;
      if (px[p + 3] === 0) return false;
      const dr = px[p] - sr;
      const dg = px[p + 1] - sg;
      const db = px[p + 2] - sb;
      return dr * dr + dg * dg + db * db <= tol;
    };

    if (!contiguous) {
      for (let i = 0; i < w * h; i++) {
        if (matches(i)) { mask[i] = 1; count++; }
      }
      return { mask, count };
    }

    // Scanline flood fill — much faster than a per-pixel stack on big images.
    const stack = [sy * w + sx];
    const seen = new Uint8Array(w * h);
    seen[sy * w + sx] = 1;

    while (stack.length) {
      const idx = stack.pop();
      const py = (idx / w) | 0;
      let x0 = idx % w;
      let x1 = x0;
      while (x0 > 0 && matches(py * w + x0 - 1)) x0--;
      while (x1 < w - 1 && matches(py * w + x1 + 1)) x1++;

      for (let cx = x0; cx <= x1; cx++) {
        const ci = py * w + cx;
        if (!mask[ci] && matches(ci)) { mask[ci] = 1; count++; }
        for (const ny of [py - 1, py + 1]) {
          if (ny < 0 || ny >= h) continue;
          const ni = ny * w + cx;
          if (!seen[ni] && matches(ni)) { seen[ni] = 1; stack.push(ni); }
        }
      }
    }

    return { mask, count };
  }

  /** Soften a binary mask's edge so cut-outs don't look like pinking shears. */
  function featherMask(mask, w, h, radius) {
    if (radius <= 0) return mask;
    const r = Math.round(radius);
    const f = new Float32Array(w * h);
    for (let i = 0; i < mask.length; i++) f[i] = mask[i] * 255;

    const tmp = new Float32Array(w * h);
    const win = r * 2 + 1;
    // Two box passes ≈ a gaussian, and it's separable, so this stays linear.
    for (let pass = 0; pass < 2; pass++) {
      for (let y = 0; y < h; y++) {
        let sum = 0;
        for (let k = -r; k <= r; k++) sum += f[y * w + Math.min(w - 1, Math.max(0, k))];
        for (let x = 0; x < w; x++) {
          tmp[y * w + x] = sum / win;
          const out = Math.min(w - 1, Math.max(0, x - r));
          const inn = Math.min(w - 1, Math.max(0, x + r + 1));
          sum += f[y * w + inn] - f[y * w + out];
        }
      }
      for (let x = 0; x < w; x++) {
        let sum = 0;
        for (let k = -r; k <= r; k++) sum += tmp[Math.min(h - 1, Math.max(0, k)) * w + x];
        for (let y = 0; y < h; y++) {
          f[y * w + x] = sum / win;
          const out = Math.min(h - 1, Math.max(0, y - r));
          const inn = Math.min(h - 1, Math.max(0, y + r + 1));
          sum += tmp[inn * w + x] - tmp[out * w + x];
        }
      }
    }
    return f; // 0..255 float coverage
  }

  /** Apply a 0..1 removal mask to an ImageData's alpha channel. */
  function eraseWithMask(data, mask, w, h, feather) {
    const cov = feather > 0 ? featherMask(mask, w, h, feather) : null;
    const px = data.data;
    for (let i = 0; i < w * h; i++) {
      const a = cov ? cov[i] / 255 : mask[i];
      if (a <= 0) continue;
      px[i * 4 + 3] = Math.round(px[i * 4 + 3] * (1 - Math.min(1, a)));
    }
  }

  /* --------------------------- content-aware fill ------------------------ */

  let worker = null;
  let jobSeq = 0;
  const pending = new Map();

  function getWorker() {
    if (worker) return worker;
    // Resolved against this file rather than the document: the tool is served
    // from a fixed public/ path, but a bare relative URL would break the day
    // the route moves.
    worker = new Worker(new URL('workers/inpaint.worker.js', HERE));
    worker.onmessage = (e) => {
      const { type, id } = e.data;
      const job = pending.get(id);
      if (!job) return;
      if (type === 'progress') {
        job.onProgress?.(e.data.pct, e.data.stage);
      } else if (type === 'done') {
        pending.delete(id);
        job.resolve(new Uint8ClampedArray(e.data.rgba));
      } else if (type === 'error') {
        pending.delete(id);
        job.reject(new Error(e.data.error));
      }
    };
    worker.onerror = (e) => {
      for (const [, job] of pending) job.reject(new Error(e.message || 'Fill worker crashed'));
      pending.clear();
      toast('The magic eraser worker failed to start.', 'bad');
    };
    return worker;
  }

  /**
   * Rebuild the masked region from surrounding pixels.
   * @returns {Promise<Uint8ClampedArray>} new RGBA buffer
   */
  function inpaint({ rgba, mask, width, height, quality = 1, onProgress }) {
    const w = getWorker();
    const id = ++jobSeq;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject, onProgress });
      // Copy: the buffers are transferred and we still need the originals.
      const rgbaCopy = new Uint8ClampedArray(rgba);
      const maskCopy = new Uint8Array(mask);
      w.postMessage(
        {
          type: 'inpaint', id, width, height, quality,
          rgba: rgbaCopy.buffer, mask: maskCopy.buffer,
        },
        [rgbaCopy.buffer, maskCopy.buffer]
      );
    });
  }

  /* -------------------------- misc pixel helpers ------------------------- */

  /** Flatten a canvas onto a solid colour (what JPG export has to do). */
  function flatten(cv, color) {
    const out = document.createElement('canvas');
    out.width = cv.width;
    out.height = cv.height;
    const ctx = out.getContext('2d');
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.drawImage(cv, 0, 0);
    return out;
  }

  window.PixelOps = {
    getPixelCanvas, commit, sceneToImage, imagePixelsPerSceneUnit,
    wandSelect, featherMask, eraseWithMask, inpaint, flatten,
  };
})();
