/**
 * On-demand loader for the three esbuild bundles.
 *
 * Fabric plus every codec, pdf-lib and the ONNX runtime is a few megabytes.
 * The editor itself needs none of it, so each bundle is pulled in the first
 * time something actually asks — export, PDF, or the Cut Out tool.
 */
(function () {
  'use strict';

  const base = new URL('.', document.currentScript.src).href;
  const loading = new Map();

  function load(file, globalName, label) {
    if (window[globalName]) return Promise.resolve(window[globalName]);
    if (loading.has(file)) return loading.get(file);

    const p = new Promise((resolve, reject) => {
      const el = document.createElement('script');
      el.src = `${base}${file}`;
      el.onload = () => {
        if (window[globalName]) resolve(window[globalName]);
        else reject(new Error(`${label} loaded but did not register.`));
      };
      el.onerror = () => {
        loading.delete(file);
        reject(new Error(`Could not load ${label}. Check your connection and try again.`));
      };
      document.head.appendChild(el);
    });

    loading.set(file, p);
    return p;
  }

  window.Lazy = {
    codecs: () => load('codecs.bundle.js', 'Codecs', 'the image encoder'),
    pdf: () => load('pdfout.bundle.js', 'PdfOut', 'the PDF builder'),
    bg: () => load('bgremove.bundle.js', 'BgRemove', 'the background remover'),
  };
})();
