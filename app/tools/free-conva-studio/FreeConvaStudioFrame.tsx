"use client";

import { useTheme } from "next-themes";
import { useEffect, useRef, useState } from "react";

/**
 * Free Conva Studio lives at public/tools/free-conva-studio/ and runs inside an iframe.
 *
 * It is 6,500 lines of imperative DOM code — IIFEs assigning to `window.U`,
 * `window.Editor`, `window.Convert`, around a hundred hard-coded element ids,
 * a Web Worker, and CSS that claims the whole viewport with
 * `html, body { height: 100%; overflow: hidden }`. Dropping that into the page
 * would collide with the site's own ids and styling in both directions, so the
 * iframe is the isolation boundary.
 *
 * It stays same-origin, which matters: the File System Access API and Cache
 * Storage both refuse to work for a cross-origin frame, and the tool's Save
 * and model-caching paths depend on them.
 */

/** Matches the header's own `h-[72px]` / `h-[64px]` scrolled state. */
const HEADER_MAX = 72;

/**
 * Deliberately stop short of the fold.
 *
 * A frame sized to the exact remaining height looks like the whole page, and
 * a wheel over it scrolls the tool rather than the document — so nobody would
 * ever discover the guide and FAQ underneath. Leaving a strip of the next
 * section showing is the standard affordance for "keep going".
 *
 * Tuned so the guide's breadcrumb lands inside the strip rather than blank
 * padding; ConvaStudioGuide's top padding is set to match.
 */
const PEEK = 76;

export default function FreeConvaStudioFrame() {
  const wrapRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState<number | null>(null);
  // `resolvedTheme` rather than `theme`: the site allows "system", and the
  // tool needs the concrete light/dark that resolves to.
  const { resolvedTheme } = useTheme();

  /**
   * Mirror the site's theme onto the framed document.
   *
   * Same-origin, so this is a direct attribute write rather than postMessage —
   * no handshake to get wrong, and no window where the tool paints in the
   * wrong theme waiting for a reply. css/app.css treats dark as its base and
   * layers light on top of `[data-theme="light"]`.
   */
  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return undefined;

    const apply = () => {
      // Cross-document access throws if the frame ever stops being same-origin.
      try {
        const root = frame.contentDocument?.documentElement;
        if (root) root.dataset.theme = resolvedTheme === "dark" ? "dark" : "light";
      } catch {
        /* nothing sensible to do; the tool keeps its own default */
      }
    };

    // Once for a frame that has already loaded, and again on every navigation
    // of it — a reload would otherwise come back in the default theme.
    apply();
    frame.addEventListener("load", apply);
    return () => frame.removeEventListener("load", apply);
  }, [resolvedTheme]);

  useEffect(() => {
    // Measuring beats hard-coding a viewport calculation, because the header
    // shrinks from 72px to 64px once the page is scrolled.
    const measure = () => {
      const top = wrapRef.current?.getBoundingClientRect().top ?? HEADER_MAX;
      setHeight(Math.max(520, window.innerHeight - Math.max(0, top) - PEEK));
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);

  return (
    <div ref={wrapRef} className="w-full">
      <iframe
        ref={frameRef}
        // No `sandbox`: it would switch the frame to an opaque origin and take
        // the Save dialog, Cache Storage, the Web Worker and the theme bridge
        // down with it.
        src="/tools/free-conva-studio/index.html"
        title="Free Conva Studio — image editor and batch converter"
        className="block w-full border-0"
        style={{ height: height ? `${height}px` : "80vh" }}
        allow="clipboard-write"
      />
    </div>
  );
}
