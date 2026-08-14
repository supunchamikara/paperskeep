import type { Metadata } from "next";
import Link from "next/link";
import JsonLd from "@/components/JsonLd";
import { siteConfig } from "@/lib/site";
// Types-only module: importing it here does not pull the tool's fonts or
// client bundle into the index page, and keeps the preset count honest.
import {
  CONVA_STUDIO_NAME,
  CONVA_STUDIO_TAGLINE,
} from "@/components/tools/convaStudioContent";
import { COVER_STYLES } from "./cover-designer/coverStyles";

const TITLE = "Tools — Free Browser-Based Tools";
const DESCRIPTION =
  "Free, browser-based tools from Paperskeep. Nothing to install, nothing uploaded — everything runs on your own machine.";

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  keywords: [
    "free online tools",
    "browser tools",
    "EPUB creator",
    "self-publishing tools",
    "no upload tools",
  ],
  alternates: { canonical: "/tools" },
  openGraph: {
    type: "website",
    url: `${siteConfig.url}/tools`,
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
  robots: { index: true, follow: true },
};

type Tool = {
  href: string;
  name: string;
  tagline: string;
  description: string;
  /** Tools with their own documentation page link to it from the card. */
  guideHref?: string;
};

const tools: Tool[] = [
  {
    href: "/tools/epub-studio",
    name: "EPUB Studio",
    tagline: "KDP-optimized EPUB creator",
    description:
      "Write or paste your novel in a light markup, watch a live Kindle-style preview, set metadata, styling and a cover, then export a valid EPUB 3 file. Runs entirely in your browser.",
    guideHref: "/tools/epub-studio/guide",
  },
  {
    href: "/tools/cover-designer",
    name: "Cover Designer",
    tagline: "Book cover maker — PNG & JPG",
    description: `Upload an image, set your title and author in professional cover typography — ${COVER_STYLES.length} genre styles, a library of book-cover typefaces, shadows, outlines and rules — then export a Kindle, print or audiobook cover as a PNG or JPG.`,
  },
  {
    href: "/tools/free-conva-studio",
    name: CONVA_STUDIO_NAME,
    tagline: CONVA_STUDIO_TAGLINE,
    description:
      "Convert PNG to JPG at quality 100 with 4:4:4 chroma — full colour resolution, no subsampling, and a real MozJPEG encoder instead of the browser's, which quietly halves colour detail. Batch-convert whole folders, or use the layered editor for covers, magic-eraser retouching and print-ready PDF.",
  },
];

function buildJsonLd() {
  const base = siteConfig.url;
  return [
    {
      "@context": "https://schema.org",
      "@type": "CollectionPage",
      name: TITLE,
      description: DESCRIPTION,
      url: `${base}/tools`,
      isPartOf: { "@id": `${base}/#organization` },
      mainEntity: {
        "@type": "ItemList",
        numberOfItems: tools.length,
        itemListElement: tools.map((tool, i) => ({
          "@type": "ListItem",
          position: i + 1,
          item: {
            "@type": "SoftwareApplication",
            name: tool.name,
            description: tool.description,
            url: `${base}${tool.href}`,
            applicationCategory: "UtilitiesApplication",
            operatingSystem: "Any — runs in a web browser",
            isAccessibleForFree: true,
            offers: {
              "@type": "Offer",
              price: "0",
              priceCurrency: "USD",
            },
          },
        })),
      },
    },
    {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Home", item: base },
        { "@type": "ListItem", position: 2, name: "Tools", item: `${base}/tools` },
      ],
    },
  ];
}

export default function ToolsPage() {
  return (
    <div className="mx-auto max-w-prose px-5 py-16 sm:px-8">
      <JsonLd data={buildJsonLd()} />
      <span className="inline-block rounded-pill bg-[color-mix(in_srgb,var(--accent)_12%,transparent)] px-3 py-1.5 font-heading text-[12px] font-semibold uppercase tracking-[0.05em] text-accent">
        Tools
      </span>

      <h1 className="mb-4 mt-5 text-balance font-heading text-[38px] font-extrabold leading-[1.12] tracking-[-0.02em] text-text">
        Small tools, built for the work.
      </h1>

      <p className="mb-10 text-[18px] leading-[1.7] text-muted">{DESCRIPTION}</p>

      <ul className="grid gap-5">
        {tools.map((tool) => (
          <li
            key={tool.href}
            className="rounded-card border border-border bg-surface p-6 shadow-token transition-theme"
          >
            <Link href={tool.href} className="block">
              <span className="font-heading text-[11.5px] font-semibold uppercase tracking-[0.07em] text-accent">
                {tool.tagline}
              </span>
              <h2 className="mb-2 mt-2 font-heading text-[24px] font-bold tracking-[-0.01em] text-text">
                {tool.name}
              </h2>
              <p className="text-[16px] leading-[1.65] text-muted">
                {tool.description}
              </p>
            </Link>

            <div className="mt-4 flex flex-wrap items-center gap-4 font-heading text-[14px] font-semibold">
              <Link href={tool.href} className="text-accent hover:text-accent-strong">
                Open {tool.name} →
              </Link>
              {tool.guideHref && (
                <Link
                  href={tool.guideHref}
                  className="text-muted underline underline-offset-[3px] hover:text-accent"
                >
                  Read the guide
                </Link>
              )}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
