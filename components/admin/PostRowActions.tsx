"use client";

import Link from "next/link";
import { useTransition } from "react";
import { deletePost, toggleFeatured, togglePublish } from "@/app/admin/actions";

export default function PostRowActions({
  id,
  slug,
  title,
  published,
  featured,
  scheduled = false,
}: {
  id: string;
  slug: string;
  title: string;
  published: boolean;
  featured: boolean;
  /** Published, but still waiting for its `publish_at`. */
  scheduled?: boolean;
}) {
  const [pending, startTransition] = useTransition();

  return (
    <div className="flex items-center gap-2.5">
      <Link
        href={`/articles/${slug}`}
        target="_blank"
        className="font-heading text-[13px] font-semibold text-muted hover:text-accent"
      >
        View
      </Link>
      <Link
        href={`/admin/${id}/edit`}
        className="font-heading text-[13px] font-semibold text-accent hover:text-accent-strong"
      >
        Edit
      </Link>
      {/* A scheduled post is already `published`, so the single toggle would
          only offer to unpublish it — skipping the timer needs its own button. */}
      {scheduled && (
        <button
          type="button"
          disabled={pending}
          onClick={() => startTransition(() => togglePublish(id, true))}
          className="font-heading text-[13px] font-semibold text-muted hover:text-accent disabled:opacity-50"
        >
          Publish now
        </button>
      )}
      <button
        type="button"
        disabled={pending}
        onClick={() =>
          startTransition(() => togglePublish(id, !published))
        }
        className="font-heading text-[13px] font-semibold text-muted hover:text-accent disabled:opacity-50"
      >
        {published ? (scheduled ? "Cancel" : "Unpublish") : "Publish"}
      </button>
      <button
        type="button"
        disabled={pending}
        onClick={() => startTransition(() => toggleFeatured(id, !featured))}
        className={`font-heading text-[13px] font-semibold hover:text-accent disabled:opacity-50 ${
          featured ? "text-accent" : "text-muted"
        }`}
      >
        {featured ? "Unfeature" : "Feature"}
      </button>
      <button
        type="button"
        disabled={pending}
        onClick={() => {
          if (confirm(`Delete “${title}”? This cannot be undone.`)) {
            startTransition(() => deletePost(id));
          }
        }}
        className="font-heading text-[13px] font-semibold text-red-500 hover:text-red-600 disabled:opacity-50"
      >
        Delete
      </button>
    </div>
  );
}
