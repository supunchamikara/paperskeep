import type { Metadata } from "next";
import JsonLd from "@/components/JsonLd";
import ConvaStudioGuide from "@/components/tools/ConvaStudioGuide";
import {
  CONVA_STUDIO_INTRO,
  CONVA_STUDIO_NAME,
  faqs,
  features,
  steps,
} from "@/components/tools/convaStudioContent";
import { siteConfig } from "@/lib/site";
import FreeConvaStudioFrame from "./FreeConvaStudioFrame";

// Kept under ~60 / ~160 characters. Past that Google truncates the title and
// rewrites the description itself, and the brand suffix from the layout's
// title template counts toward the budget.
// Leads with the editor: the tool is a full canvas editor that also converts,
// and a converter-only title undersold it everywhere the page gets shared.
// "Lossless PNG to JPG" is kept because it is the phrase people search for.
const TITLE = "Free Conva Studio — Image Editor & Lossless PNG to JPG";
const DESCRIPTION =
  "A layered cover editor with book-title presets, magic eraser and background removal — plus batch PNG to JPG at quality 100 and 4:4:4 chroma. No upload.";

const URL = `${siteConfig.url}/tools/free-conva-studio`;

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  // Ordered by intent: the problem people actually search for first, the
  // capability terms after, brand last. Nobody searches the brand yet.
  keywords: [
    "png to jpg without losing quality",
    "convert png to jpg high quality",
    "lossless png to jpg converter",
    "batch png to jpg converter",
    "4:4:4 chroma jpeg encoder",
    "png to jpg no compression",
    "free online image converter no upload",
    "mozjpeg online encoder",
    "image to pdf 300 dpi",
    "kdp book cover size 6x9",
    "free book cover maker",
    "remove image background in browser",
    "content aware fill online free",
    "free conva studio",
  ],
  alternates: { canonical: "/tools/free-conva-studio" },
  openGraph: {
    type: "website",
    url: URL,
    title: TITLE,
    description: DESCRIPTION,
    siteName: siteConfig.name,
    locale: siteConfig.locale,
  },
  twitter: {
    card: "summary_large_image",
    title: TITLE,
    description: DESCRIPTION,
    site: siteConfig.twitterHandle,
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-snippet": -1,
      "max-image-preview": "large",
    },
  },
};

/**
 * Structured data.
 *
 * Everything is derived from components/tools/convaStudioContent.ts, which is
 * also what renders on screen — Google penalises FAQ and HowTo markup whose
 * content is not visible on the page, so the two must come from one source.
 */
function buildJsonLd() {
  return [
    {
      "@context": "https://schema.org",
      "@type": "SoftwareApplication",
      "@id": `${URL}#app`,
      name: CONVA_STUDIO_NAME,
      alternateName: "Conva Studio",
      url: URL,
      applicationCategory: "MultimediaApplication",
      applicationSubCategory: "Image converter and editor",
      operatingSystem: "Any — runs in a web browser",
      browserRequirements:
        "Requires a modern browser with JavaScript and WebAssembly enabled",
      description: CONVA_STUDIO_INTRO,
      isAccessibleForFree: true,
      permissions: "No account, no upload — runs entirely on the visitor's device",
      featureList: features.map((f) => f.title),
      offers: {
        "@type": "Offer",
        price: "0",
        priceCurrency: "USD",
        availability: "https://schema.org/InStock",
      },
      publisher: { "@id": `${siteConfig.url}/#organization` },
      inLanguage: "en",
    },
    {
      "@context": "https://schema.org",
      "@type": "HowTo",
      "@id": `${URL}#howto`,
      name: "How to convert PNG to JPG with no quality loss",
      description:
        "Convert PNG files to JPG at quality 100 with 4:4:4 chroma subsampling, in the browser, without uploading anything.",
      totalTime: "PT2M",
      supply: { "@type": "HowToSupply", name: "One or more PNG images" },
      tool: { "@type": "HowToTool", name: CONVA_STUDIO_NAME },
      step: steps.map((s, i) => ({
        "@type": "HowToStep",
        position: i + 1,
        name: s.title,
        text: s.body,
        url: `${URL}#step-${i + 1}`,
      })),
    },
    {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      "@id": `${URL}#faq`,
      mainEntity: faqs.map((f) => ({
        "@type": "Question",
        name: f.q,
        acceptedAnswer: { "@type": "Answer", text: f.a },
      })),
    },
    {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Home", item: siteConfig.url },
        {
          "@type": "ListItem",
          position: 2,
          name: "Tools",
          item: `${siteConfig.url}/tools`,
        },
        { "@type": "ListItem", position: 3, name: CONVA_STUDIO_NAME, item: URL },
      ],
    },
  ];
}

export default function FreeConvaStudioPage() {
  return (
    <>
      <JsonLd data={buildJsonLd()} />

      {/* The workspace is a client app inside a frame, so this is the page's
          single h1 and the only heading above the fold. It is visually hidden
          because the tool's own chrome starts immediately below it. */}
      <h1 className="sr-only">
        {CONVA_STUDIO_NAME} — {DESCRIPTION}
      </h1>

      <FreeConvaStudioFrame />
      <ConvaStudioGuide />
    </>
  );
}
