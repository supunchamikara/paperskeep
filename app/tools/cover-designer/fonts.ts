/**
 * The Cover Designer's type library.
 *
 * Fonts are self-hosted through next/font so the canvas can draw with them
 * offline and the export is byte-identical to the preview. Each family exposes
 * a `family` string — next/font's hashed stack — which doubles as the CSS
 * font-family for the UI and the family part of `ctx.font` for the canvas.
 *
 * Weights are deliberately few: a cover uses one or two per family, and every
 * extra weight is another file the visitor downloads before the tool is usable.
 *
 * `preload: false` on every family is deliberate. A library this size would
 * otherwise put ~30 render-blocking <link rel=preload> tags in the head of the
 * tool page, competing with the JS that has to boot before anything is usable.
 * The faces are fetched on first use instead, and `ensureFontsLoaded` awaits
 * each one before the canvas paints, so nothing is ever drawn in a fallback.
 */
import localFont from "next/font/local";

const playfair = localFont({
  src: [
    { path: "../../fonts/playfair-display/playfair-display-italic-0.woff2", weight: "400 900", style: "italic" },
    { path: "../../fonts/playfair-display/playfair-display-normal-1.woff2", weight: "400 900", style: "normal" },
  ],
  display: "swap",
  preload: false
});

const cormorant = localFont({
  src: [
    { path: "../../fonts/cormorant-garamond/cormorant-garamond-italic-0.woff2", weight: "300 700", style: "italic" },
    { path: "../../fonts/cormorant-garamond/cormorant-garamond-normal-1.woff2", weight: "300 700", style: "normal" },
  ],
  display: "swap",
  preload: false
});

const baskerville = localFont({
  src: [
    { path: "../../fonts/libre-baskerville/libre-baskerville-normal-0.woff2", weight: "400 700", style: "normal" },
  ],
  display: "swap",
  preload: false
});

const garamond = localFont({
  src: [
    { path: "../../fonts/eb-garamond/eb-garamond-normal-0.woff2", weight: "400 600", style: "normal" },
  ],
  display: "swap",
  preload: false
});

const lora = localFont({
  src: [
    { path: "../../fonts/lora/lora-italic-0.woff2", weight: "400 700", style: "italic" },
    { path: "../../fonts/lora/lora-normal-1.woff2", weight: "400 700", style: "normal" },
  ],
  display: "swap",
  preload: false
});

const cinzel = localFont({
  src: [
    { path: "../../fonts/cinzel/cinzel-normal-0.woff2", weight: "400 900", style: "normal" },
  ],
  display: "swap",
  preload: false
});

const abril = localFont({
  src: [
    { path: "../../fonts/abril-fatface/abril-fatface-normal-0.woff2", weight: "400", style: "normal" },
  ],
  display: "swap",
  preload: false
});

const bebas = localFont({
  src: [
    { path: "../../fonts/bebas-neue/bebas-neue-normal-0.woff2", weight: "400", style: "normal" },
  ],
  display: "swap",
  preload: false
});

const oswald = localFont({
  src: [
    { path: "../../fonts/oswald/oswald-normal-0.woff2", weight: "300 700", style: "normal" },
  ],
  display: "swap",
  preload: false
});

const anton = localFont({
  src: [
    { path: "../../fonts/anton/anton-normal-0.woff2", weight: "400", style: "normal" },
  ],
  display: "swap",
  preload: false
});

const montserrat = localFont({
  src: [
    { path: "../../fonts/montserrat/montserrat-normal-0.woff2", weight: "400 800", style: "normal" },
  ],
  display: "swap",
  preload: false
});

const raleway = localFont({
  src: [
    { path: "../../fonts/raleway/raleway-normal-0.woff2", weight: "200 700", style: "normal" },
  ],
  display: "swap",
  preload: false
});

const josefin = localFont({
  src: [
    { path: "../../fonts/josefin-sans/josefin-sans-normal-0.woff2", weight: "300 600", style: "normal" },
  ],
  display: "swap",
  preload: false
});

const greatVibes = localFont({
  src: [
    { path: "../../fonts/great-vibes/great-vibes-normal-0.woff2", weight: "400", style: "normal" },
  ],
  display: "swap",
  preload: false
});

const parisienne = localFont({
  src: [
    { path: "../../fonts/parisienne/parisienne-normal-0.woff2", weight: "400", style: "normal" },
  ],
  display: "swap",
  preload: false
});

const specialElite = localFont({
  src: [
    { path: "../../fonts/special-elite/special-elite-normal-0.woff2", weight: "400", style: "normal" },
  ],
  display: "swap",
  preload: false
});

const spaceMono = localFont({
  src: [
    { path: "../../fonts/space-mono/space-mono-normal-0.woff2", weight: "400", style: "normal" },
    { path: "../../fonts/space-mono/space-mono-normal-1.woff2", weight: "700", style: "normal" },
  ],
  display: "swap",
  preload: false
});

/* Vector display faces — the flat, drawn letterforms that sit on illustrated
   covers: graphic novels, children's picture books, comics, LitRPG. */

const righteous = localFont({
  src: [
    { path: "../../fonts/righteous/righteous-normal-0.woff2", weight: "400", style: "normal" },
  ],
  display: "swap",
  preload: false
});

const orbitron = localFont({
  src: [
    { path: "../../fonts/orbitron/orbitron-normal-0.woff2", weight: "500 900", style: "normal" },
  ],
  display: "swap",
  preload: false
});

const luckiestGuy = localFont({
  src: [
    { path: "../../fonts/luckiest-guy/luckiest-guy-normal-0.woff2", weight: "400", style: "normal" },
  ],
  display: "swap",
  preload: false
});

const bangers = localFont({
  src: [
    { path: "../../fonts/bangers/bangers-normal-0.woff2", weight: "400", style: "normal" },
  ],
  display: "swap",
  preload: false
});

const alfaSlab = localFont({
  src: [
    { path: "../../fonts/alfa-slab-one/alfa-slab-one-normal-0.woff2", weight: "400", style: "normal" },
  ],
  display: "swap",
  preload: false
});

const fredoka = localFont({
  src: [
    { path: "../../fonts/fredoka/fredoka-normal-0.woff2", weight: "400 700", style: "normal" },
  ],
  display: "swap",
  preload: false
});

const baloo = localFont({
  src: [
    { path: "../../fonts/baloo-2/baloo-2-normal-0.woff2", weight: "400 800", style: "normal" },
  ],
  display: "swap",
  preload: false
});

const pacifico = localFont({
  src: [
    { path: "../../fonts/pacifico/pacifico-normal-0.woff2", weight: "400", style: "normal" },
  ],
  display: "swap",
  preload: false
});

const caveat = localFont({
  src: [
    { path: "../../fonts/caveat/caveat-normal-0.woff2", weight: "400 700", style: "normal" },
  ],
  display: "swap",
  preload: false
});

const permanentMarker = localFont({
  src: [
    { path: "../../fonts/permanent-marker/permanent-marker-normal-0.woff2", weight: "400", style: "normal" },
  ],
  display: "swap",
  preload: false
});

export type FontCategory =
  | "Serif"
  | "Display"
  | "Vector"
  | "Sans"
  | "Script"
  | "Typewriter";

export type CoverFont = {
  id: string;
  label: string;
  category: FontCategory;
  /** Hashed font stack from next/font — valid in CSS and in `ctx.font`. */
  family: string;
  weights: number[];
  /** Only families loaded with an italic file offer the italic toggle. */
  italic: boolean;
  /** What the face is for, shown under the picker. */
  note: string;
};

export const COVER_FONTS: CoverFont[] = [
  {
    id: "playfair",
    label: "Playfair Display",
    category: "Serif",
    family: playfair.style.fontFamily,
    weights: [400, 700, 900],
    italic: true,
    note: "High-contrast display serif — literary and upmarket fiction.",
  },
  {
    id: "cormorant",
    label: "Cormorant Garamond",
    category: "Serif",
    family: cormorant.style.fontFamily,
    weights: [300, 400, 600, 700],
    italic: true,
    note: "Delicate old-style serif — poetry, literary, historical.",
  },
  {
    id: "baskerville",
    label: "Libre Baskerville",
    category: "Serif",
    family: baskerville.style.fontFamily,
    weights: [400, 700],
    italic: false,
    note: "Sturdy transitional serif — memoir and narrative nonfiction.",
  },
  {
    id: "garamond",
    label: "EB Garamond",
    category: "Serif",
    family: garamond.style.fontFamily,
    weights: [400, 500, 600],
    italic: false,
    note: "Classic book face — historical fiction and the classics.",
  },
  {
    id: "lora",
    label: "Lora",
    category: "Serif",
    family: lora.style.fontFamily,
    weights: [400, 600, 700],
    italic: true,
    note: "Warm contemporary serif — book club and women's fiction.",
  },
  {
    id: "cinzel",
    label: "Cinzel",
    category: "Display",
    family: cinzel.style.fontFamily,
    weights: [400, 700, 900],
    italic: false,
    note: "Roman inscriptional caps — fantasy, epic, mythology.",
  },
  {
    id: "abril",
    label: "Abril Fatface",
    category: "Display",
    family: abril.style.fontFamily,
    weights: [400],
    italic: false,
    note: "Fat didone — vintage, pulp and bold nonfiction.",
  },
  {
    id: "bebas",
    label: "Bebas Neue",
    category: "Display",
    family: bebas.style.fontFamily,
    weights: [400],
    italic: false,
    note: "Tall condensed caps — thriller and suspense posters.",
  },
  {
    id: "anton",
    label: "Anton",
    category: "Display",
    family: anton.style.fontFamily,
    weights: [400],
    italic: false,
    note: "Heavyweight impact sans — horror, action, true crime.",
  },
  {
    id: "righteous",
    label: "Righteous",
    category: "Vector",
    family: righteous.style.fontFamily,
    weights: [400],
    italic: false,
    note: "Deco vector display — retro-futurist, jazz age, stylised illustration.",
  },
  {
    id: "orbitron",
    label: "Orbitron",
    category: "Vector",
    family: orbitron.style.fontFamily,
    weights: [500, 700, 900],
    italic: false,
    note: "Squared techno caps — LitRPG, cyberpunk, space opera.",
  },
  {
    id: "luckiest-guy",
    label: "Luckiest Guy",
    category: "Vector",
    family: luckiestGuy.style.fontFamily,
    weights: [400],
    italic: false,
    note: "Chunky cartoon caps — children's, humour, adventure.",
  },
  {
    id: "bangers",
    label: "Bangers",
    category: "Vector",
    family: bangers.style.fontFamily,
    weights: [400],
    italic: false,
    note: "Comic-book lettering — graphic novels, action, all-ages.",
  },
  {
    id: "alfa-slab",
    label: "Alfa Slab One",
    category: "Vector",
    family: alfaSlab.style.fontFamily,
    weights: [400],
    italic: false,
    note: "Heavy poster slab — bold nonfiction, humour, sports.",
  },
  {
    id: "fredoka",
    label: "Fredoka",
    category: "Vector",
    family: fredoka.style.fontFamily,
    weights: [400, 600, 700],
    italic: false,
    note: "Soft rounded geometric — middle grade, wellbeing, family.",
  },
  {
    id: "baloo",
    label: "Baloo 2",
    category: "Vector",
    family: baloo.style.fontFamily,
    weights: [400, 700, 800],
    italic: false,
    note: "Fat rounded display — picture books and early readers.",
  },
  {
    id: "oswald",
    label: "Oswald",
    category: "Sans",
    family: oswald.style.fontFamily,
    weights: [300, 500, 700],
    italic: false,
    note: "Condensed gothic — thrillers and journalistic nonfiction.",
  },
  {
    id: "montserrat",
    label: "Montserrat",
    category: "Sans",
    family: montserrat.style.fontFamily,
    weights: [400, 600, 800],
    italic: false,
    note: "Geometric workhorse — business, self-help, YA.",
  },
  {
    id: "raleway",
    label: "Raleway",
    category: "Sans",
    family: raleway.style.fontFamily,
    weights: [200, 400, 700],
    italic: false,
    note: "Elegant sans with a thin cut — minimal, modern covers.",
  },
  {
    id: "josefin",
    label: "Josefin Sans",
    category: "Sans",
    family: josefin.style.fontFamily,
    weights: [300, 400, 600],
    italic: false,
    note: "Art-deco geometric — cozy mystery, lifestyle, romance.",
  },
  {
    id: "great-vibes",
    label: "Great Vibes",
    category: "Script",
    family: greatVibes.style.fontFamily,
    weights: [400],
    italic: false,
    note: "Formal calligraphic script — romance and wedding themes.",
  },
  {
    id: "parisienne",
    label: "Parisienne",
    category: "Script",
    family: parisienne.style.fontFamily,
    weights: [400],
    italic: false,
    note: "Light handwritten script — contemporary romance, memoir.",
  },
  {
    id: "pacifico",
    label: "Pacifico",
    category: "Script",
    family: pacifico.style.fontFamily,
    weights: [400],
    italic: false,
    note: "Retro brush script — feel-good, food, travel, children's series.",
  },
  {
    id: "caveat",
    label: "Caveat",
    category: "Script",
    family: caveat.style.fontFamily,
    weights: [400, 700],
    italic: false,
    note: "Natural handwriting — journals, middle grade, personal essays.",
  },
  {
    id: "permanent-marker",
    label: "Permanent Marker",
    category: "Script",
    family: permanentMarker.style.fontFamily,
    weights: [400],
    italic: false,
    note: "Thick marker hand — YA contemporary, humour, zines.",
  },
  {
    id: "special-elite",
    label: "Special Elite",
    category: "Typewriter",
    family: specialElite.style.fontFamily,
    weights: [400],
    italic: false,
    note: "Distressed typewriter — noir, horror, dystopia.",
  },
  {
    id: "space-mono",
    label: "Space Mono",
    category: "Typewriter",
    family: spaceMono.style.fontFamily,
    weights: [400, 700],
    italic: false,
    note: "Technical monospace — sci-fi, tech and speculative.",
  },
];

const byId = new Map(COVER_FONTS.map((f) => [f.id, f]));

/** Falls back to the first family so an unknown id can never break a render. */
export function getFont(id: string): CoverFont {
  return byId.get(id) ?? COVER_FONTS[0];
}

/** Groups for the picker, in the order a cover designer thinks about them. */
export const FONT_CATEGORIES: FontCategory[] = [
  "Serif",
  "Display",
  "Vector",
  "Sans",
  "Script",
  "Typewriter",
];
