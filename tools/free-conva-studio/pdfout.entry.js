/**
 * PDF output — the browser port of src/main/pdf.js.
 *
 * A PDF page is measured in points, not pixels, so the only thing that decides
 * how big a cover prints is pixels ÷ DPI. Everything here is built around that:
 * pick a DPI, and an 1800 × 2700 px document becomes an exact 6 × 9 in page.
 *
 * Images are embedded as-is (JPEG passes straight through as a DCTDecode
 * stream, PNG as FlateDecode) — the bytes are never re-compressed by the PDF
 * layer, so a Maximum-quality JPG stays a Maximum-quality JPG inside the PDF.
 *
 * The only change from the desktop original is `encodeForPdf`, which now calls
 * window.Codecs instead of the sharp-backed converter. pdf-lib itself is
 * isomorphic and needed nothing.
 */
import { PDFDocument } from 'pdf-lib';

const PT_PER_IN = 72;
const MM_PER_IN = 25.4;

/** Named page sizes, in points. */
const PAGE_SIZES = {
  letter: [612, 792],
  legal: [612, 1008],
  tabloid: [792, 1224],
  a3: [841.89, 1190.55],
  a4: [595.28, 841.89],
  a5: [419.53, 595.28],
};

function toPoints(value, unit) {
  if (unit === 'pt') return value;
  if (unit === 'mm') return (value / MM_PER_IN) * PT_PER_IN;
  return value * PT_PER_IN; // inches
}

/**
 * Encode one source image for embedding.
 * PNG is used whenever the page must keep transparency or stay lossless.
 */
async function encodeForPdf(source, options) {
  const format = options.imageFormat === 'png' ? 'png' : 'jpeg';
  const { bytes, width, height } = await window.Codecs.encode(source, {
    format,
    preset: options.preset || 'max',
    background: options.background || '#ffffff',
    keepMetadata: false,
    keepProfile: true,
  });
  return { data: bytes, width, height, format };
}

/**
 * Build a PDF from one or more images.
 *
 * @param {Array<{bytes: Uint8Array|ImageData|Blob}>} items
 * @param {object} options
 * @param {'jpeg'|'png'} [options.imageFormat]
 * @param {string} [options.preset]          quality preset for jpeg
 * @param {string} [options.background]      matte for transparency under jpeg
 * @param {number} [options.dpi]             used when pageSize === 'auto'
 * @param {'auto'|keyof PAGE_SIZES|'custom'} [options.pageSize]
 * @param {{width:number,height:number,unit:string}} [options.customSize]
 * @param {'portrait'|'landscape'|'auto'} [options.orientation]
 * @param {number} [options.margin]          in points, named/custom sizes only
 * @param {'contain'|'cover'} [options.fit]
 * @param {object} [options.meta]            title/author/subject/keywords
 * @param {(n: number, total: number) => void} [options.onPage]
 */
async function buildPdf(items, options = {}) {
  const {
    dpi = 300,
    pageSize = 'auto',
    customSize,
    orientation = 'auto',
    margin = 0,
    fit = 'contain',
    meta = {},
    onPage,
  } = options;

  const pdf = await PDFDocument.create();
  pdf.setProducer('Free Conva Studio');
  pdf.setCreator('Free Conva Studio');
  if (meta.title) pdf.setTitle(meta.title);
  if (meta.author) pdf.setAuthor(meta.author);
  if (meta.subject) pdf.setSubject(meta.subject);
  if (Array.isArray(meta.keywords) && meta.keywords.length) pdf.setKeywords(meta.keywords);

  const pages = [];

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    onPage?.(i, items.length);
    const img = await encodeForPdf(item.bytes, options);
    const embedded = img.format === 'png'
      ? await pdf.embedPng(img.data)
      : await pdf.embedJpg(img.data);

    let pageW;
    let pageH;

    if (pageSize === 'auto') {
      // The page *is* the artwork. This is what a cover printer wants.
      pageW = (img.width / dpi) * PT_PER_IN;
      pageH = (img.height / dpi) * PT_PER_IN;
    } else if (pageSize === 'custom' && customSize) {
      pageW = toPoints(customSize.width, customSize.unit || 'in');
      pageH = toPoints(customSize.height, customSize.unit || 'in');
    } else {
      [pageW, pageH] = PAGE_SIZES[pageSize] || PAGE_SIZES.letter;
    }

    if (pageSize !== 'auto') {
      const wantLandscape = orientation === 'landscape'
        || (orientation === 'auto' && img.width > img.height);
      if (wantLandscape !== pageW > pageH) [pageW, pageH] = [pageH, pageW];
    }

    const page = pdf.addPage([pageW, pageH]);

    let drawW;
    let drawH;
    let x;
    let y;

    if (pageSize === 'auto') {
      drawW = pageW;
      drawH = pageH;
      x = 0;
      y = 0;
    } else {
      const availW = Math.max(1, pageW - margin * 2);
      const availH = Math.max(1, pageH - margin * 2);
      const scale = fit === 'cover'
        ? Math.max(availW / img.width, availH / img.height)
        : Math.min(availW / img.width, availH / img.height);
      drawW = img.width * scale;
      drawH = img.height * scale;
      x = (pageW - drawW) / 2;
      y = (pageH - drawH) / 2;
    }

    page.drawImage(embedded, { x, y, width: drawW, height: drawH });

    pages.push({
      widthPt: pageW,
      heightPt: pageH,
      widthIn: pageW / PT_PER_IN,
      heightIn: pageH / PT_PER_IN,
      pixels: `${img.width}×${img.height}`,
      effectiveDpi: Math.round(img.width / (drawW / PT_PER_IN)),
      imageFormat: img.format,
      imageBytes: img.data.length,
    });
  }

  const bytes = await pdf.save({ useObjectStreams: true });
  return { bytes, pages };
}

/** Effective print size of a pixel document at a given DPI. */
function describe(widthPx, heightPx, dpi) {
  const wIn = widthPx / dpi;
  const hIn = heightPx / dpi;
  return {
    inches: `${wIn.toFixed(2)} × ${hIn.toFixed(2)} in`,
    mm: `${(wIn * MM_PER_IN).toFixed(0)} × ${(hIn * MM_PER_IN).toFixed(0)} mm`,
    points: `${(wIn * PT_PER_IN).toFixed(0)} × ${(hIn * PT_PER_IN).toFixed(0)} pt`,
  };
}

window.PdfOut = { buildPdf, describe, PAGE_SIZES };
