/**
 * Content-aware fill (the "magic eraser" engine).
 *
 * Multi-scale PatchMatch, following Barnes et al. 2009 for the nearest-neighbour
 * search and Wexler et al. 2007 for the EM reconstruction loop. The masked
 * region is rebuilt out of patches borrowed from the surrounding image, which is
 * why it reproduces texture instead of the smeared blur a diffusion fill gives.
 *
 * Runs in a worker: a large fill is seconds of tight numeric loops and must not
 * touch the UI thread.
 */

/* eslint-env worker */

const PATCH = 7;      // odd; 7 is the usual quality/speed sweet spot
const HALF = PATCH >> 1;

self.onmessage = (e) => {
  const msg = e.data;
  if (msg.type !== 'inpaint') return;
  try {
    const out = inpaint(msg);
    self.postMessage({ type: 'done', id: msg.id, rgba: out.buffer }, [out.buffer]);
  } catch (err) {
    self.postMessage({ type: 'error', id: msg.id, error: err.message });
  }
};

function report(id, pct, stage) {
  self.postMessage({ type: 'progress', id, pct, stage });
}

/* ------------------------------------------------------------------ */

function inpaint({ id, width, height, rgba, mask, quality = 2 }) {
  const src = new Uint8ClampedArray(rgba);
  const holeMask = new Uint8Array(mask);

  // 1. Bound the work. PatchMatch cost scales with hole area, not image area,
  //    so we crop to the hole plus a generous ring of donor pixels.
  const box = holeBounds(holeMask, width, height);
  if (!box) return src; // nothing masked

  const holeW = box.x1 - box.x0 + 1;
  const holeH = box.y1 - box.y0 + 1;
  const margin = Math.max(24, Math.round(Math.max(holeW, holeH) * 1.1));
  const rx0 = Math.max(0, box.x0 - margin);
  const ry0 = Math.max(0, box.y0 - margin);
  const rx1 = Math.min(width - 1, box.x1 + margin);
  const ry1 = Math.min(height - 1, box.y1 + margin);
  const rw = rx1 - rx0 + 1;
  const rh = ry1 - ry0 + 1;

  // 2. Cap the working resolution. Huge holes get solved at a lower scale and
  //    scaled back; the fill is invented detail either way, so this costs
  //    nothing real and keeps the interaction snappy.
  const budget = [90000, 260000, 700000][clampInt(quality, 0, 2)];
  const holeArea = holeW * holeH;
  const scale = holeArea > budget ? Math.sqrt(budget / holeArea) : 1;

  let workW = Math.max(PATCH * 3, Math.round(rw * scale));
  let workH = Math.max(PATCH * 3, Math.round(rh * scale));
  if (scale === 1) { workW = rw; workH = rh; }

  const region = cropRGBA(src, width, rx0, ry0, rw, rh);
  const regionMask = cropMask(holeMask, width, rx0, ry0, rw, rh);

  const work = scale === 1 ? region : resampleRGBA(region, rw, rh, workW, workH);
  const workMask =
    scale === 1 ? regionMask : resampleMaskMax(regionMask, rw, rh, workW, workH);

  report(id, 0.05, 'preparing');

  // 3. Solve on the pyramid, coarse to fine.
  const filled = solvePyramid(work, workMask, workW, workH, id, quality);

  // 4. Scale back and composite only where the user actually painted.
  const finalRegion =
    scale === 1 ? filled : resampleRGBA(filled, workW, workH, rw, rh);

  compositeInto(src, width, height, finalRegion, rx0, ry0, rw, rh, holeMask);
  report(id, 1, 'done');
  return src;
}

/* ------------------------------------------------------------------ */
/* Pyramid                                                             */
/* ------------------------------------------------------------------ */

function solvePyramid(rgba, mask, w, h, id, quality) {
  const levels = [];
  let cw = w;
  let ch = h;
  let cImg = rgba;
  let cMask = mask;

  levels.push({ img: cImg, mask: cMask, w: cw, h: ch });
  while (Math.min(cw, ch) > PATCH * 6 && levels.length < 7) {
    const nw = Math.max(PATCH * 3, cw >> 1);
    const nh = Math.max(PATCH * 3, ch >> 1);
    cImg = resampleRGBA(cImg, cw, ch, nw, nh);
    cMask = resampleMaskMax(cMask, cw, ch, nw, nh);
    cw = nw;
    ch = nh;
    levels.push({ img: cImg, mask: cMask, w: cw, h: ch });
  }
  levels.reverse(); // coarsest first

  const emIters = [3, 5, 8][clampInt(quality, 0, 2)];
  let current = null;

  for (let li = 0; li < levels.length; li++) {
    const { mask: lm, w: lw, h: lh } = levels[li];
    let img;
    if (li === 0) {
      img = levels[0].img.slice();
      onionPeelFill(img, lm, lw, lh); // cheap but coherent starting guess
    } else {
      // Keep the known pixels of this level, seed the hole from the level below.
      img = levels[li].img.slice();
      const up = resampleRGBA(current.img, current.w, current.h, lw, lh);
      for (let i = 0, p = 0; i < lw * lh; i++, p += 4) {
        if (lm[i]) {
          img[p] = up[p];
          img[p + 1] = up[p + 1];
          img[p + 2] = up[p + 2];
          img[p + 3] = 255;
        }
      }
    }

    // Fewer EM passes as we descend: coarse levels decide structure, fine
    // levels only sharpen it.
    const iters = Math.max(2, Math.round(emIters * (1 - li / (levels.length + 1))));
    emSolve(img, lm, lw, lh, iters, (t) => {
      report(id, 0.05 + 0.9 * ((li + t) / levels.length), `filling ${lw}×${lh}`);
    });

    current = { img, w: lw, h: lh };
  }

  return current.img;
}

/* ------------------------------------------------------------------ */
/* EM: PatchMatch search + patch voting                                */
/* ------------------------------------------------------------------ */

function emSolve(img, mask, w, h, iters, onProgress) {
  // Target pixels: patch centres whose patch touches the hole.
  const dilated = dilate(mask, w, h, HALF);
  const targets = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (dilated[y * w + x]) targets.push(y * w + x);
    }
  }
  if (!targets.length) return;

  // Source patches must sit entirely on known pixels.
  const valid = validSourceMap(mask, w, h);
  const validList = [];
  for (let i = 0; i < valid.length; i++) if (valid[i]) validList.push(i);
  if (!validList.length) {
    onionPeelFill(img, mask, w, h);
    return;
  }

  const nnf = new Int32Array(targets.length);
  const cost = new Float64Array(targets.length);
  const targetIndex = new Int32Array(w * h).fill(-1);
  for (let i = 0; i < targets.length; i++) targetIndex[targets[i]] = i;

  // Random init.
  for (let i = 0; i < targets.length; i++) {
    nnf[i] = validList[(Math.random() * validList.length) | 0];
    cost[i] = patchDistance(img, w, h, targets[i], nnf[i], Infinity);
  }

  const maxRadius = Math.max(w, h);

  for (let it = 0; it < iters; it++) {
    const forward = it % 2 === 0;
    patchMatchPass(
      img, w, h, targets, targetIndex, nnf, cost, valid, validList,
      forward, maxRadius
    );
    vote(img, mask, w, h, targets, nnf);
    // Costs are stale once the hole changed; refresh so the next pass compares
    // against the current estimate rather than the previous one.
    for (let i = 0; i < targets.length; i++) {
      cost[i] = patchDistance(img, w, h, targets[i], nnf[i], Infinity);
    }
    if (onProgress) onProgress((it + 1) / iters);
  }
}

function patchMatchPass(
  img, w, h, targets, targetIndex, nnf, cost, valid, validList, forward, maxRadius
) {
  const start = forward ? 0 : targets.length - 1;
  const end = forward ? targets.length : -1;
  const step = forward ? 1 : -1;
  const dn = forward ? -1 : 1; // neighbour direction to propagate from

  for (let i = start; i !== end; i += step) {
    const t = targets[i];
    const tx = t % w;
    const ty = (t / w) | 0;

    // --- Propagation: a good match for my neighbour, shifted by one, is often
    //     a good match for me.
    for (const [ox, oy] of dn === -1 ? [[-1, 0], [0, -1]] : [[1, 0], [0, 1]]) {
      const nx = tx + ox;
      const ny = ty + oy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const ni = targetIndex[ny * w + nx];
      if (ni < 0) continue;

      const cand = nnf[ni] - (oy * w + ox);
      const cx = cand % w;
      const cy = (cand / w) | 0;
      if (cand < 0 || cand >= w * h || !valid[cand]) continue;
      if (cx < HALF || cy < HALF || cx >= w - HALF || cy >= h - HALF) continue;

      const d = patchDistance(img, w, h, t, cand, cost[i]);
      if (d < cost[i]) {
        cost[i] = d;
        nnf[i] = cand;
      }
    }

    // --- Random search: sample an exponentially shrinking window around the
    //     current best so the field can escape local minima.
    let radius = maxRadius;
    const bx = nnf[i] % w;
    const by = (nnf[i] / w) | 0;
    while (radius > 1) {
      const rx = bx + ((Math.random() * 2 - 1) * radius) | 0;
      const ry = by + ((Math.random() * 2 - 1) * radius) | 0;
      radius = (radius * 0.5) | 0;
      if (rx < HALF || ry < HALF || rx >= w - HALF || ry >= h - HALF) continue;
      const cand = ry * w + rx;
      if (!valid[cand]) continue;
      const d = patchDistance(img, w, h, t, cand, cost[i]);
      if (d < cost[i]) {
        cost[i] = d;
        nnf[i] = cand;
      }
    }
  }
}

/** SSD between two patch centres, abandoning early once it exceeds `best`. */
function patchDistance(img, w, h, centerA, centerB, best) {
  const ax = centerA % w;
  const ay = (centerA / w) | 0;
  const bx = centerB % w;
  const by = (centerB / w) | 0;

  let sum = 0;
  for (let dy = -HALF; dy <= HALF; dy++) {
    const ayy = ay + dy;
    const byy = by + dy;
    if (ayy < 0 || ayy >= h) continue;
    let ao = (ayy * w + ax - HALF) * 4;
    let bo = (byy * w + bx - HALF) * 4;
    for (let dx = -HALF; dx <= HALF; dx++, ao += 4, bo += 4) {
      const axx = ax + dx;
      if (axx < 0 || axx >= w) continue;
      const dr = img[ao] - img[bo];
      const dg = img[ao + 1] - img[bo + 1];
      const db = img[ao + 2] - img[bo + 2];
      sum += dr * dr + dg * dg + db * db;
    }
    if (sum >= best) return sum; // early abandon
  }
  return sum;
}

/**
 * M-step. Every hole pixel is the weighted mean of the matched source pixels of
 * all patches covering it; overlapping votes are what makes the result coherent
 * rather than a visible patchwork.
 */
function vote(img, mask, w, h, targets, nnf) {
  const n = w * h;
  const acc = new Float32Array(n * 3);
  const wsum = new Float32Array(n);

  // Gaussian patch weights: the centre of a patch is more trustworthy than
  // its rim.
  const gw = new Float32Array(PATCH * PATCH);
  const sigma = HALF * 0.85;
  for (let dy = -HALF, k = 0; dy <= HALF; dy++) {
    for (let dx = -HALF; dx <= HALF; dx++, k++) {
      gw[k] = Math.exp(-(dx * dx + dy * dy) / (2 * sigma * sigma));
    }
  }

  for (let i = 0; i < targets.length; i++) {
    const t = targets[i];
    const tx = t % w;
    const ty = (t / w) | 0;
    const s = nnf[i];
    const sx = s % w;
    const sy = (s / w) | 0;

    for (let dy = -HALF, k = 0; dy <= HALF; dy++) {
      const tyy = ty + dy;
      const syy = sy + dy;
      if (tyy < 0 || tyy >= h || syy < 0 || syy >= h) { k += PATCH; continue; }
      for (let dx = -HALF; dx <= HALF; dx++, k++) {
        const txx = tx + dx;
        const sxx = sx + dx;
        if (txx < 0 || txx >= w || sxx < 0 || sxx >= w) continue;
        const ti = tyy * w + txx;
        if (!mask[ti]) continue; // never overwrite real pixels
        const so = (syy * w + sxx) * 4;
        const g = gw[k];
        acc[ti * 3] += img[so] * g;
        acc[ti * 3 + 1] += img[so + 1] * g;
        acc[ti * 3 + 2] += img[so + 2] * g;
        wsum[ti] += g;
      }
    }
  }

  for (let i = 0; i < n; i++) {
    if (!mask[i] || wsum[i] === 0) continue;
    const p = i * 4;
    const iw = 1 / wsum[i];
    img[p] = acc[i * 3] * iw;
    img[p + 1] = acc[i * 3 + 1] * iw;
    img[p + 2] = acc[i * 3 + 2] * iw;
    img[p + 3] = 255;
  }
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

/** Fill the hole inward from its rim, one ring at a time. */
function onionPeelFill(img, mask, w, h) {
  const todo = new Uint8Array(mask);
  let remaining = 0;
  for (let i = 0; i < todo.length; i++) if (todo[i]) remaining++;

  let guard = 0;
  while (remaining > 0 && guard++ < 4096) {
    const ring = [];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (!todo[i]) continue;
        let r = 0, g = 0, b = 0, c = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            const ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
            const ni = ny * w + nx;
            if (todo[ni]) continue;
            const p = ni * 4;
            r += img[p]; g += img[p + 1]; b += img[p + 2]; c++;
          }
        }
        if (c) ring.push([i, r / c, g / c, b / c]);
      }
    }
    if (!ring.length) break;
    for (const [i, r, g, b] of ring) {
      const p = i * 4;
      img[p] = r; img[p + 1] = g; img[p + 2] = b; img[p + 3] = 255;
      todo[i] = 0;
      remaining--;
    }
  }
}

function holeBounds(mask, w, h) {
  let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!mask[y * w + x]) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  return x1 < 0 ? null : { x0, y0, x1, y1 };
}

function dilate(mask, w, h, r) {
  const out = new Uint8Array(mask.length);
  // Separable: horizontal then vertical.
  const tmp = new Uint8Array(mask.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = 0;
      for (let d = -r; d <= r && !v; d++) {
        const nx = x + d;
        if (nx >= 0 && nx < w && mask[y * w + nx]) v = 1;
      }
      tmp[y * w + x] = v;
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = 0;
      for (let d = -r; d <= r && !v; d++) {
        const ny = y + d;
        if (ny >= 0 && ny < h && tmp[ny * w + x]) v = 1;
      }
      out[y * w + x] = v;
    }
  }
  return out;
}

/** 1 where a full patch centred here contains no hole pixels. */
function validSourceMap(mask, w, h) {
  const grown = dilate(mask, w, h, HALF);
  const out = new Uint8Array(w * h);
  for (let y = HALF; y < h - HALF; y++) {
    for (let x = HALF; x < w - HALF; x++) {
      const i = y * w + x;
      if (!grown[i]) out[i] = 1;
    }
  }
  return out;
}

function cropRGBA(src, srcW, x0, y0, w, h) {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const s = ((y0 + y) * srcW + x0) * 4;
    out.set(src.subarray(s, s + w * 4), y * w * 4);
  }
  return out;
}

function cropMask(src, srcW, x0, y0, w, h) {
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const s = (y0 + y) * srcW + x0;
    out.set(src.subarray(s, s + w), y * w);
  }
  return out;
}

function compositeInto(dst, dstW, dstH, region, x0, y0, w, h, mask) {
  for (let y = 0; y < h; y++) {
    const dy = y0 + y;
    if (dy < 0 || dy >= dstH) continue;
    for (let x = 0; x < w; x++) {
      const dx = x0 + x;
      if (dx < 0 || dx >= dstW) continue;
      const di = dy * dstW + dx;
      if (!mask[di]) continue;
      const dp = di * 4;
      const sp = (y * w + x) * 4;
      dst[dp] = region[sp];
      dst[dp + 1] = region[sp + 1];
      dst[dp + 2] = region[sp + 2];
      dst[dp + 3] = 255;
    }
  }
}

/** Bilinear resample. */
function resampleRGBA(src, sw, sh, dw, dh) {
  const out = new Uint8ClampedArray(dw * dh * 4);
  const xr = sw / dw;
  const yr = sh / dh;
  for (let y = 0; y < dh; y++) {
    const sy = Math.min(sh - 1, (y + 0.5) * yr - 0.5);
    const y0 = Math.max(0, Math.floor(sy));
    const y1 = Math.min(sh - 1, y0 + 1);
    const fy = sy - y0;
    for (let x = 0; x < dw; x++) {
      const sx = Math.min(sw - 1, (x + 0.5) * xr - 0.5);
      const x0 = Math.max(0, Math.floor(sx));
      const x1 = Math.min(sw - 1, x0 + 1);
      const fx = sx - x0;
      const p00 = (y0 * sw + x0) * 4;
      const p01 = (y0 * sw + x1) * 4;
      const p10 = (y1 * sw + x0) * 4;
      const p11 = (y1 * sw + x1) * 4;
      const o = (y * dw + x) * 4;
      for (let c = 0; c < 4; c++) {
        const top = src[p00 + c] * (1 - fx) + src[p01 + c] * fx;
        const bot = src[p10 + c] * (1 - fx) + src[p11 + c] * fx;
        out[o + c] = top * (1 - fy) + bot * fy;
      }
    }
  }
  return out;
}

/** Mask downsampling uses max, so the hole never leaks known-bad pixels. */
function resampleMaskMax(src, sw, sh, dw, dh) {
  const out = new Uint8Array(dw * dh);
  const xr = sw / dw;
  const yr = sh / dh;
  for (let y = 0; y < dh; y++) {
    const sy0 = Math.floor(y * yr);
    const sy1 = Math.min(sh, Math.max(sy0 + 1, Math.ceil((y + 1) * yr)));
    for (let x = 0; x < dw; x++) {
      const sx0 = Math.floor(x * xr);
      const sx1 = Math.min(sw, Math.max(sx0 + 1, Math.ceil((x + 1) * xr)));
      let v = 0;
      for (let yy = sy0; yy < sy1 && !v; yy++) {
        for (let xx = sx0; xx < sx1; xx++) {
          if (src[yy * sw + xx]) { v = 1; break; }
        }
      }
      out[y * dw + x] = v;
    }
  }
  return out;
}

function clampInt(v, lo, hi) {
  v = Math.round(Number(v) || 0);
  return Math.min(hi, Math.max(lo, v));
}
