import type { Metadata } from "next";
import localFont from "next/font/local";
import { siteConfig } from "@/lib/site";
import ThemeProvider from "@/components/ThemeProvider";
import Header from "@/components/Header";
import Footer from "@/components/Footer";
import Analytics from "@/components/Analytics";
// Aliased: the local Analytics above is our own /api/track beacon, this one
// reports to the Vercel Web Analytics dashboard. They run side by side.
import { Analytics as VercelAnalytics } from "@vercel/analytics/next";
import JsonLd from "@/components/JsonLd";
import "./globals.css";

// Sitewide structured data: helps search engines and AI assistants understand
// the publication, its logo/socials, and how to search it.
const siteJsonLd = [
  {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: siteConfig.name,
    url: siteConfig.url,
    description: siteConfig.description,
    inLanguage: "en",
    publisher: { "@id": `${siteConfig.url}/#organization` },
    potentialAction: {
      "@type": "SearchAction",
      target: {
        "@type": "EntryPoint",
        urlTemplate: `${siteConfig.url}/articles?tag={search_term_string}`,
      },
      "query-input": "required name=search_term_string",
    },
  },
  {
    "@context": "https://schema.org",
    "@type": "Organization",
    "@id": `${siteConfig.url}/#organization`,
    name: siteConfig.name,
    url: siteConfig.url,
    logo: {
      "@type": "ImageObject",
      url: `${siteConfig.url}/logo.png`,
    },
    description: siteConfig.description,
    sameAs: siteConfig.social.map((s) => s.href),
  },
];

const montserrat = localFont({
  src: [
    { path: "fonts/montserrat/montserrat-normal-0.woff2", weight: "500 800", style: "normal" },
  ],
  variable: "--font-montserrat",
  display: "swap"
});

const lora = localFont({
  src: [
    { path: "fonts/lora/lora-italic-0.woff2", weight: "400 600", style: "italic" },
    { path: "fonts/lora/lora-normal-1.woff2", weight: "400 600", style: "normal" },
  ],
  variable: "--font-lora",
  display: "swap"
});

export const metadata: Metadata = {
  metadataBase: new URL(siteConfig.url),
  title: {
    default: siteConfig.title,
    template: `%s · ${siteConfig.name}`,
  },
  description: siteConfig.description,
  applicationName: siteConfig.name,
  // The category list already covers the topical terms; repeating them here
  // only produced duplicates ("technology" twice) with nothing to gain.
  keywords: ["blog", "magazine", "long-form", ...siteConfig.categories],
  authors: [{ name: siteConfig.name, url: siteConfig.url }],
  creator: siteConfig.name,
  publisher: siteConfig.name,
  // The publication is no longer single-desk; "magazine" is the honest label.
  category: "magazine",
  openGraph: {
    type: "website",
    locale: siteConfig.locale,
    url: siteConfig.url,
    title: siteConfig.title,
    description: siteConfig.description,
    siteName: siteConfig.name,
    // og image is provided by app/opengraph-image.tsx (branded, generated)
  },
  twitter: {
    card: "summary_large_image",
    title: siteConfig.title,
    description: siteConfig.description,
    site: siteConfig.twitterHandle,
    creator: siteConfig.twitterHandle,
  },
  alternates: {
    canonical: "/",
    types: {
      "application/rss+xml": [{ url: "/rss.xml", title: `${siteConfig.name} RSS Feed` }],
    },
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-image-preview": "large",
      "max-snippet": -1,
      "max-video-preview": -1,
    },
  },
  icons: {
    // Lightweight SVG for the browser tab + Google; PNG kept as a raster
    // fallback. The on-site logo still uses /logo.png (unchanged).
    icon: [
      { url: "/icon.svg", type: "image/svg+xml" },
      { url: "/logo.png", type: "image/png" },
    ],
    shortcut: ["/icon.svg"],
    apple: [{ url: "/logo.png" }],
  },
  verification: {
    google: "UABtlRZFY9OsOHtthcqhGcYv6jWX2OwPoZqAimranHk",
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${montserrat.variable} ${lora.variable}`}
    >
      <body className="min-h-screen">
        <JsonLd data={siteJsonLd} />
        {/* next-themes injects the theme class before paint → no flash. */}
        <ThemeProvider>
          <a
            href="#main"
            className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-[100] focus:rounded-md focus:bg-accent focus:px-4 focus:py-2 focus:font-heading focus:text-white"
          >
            Skip to content
          </a>
          <Header />
          <main id="main">{children}</main>
          <Footer />
          <Analytics />
          <VercelAnalytics />
        </ThemeProvider>
      </body>
    </html>
  );
}
