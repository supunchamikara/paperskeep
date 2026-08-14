import Link from "next/link";
import {
  CONVA_STUDIO_INTRO,
  CONVA_STUDIO_NAME,
  CONVA_STUDIO_PROMISE,
  faqs,
  features,
  formats,
  steps,
} from "./convaStudioContent";

/**
 * The prose that sits below the workspace on /tools/free-conva-studio.
 *
 * The tool itself is a client app inside an iframe: every word of it lives in
 * inputs, canvases and a cross-document frame, so a crawler reads nothing at
 * all. Without this section the page would be a URL with a title and no body,
 * which is not a page search engines can rank. It is also the answer to
 * "what does 4:4:4 actually mean" for a visitor who has not met the term.
 *
 * Every array rendered here also feeds the page's JSON-LD, so the structured
 * data and the visible copy cannot drift apart.
 */
export default function ConvaStudioGuide() {
  return (
    <div className="border-t border-border bg-bg">
      {/* Short top padding on purpose: the frame above stops PEEK pixels
          early, and this is what shows in that strip. Padded normally it
          would be blank space, which reads as the end of the page. */}
      <div className="mx-auto max-w-[880px] px-5 pb-16 pt-7 sm:px-8">
        {/* Visible trail mirroring the BreadcrumbList schema — it gives the
            page an exit upward and reinforces the hierarchy for crawlers. */}
        <nav aria-label="Breadcrumb" className="mb-6">
          <ol className="flex flex-wrap items-center gap-2 font-heading text-[13px] text-muted">
            <li>
              <Link href="/tools" className="hover:text-accent">
                Tools
              </Link>
            </li>
            <li aria-hidden="true">/</li>
            <li className="text-text">{CONVA_STUDIO_NAME}</li>
          </ol>
        </nav>

        <span className="inline-block rounded-pill bg-[color-mix(in_srgb,var(--accent)_12%,transparent)] px-3 py-1.5 font-heading text-[12px] font-semibold uppercase tracking-[0.05em] text-accent">
          Free browser tool
        </span>

        <h2 className="mb-5 mt-5 text-balance font-heading text-[32px] font-extrabold leading-[1.15] tracking-[-0.02em] text-text sm:text-[38px]">
          PNG to JPG without the quality loss you did not agree to
        </h2>

        <p className="mb-6 border-l-2 border-accent pl-4 text-[19px] font-medium leading-[1.6] text-text">
          {CONVA_STUDIO_PROMISE}
        </p>

        <p className="mb-14 text-[18px] leading-[1.75] text-muted">
          {CONVA_STUDIO_INTRO}
        </p>

        {/* Features */}
        <h2 className="mb-6 font-heading text-[24px] font-bold tracking-[-0.01em] text-text">
          What {CONVA_STUDIO_NAME} does
        </h2>

        <ul className="mb-14 grid gap-4 sm:grid-cols-2">
          {features.map((feature) => (
            <li
              key={feature.title}
              className="rounded-card border border-border bg-surface p-5 shadow-token transition-theme"
            >
              <h3 className="mb-2 font-heading text-[16px] font-bold tracking-[-0.01em] text-text">
                {feature.title}
              </h3>
              <p className="text-[15px] leading-[1.65] text-muted">{feature.body}</p>
            </li>
          ))}
        </ul>

        {/* How to */}
        <h2 className="mb-6 font-heading text-[24px] font-bold tracking-[-0.01em] text-text">
          How to convert PNG to JPG with no quality loss
        </h2>

        <ol className="mb-14 grid gap-5">
          {steps.map((step, i) => (
            <li key={step.title} className="flex gap-4">
              <span
                aria-hidden="true"
                className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[color-mix(in_srgb,var(--accent)_12%,transparent)] font-heading text-[14px] font-bold text-accent"
              >
                {i + 1}
              </span>
              <div>
                <h3 className="mb-1 font-heading text-[17px] font-bold tracking-[-0.01em] text-text">
                  {step.title}
                </h3>
                <p className="text-[16px] leading-[1.7] text-muted">{step.body}</p>
              </div>
            </li>
          ))}
        </ol>

        {/* Formats */}
        <h2 className="mb-6 font-heading text-[24px] font-bold tracking-[-0.01em] text-text">
          Which output format to pick
        </h2>

        {/* Wide content scrolls inside its own box; the page body never does. */}
        <div className="mb-14 overflow-x-auto rounded-card border border-border bg-surface shadow-token">
          <table className="w-full min-w-[640px] border-collapse text-left text-[15px]">
            <thead>
              <tr className="border-b border-border">
                {["Format", "Lossless?", "Transparency", "Best for"].map((h) => (
                  <th
                    key={h}
                    scope="col"
                    className="px-4 py-3 font-heading text-[13px] font-semibold uppercase tracking-[0.05em] text-accent"
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {formats.map((row) => (
                <tr key={row.format} className="border-b border-border last:border-0">
                  <th
                    scope="row"
                    className="px-4 py-3 font-heading font-bold text-text"
                  >
                    {row.format}
                  </th>
                  <td className="px-4 py-3 text-muted">{row.lossless}</td>
                  <td className="px-4 py-3 text-muted">{row.alpha}</td>
                  <td className="px-4 py-3 text-muted">{row.use}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* FAQ */}
        <h2 className="mb-6 font-heading text-[24px] font-bold tracking-[-0.01em] text-text">
          Frequently asked questions
        </h2>

        <div className="mb-14 grid gap-3">
          {faqs.map((faq) => (
            <details
              key={faq.q}
              className="group rounded-card border border-border bg-surface px-5 py-4 shadow-token transition-theme"
            >
              <summary className="cursor-pointer list-none font-heading text-[16px] font-semibold text-text marker:content-none">
                <h3 className="inline">{faq.q}</h3>
                <span
                  aria-hidden="true"
                  className="float-right ml-3 text-muted transition-transform group-open:rotate-45"
                >
                  +
                </span>
              </summary>
              <p className="mt-3 text-[15px] leading-[1.7] text-muted">{faq.a}</p>
            </details>
          ))}
        </div>

        {/* Related tools — internal links from a page that would otherwise be
            a dead end for both readers and crawlers. */}
        <h2 className="mb-6 font-heading text-[24px] font-bold tracking-[-0.01em] text-text">
          Other free tools
        </h2>

        <ul className="grid gap-4 sm:grid-cols-2">
          <li className="rounded-card border border-border bg-surface p-5 shadow-token transition-theme">
            <h3 className="mb-2 font-heading text-[16px] font-bold text-text">
              <Link href="/tools/cover-designer" className="hover:text-accent">
                Cover Designer
              </Link>
            </h3>
            <p className="text-[15px] leading-[1.65] text-muted">
              A simpler, guided book-cover maker — pick a genre style, set your
              title and author, export a PNG or JPG. Start here if you want a
              cover rather than a canvas.
            </p>
          </li>
          <li className="rounded-card border border-border bg-surface p-5 shadow-token transition-theme">
            <h3 className="mb-2 font-heading text-[16px] font-bold text-text">
              <Link href="/tools/epub-studio" className="hover:text-accent">
                EPUB Studio
              </Link>
            </h3>
            <p className="text-[15px] leading-[1.65] text-muted">
              Turn a manuscript into a KDP-ready EPUB 3 ebook — chapters, live
              Kindle-style preview, typography and a cover, exported straight
              from your browser.
            </p>
          </li>
        </ul>
      </div>
    </div>
  );
}
