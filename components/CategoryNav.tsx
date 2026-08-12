import Link from "next/link";
import { getUsedCategories } from "@/lib/posts";
import { slugifyTerm } from "@/lib/slug";

/**
 * Row of category pills linking to each category page, with the current one
 * highlighted. `active` is the category name (undefined = "All" active).
 *
 * Only categories with published posts get a pill: the rest are noindexed thin
 * pages, and linking them from every category and tag page pointed crawlers at
 * a few dozen dead ends.
 */
export default async function CategoryNav({ active }: { active?: string }) {
  const categories = await getUsedCategories();

  const base =
    "rounded-pill border px-4 py-2 font-heading text-[13px] font-semibold transition-theme";
  const activeCls = "border-accent bg-accent text-white";
  const idleCls =
    "border-border bg-surface text-muted hover:border-accent hover:text-accent";

  return (
    <nav
      aria-label="Browse categories"
      className="flex flex-wrap gap-2.5"
    >
      <Link
        href="/articles"
        className={`${base} ${active ? idleCls : activeCls}`}
      >
        All
      </Link>
      {categories.map((category) => {
        const isActive = category === active;
        return (
          <Link
            key={category}
            href={`/category/${slugifyTerm(category)}`}
            aria-current={isActive ? "page" : undefined}
            className={`${base} ${isActive ? activeCls : idleCls}`}
          >
            {category}
          </Link>
        );
      })}
    </nav>
  );
}
