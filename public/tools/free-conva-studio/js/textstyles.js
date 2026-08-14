/**
 * Book-cover title presets.
 *
 * Each preset is a plain bag of Fabric properties plus a `chip` describing how
 * to draw its swatch in the sidebar. Gradients use percentage units so they
 * keep working when the text box is resized.
 */
(function () {
  'use strict';

  /**
   * Stacks, not single names, but the bundled webfont leads every one.
   *
   * The desktop build put macOS system faces first — Didot, Bodoni 72,
   * Baskerville, Rockwell, Futura, Copperplate, Snell Roundhand. Almost no web
   * visitor has those, so the presets would fall through to Georgia and Arial
   * and none of them would look like their swatch. fonts/fonts.css self-hosts
   * one open substitute per slot; the old system names stay behind them as a
   * fallback for anyone who does have them and a webfont that fails to load.
   */
  const F = {
    display: '"Anton", "Impact", "Haettenschweiler", "Arial Black", sans-serif',
    serifHigh: '"Playfair Display", "Didot", "Bodoni 72", "Georgia", serif',
    serifClassic: '"EB Garamond", "Baskerville", "Hoefler Text", "Garamond", serif',
    serifSlab: '"Zilla Slab", "Rockwell", "American Typewriter", serif',
    geo: '"Jost", "Futura", "Avenir Next", "Century Gothic", sans-serif',
    grotesk: '"Inter", "Helvetica Neue", "Arial", sans-serif',
    engraved: '"Cinzel", "Copperplate", "Optima", serif',
    script: '"Great Vibes", "Snell Roundhand", "Brush Script MT", cursive',
    mono: '"JetBrains Mono", "Menlo", "Courier New", monospace',
  };

  /** The self-hosted families, so the general font picker can seed with them. */
  const BUNDLED = ['Anton', 'Playfair Display', 'EB Garamond', 'Zilla Slab',
    'Jost', 'Inter', 'Cinzel', 'Great Vibes', 'JetBrains Mono'];

  function grad(stops, angle = 90) {
    // angle 90 = top→bottom, 0 = left→right
    const rad = ((angle - 90) * Math.PI) / 180;
    const dx = Math.sin(rad + Math.PI / 2) * 0.5;
    const dy = Math.cos(rad + Math.PI / 2) * 0.5;
    return {
      __gradient: true,
      coords: { x1: 0.5 - dx, y1: 0.5 - dy, x2: 0.5 + dx, y2: 0.5 + dy },
      colorStops: stops,
    };
  }

  const PRESETS = [
    {
      id: 'foil',
      name: 'Gold Foil',
      chip: { text: 'TITLE', css: 'background:linear-gradient(180deg,#fff3c4,#e6b035 45%,#8a5f14 55%,#f6dd8a);-webkit-background-clip:text;color:transparent;' },
      props: {
        fontFamily: F.serifHigh, fontWeight: 'bold', charSpacing: 90,
        fill: grad([
          { offset: 0, color: '#fff6cf' }, { offset: 0.42, color: '#e8b638' },
          { offset: 0.52, color: '#8f6212' }, { offset: 0.62, color: '#e2ae35' },
          { offset: 1, color: '#fbe9a8' },
        ]),
        stroke: '#4a3208', strokeWidth: 1.5, paintFirst: 'stroke',
        shadow: { color: 'rgba(0,0,0,.65)', blur: 10, offsetX: 0, offsetY: 3 },
        extrude: 0,
      },
    },
    {
      id: 'neon',
      name: 'Neon Glow',
      chip: { text: 'TITLE', css: 'color:#f4faff;text-shadow:0 0 6px #00e5ff,0 0 14px #0091ff;' },
      props: {
        fontFamily: F.geo, fontWeight: 'bold', charSpacing: 140,
        fill: '#f2fbff', stroke: '#39d8ff', strokeWidth: 1, paintFirst: 'stroke',
        shadow: { color: '#12b6ff', blur: 34, offsetX: 0, offsetY: 0 },
        extrude: 0,
      },
    },
    {
      id: 'outline',
      name: 'Bold Outline',
      chip: { text: 'TITLE', css: 'color:#fff;-webkit-text-stroke:2px #000;' },
      props: {
        fontFamily: F.display, fontWeight: 'bold', charSpacing: 20,
        fill: '#ffffff', stroke: '#07090c', strokeWidth: 7, paintFirst: 'stroke',
        shadow: { color: 'rgba(0,0,0,.5)', blur: 6, offsetX: 0, offsetY: 4 },
        extrude: 0,
      },
    },
    {
      id: 'thriller',
      name: 'Thriller',
      chip: { text: 'TITLE', css: 'background:linear-gradient(180deg,#f2f4f7,#8a939f);-webkit-background-clip:text;color:transparent;letter-spacing:2px;' },
      props: {
        fontFamily: F.grotesk, fontWeight: '900', charSpacing: 210,
        fill: grad([
          { offset: 0, color: '#ffffff' }, { offset: 0.55, color: '#c3cad4' },
          { offset: 1, color: '#79828f' },
        ]),
        stroke: '#0a0c10', strokeWidth: 2, paintFirst: 'stroke',
        shadow: { color: 'rgba(0,0,0,.8)', blur: 4, offsetX: 2, offsetY: 3 },
        extrude: 0,
      },
    },
    {
      id: 'fantasy',
      name: 'Fantasy Epic',
      chip: { text: 'Title', css: 'background:linear-gradient(180deg,#ffe9b0,#c98f2a);-webkit-background-clip:text;color:transparent;font-family:Baskerville,serif;' },
      props: {
        fontFamily: F.engraved, fontWeight: 'bold', charSpacing: 130,
        fill: grad([
          { offset: 0, color: '#fff0c2' }, { offset: 0.5, color: '#d9a441' },
          { offset: 1, color: '#8c5a16' },
        ]),
        stroke: '#2b1c06', strokeWidth: 2, paintFirst: 'stroke',
        shadow: { color: 'rgba(255,196,84,.55)', blur: 26, offsetX: 0, offsetY: 0 },
        extrude: 3, extrudeColor: '#3a2609', extrudeAngle: 90,
      },
    },
    {
      id: 'horror',
      name: 'Horror',
      chip: { text: 'TITLE', css: 'color:#c1131a;text-shadow:0 0 10px #5e0206,2px 3px 0 #1a0000;font-family:Impact,sans-serif;' },
      props: {
        fontFamily: F.display, fontWeight: 'bold', charSpacing: 30,
        fill: grad([
          { offset: 0, color: '#e8313a' }, { offset: 0.6, color: '#9d0910' },
          { offset: 1, color: '#4d0206' },
        ]),
        stroke: '#150000', strokeWidth: 3, paintFirst: 'stroke',
        shadow: { color: 'rgba(160,0,0,.75)', blur: 22, offsetX: 0, offsetY: 6 },
        extrude: 4, extrudeColor: '#1c0002', extrudeAngle: 90,
      },
    },
    {
      id: 'vintage',
      name: 'Vintage',
      chip: { text: 'Title', css: 'color:#e8d9b5;font-family:Baskerville,serif;letter-spacing:3px;' },
      props: {
        fontFamily: F.serifClassic, fontWeight: 'normal', charSpacing: 340,
        fill: '#ecdcb8', stroke: '#5b4526', strokeWidth: 0.8, paintFirst: 'stroke',
        shadow: { color: 'rgba(40,26,10,.6)', blur: 3, offsetX: 1, offsetY: 2 },
        extrude: 0,
      },
    },
    {
      id: 'longshadow',
      name: 'Long Shadow',
      chip: { text: 'TITLE', css: 'color:#ffd93d;text-shadow:3px 3px 0 #7a5c00,6px 6px 0 #4a3700;' },
      props: {
        fontFamily: F.geo, fontWeight: '900', charSpacing: 60,
        fill: '#ffd93d', stroke: '', strokeWidth: 0,
        shadow: null,
        extrude: 26, extrudeColor: '#6b4f00', extrudeAngle: 45,
      },
    },
    {
      id: 'romance',
      name: 'Romance',
      chip: { text: 'Title', css: 'font-family:"Snell Roundhand",cursive;font-style:italic;background:linear-gradient(180deg,#ffe3ef,#e2698f);-webkit-background-clip:text;color:transparent;' },
      props: {
        fontFamily: F.script, fontStyle: 'italic', fontWeight: 'normal', charSpacing: 0,
        fill: grad([
          { offset: 0, color: '#fff1f6' }, { offset: 0.55, color: '#f0a8c4' },
          { offset: 1, color: '#c9557f' },
        ]),
        stroke: '', strokeWidth: 0,
        shadow: { color: 'rgba(120,30,70,.4)', blur: 12, offsetX: 0, offsetY: 4 },
        extrude: 0,
      },
    },
    {
      id: 'chrome',
      name: 'Sci-Fi Chrome',
      chip: { text: 'TITLE', css: 'background:linear-gradient(180deg,#eaf6ff,#5b9fd6 48%,#0d2137 52%,#9fd4ff);-webkit-background-clip:text;color:transparent;' },
      props: {
        fontFamily: F.geo, fontWeight: 'bold', charSpacing: 260,
        fill: grad([
          { offset: 0, color: '#f4fbff' }, { offset: 0.45, color: '#78b6e4' },
          { offset: 0.5, color: '#0e2a44' }, { offset: 0.56, color: '#5fa3d6' },
          { offset: 1, color: '#dff0ff' },
        ]),
        stroke: '#08131f', strokeWidth: 1.5, paintFirst: 'stroke',
        shadow: { color: 'rgba(60,180,255,.6)', blur: 20, offsetX: 0, offsetY: 0 },
        extrude: 0,
      },
    },
    {
      id: 'minimal',
      name: 'Minimal Caps',
      chip: { text: 'TITLE', css: 'color:#f2f2f2;letter-spacing:5px;font-weight:400;' },
      props: {
        fontFamily: F.grotesk, fontWeight: '300', charSpacing: 620,
        fill: '#f4f5f7', stroke: '', strokeWidth: 0, shadow: null, extrude: 0,
      },
    },
    {
      id: 'pop3d',
      name: '3D Pop',
      chip: { text: 'TITLE', css: 'color:#fff;text-shadow:3px 3px 0 #ff2d6f,6px 6px 0 #7a0030;font-family:Impact,sans-serif;' },
      props: {
        fontFamily: F.display, fontWeight: 'bold', charSpacing: 10,
        fill: '#ffffff', stroke: '#12060a', strokeWidth: 3, paintFirst: 'stroke',
        shadow: null,
        extrude: 14, extrudeColor: '#ff2d6f', extrudeAngle: 45,
      },
    },
    {
      id: 'letterpress',
      name: 'Letterpress',
      chip: { text: 'TITLE', css: 'color:#2a2f38;text-shadow:0 1px 0 #6b7683;font-family:Georgia,serif;' },
      props: {
        fontFamily: F.serifSlab, fontWeight: 'bold', charSpacing: 120,
        fill: '#242a33', stroke: '', strokeWidth: 0,
        shadow: { color: 'rgba(255,255,255,.35)', blur: 0, offsetX: 0, offsetY: 2 },
        extrude: 0,
      },
    },
    {
      id: 'blockbuster',
      name: 'Blockbuster',
      chip: { text: 'TITLE', css: 'color:#0d0f13;background:#e9edf2;padding:2px 6px;border-radius:2px;font-family:Impact,sans-serif;letter-spacing:1px;' },
      props: {
        fontFamily: F.display, fontWeight: 'bold', charSpacing: 90,
        fill: '#0c0e12', stroke: '#f0f3f7', strokeWidth: 10, paintFirst: 'stroke',
        shadow: { color: 'rgba(0,0,0,.55)', blur: 14, offsetX: 0, offsetY: 6 },
        extrude: 0,
      },
    },
  ];

  /** Turn a preset's fill spec into a real value Fabric understands. */
  function resolveFill(spec) {
    if (!spec || typeof spec === 'string') return spec;
    if (spec.__gradient) {
      return new fabric.Gradient({
        type: 'linear',
        gradientUnits: 'percentage',
        coords: spec.coords,
        colorStops: spec.colorStops,
      });
    }
    return spec;
  }

  function resolveShadow(spec) {
    if (!spec) return null;
    return new fabric.Shadow({
      color: spec.color,
      blur: spec.blur ?? 0,
      offsetX: spec.offsetX ?? 0,
      offsetY: spec.offsetY ?? 0,
      // Shadows must not scale with the object or a scaled title looks wrong.
      nonScaling: false,
    });
  }

  /** Apply preset `id` to a CoverText object. */
  function apply(obj, id) {
    const preset = PRESETS.find((p) => p.id === id);
    if (!preset) return;
    const p = preset.props;
    obj.set({
      fontFamily: p.fontFamily,
      fontWeight: p.fontWeight ?? 'normal',
      fontStyle: p.fontStyle ?? 'normal',
      charSpacing: p.charSpacing ?? 0,
      fill: resolveFill(p.fill),
      stroke: p.stroke || '',
      strokeWidth: p.strokeWidth ?? 0,
      paintFirst: p.paintFirst ?? 'fill',
      shadow: resolveShadow(p.shadow),
      extrude: p.extrude ?? 0,
      extrudeColor: p.extrudeColor ?? '#222222',
      extrudeAngle: p.extrudeAngle ?? 45,
      stylePreset: id,
    });
    obj.set('dirty', true);
  }

  window.TextStyles = { PRESETS, apply, resolveFill, resolveShadow, FONTS: F, BUNDLED, grad };
})();
