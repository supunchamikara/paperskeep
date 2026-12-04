import GithubSlugger from "github-slugger";

export interface TocItem {
  id: string;
  text: string;
  level: 2 | 3;
}

/**
 * Pull an "On this page" table of contents from raw Markdown/MDX by scanning
 * for `##` and `###` headings (ignoring anything inside fenced code blocks).
 */
export function extractToc(content: string): TocItem[] {
  const items: TocItem[] = [];
  // Same slugger rehype-slug uses for the <h2>/<h3> ids, so anchors always match
  // (Sinhala and other non-Latin headings, and repeated headings, included).
  const slugger = new GithubSlugger();
  let inCode = false;

  for (const raw of content.split("\n")) {
    const line = raw.trimEnd();
    if (/^\s*```/.test(line)) {
      inCode = !inCode;
      continue;
    }
    if (inCode) continue;

    const match = /^(#{2,3})\s+(.+)$/.exec(line);
    if (!match) continue;

    const level = match[1].length as 2 | 3;
    const text = match[2].replace(/[*_`]/g, "").trim();
    items.push({ level, text, id: slugger.slug(text) });
  }

  return items;
}
