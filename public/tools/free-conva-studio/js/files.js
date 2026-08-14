/**
 * File plumbing — the browser replacement for the Electron dialogs and
 * `window.api.writeFile` / `openImages` / `openFolder` / `showItem`.
 *
 * Two tiers throughout. Chromium has the File System Access API, which gives
 * a real Save dialog and a real output folder; Safari and Firefox get the
 * <input type=file> + anchor-download path. Feature-detected, never sniffed.
 */
(function () {
  'use strict';

  const { toast } = window.U;

  const canSaveFile = typeof window.showSaveFilePicker === 'function';
  const canPickDir = typeof window.showDirectoryPicker === 'function';

  const MIME_FOR_EXT = {
    jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png',
    webp: 'image/webp', pdf: 'application/pdf', zip: 'application/zip',
  };

  const ACCEPT = 'image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif';

  /** A cancelled picker throws AbortError; that is not an error worth showing. */
  function isAbort(err) {
    return err && (err.name === 'AbortError' || err.code === 20);
  }

  /**
   * Open the file picker. Resolves to [] when the user cancels, matching what
   * `api.openImages` used to return.
   *
   * @returns {Promise<File[]>}
   */
  function pickImages({ multi = false } = {}) {
    return new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = ACCEPT;
      input.multiple = !!multi;
      input.style.display = 'none';
      // Safari needs the element in the document for the change event to fire.
      document.body.appendChild(input);

      let settled = false;
      const finish = (files) => {
        if (settled) return;
        settled = true;
        input.remove();
        resolve(files);
      };

      input.addEventListener('change', () => finish(Array.from(input.files || [])));
      // `cancel` is not universal; the focus fallback covers the rest.
      input.addEventListener('cancel', () => finish([]));
      window.addEventListener('focus', () => setTimeout(() => finish([]), 500), { once: true });
      input.click();
    });
  }

  /**
   * Ask where to save one file. Returns a handle-backed writer on Chromium and
   * an anchor-download writer everywhere else.
   *
   * Must be called while the click that triggered it is still fresh — the
   * picker needs transient user activation, which a long encode would burn.
   *
   * @returns {Promise<{name: string, write(bytes): Promise<number>}|null>}
   */
  async function saveTarget({ defaultName, ext }) {
    const mime = MIME_FOR_EXT[ext] || 'application/octet-stream';

    if (canSaveFile) {
      let handle;
      try {
        handle = await window.showSaveFilePicker({
          suggestedName: defaultName,
          types: [{ description: ext.toUpperCase(), accept: { [mime]: [`.${ext}`] } }],
        });
      } catch (err) {
        if (isAbort(err)) return null;
        throw err;
      }
      return {
        name: handle.name,
        async write(bytes) {
          const w = await handle.createWritable();
          await w.write(bytes);
          await w.close();
          return bytes.length ?? bytes.byteLength;
        },
      };
    }

    return {
      name: defaultName,
      async write(bytes) {
        downloadBytes(bytes, defaultName, mime);
        return bytes.length ?? bytes.byteLength;
      },
    };
  }

  /** Hand the visitor a file through an anchor. */
  function downloadBytes(bytes, name, mime = 'application/octet-stream') {
    const blob = bytes instanceof Blob ? bytes : new Blob([bytes], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    // Revoking immediately can cancel the download in some builds.
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  /** Pick an output folder. Null when unsupported or cancelled. */
  async function pickDirectory() {
    if (!canPickDir) {
      toast('This browser cannot write to a folder. Results arrive as a ZIP instead.');
      return null;
    }
    try {
      return await window.showDirectoryPicker({ mode: 'readwrite' });
    } catch (err) {
      if (isAbort(err)) return null;
      throw err;
    }
  }

  /**
   * Write one file into a directory handle, honouring the "overwrite existing
   * files" checkbox with the ` (1)`, ` (2)` suffix logic from
   * src/main/converter.js:187-207.
   */
  async function writeInto(dirHandle, name, bytes, { overwrite = false } = {}) {
    let target = name;
    if (!overwrite) {
      const dot = name.lastIndexOf('.');
      const base = dot > 0 ? name.slice(0, dot) : name;
      const ext = dot > 0 ? name.slice(dot) : '';
      let i = 1;
      // getFileHandle without `create` throws NotFoundError when it is free.
      for (;;) {
        try {
          await dirHandle.getFileHandle(target);
          target = `${base} (${i++})${ext}`;
        } catch {
          break;
        }
      }
    }
    const handle = await dirHandle.getFileHandle(target, { create: true });
    const w = await handle.createWritable();
    await w.write(bytes);
    await w.close();
    return target;
  }

  window.Files = {
    canSaveFile,
    canPickDir,
    pickImages,
    saveTarget,
    downloadBytes,
    pickDirectory,
    writeInto,
    isAbort,
  };
})();
