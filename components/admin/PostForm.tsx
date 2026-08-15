"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useFormState, useFormStatus } from "react-dom";
import type { PostRow } from "@/lib/posts";
import type { ActionResult } from "@/app/admin/actions";
import { siteConfig } from "@/lib/site";
import {
  MAX_SCHEDULE_MONTHS,
  maxScheduleDate,
  toLocalInputValue,
  type Visibility,
} from "@/lib/schedule";
import MarkdownToolbar from "./MarkdownToolbar";

const CATEGORIES = siteConfig.categories;

type FormAction = (
  prev: ActionResult,
  formData: FormData
) => Promise<ActionResult>;

function slugify(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

function SubmitButton({ label }: { label: string }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className="rounded-[6px] bg-navy px-[26px] py-[13px] font-heading text-[15px] font-semibold text-white transition-transform hover:-translate-y-0.5 disabled:opacity-60"
    >
      {pending ? "Saving…" : label}
    </button>
  );
}

const VISIBILITY_OPTIONS: {
  value: Visibility;
  title: string;
  description: string;
}[] = [
  {
    value: "publish",
    title: "Publish now",
    description: "Live on the site as soon as you save.",
  },
  {
    value: "schedule",
    title: "Schedule",
    description: "Goes live on its own at the date and time you pick.",
  },
  {
    value: "draft",
    title: "Draft",
    description: "Stays here in the admin panel. Nobody else can see it.",
  },
];

/** A scheduled time, spelled out in the admin's own time zone. */
function formatLocal(iso: string): string {
  const when = new Date(iso);
  if (Number.isNaN(when.getTime())) return "";
  return when.toLocaleString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });
}

export default function PostForm({
  action,
  post,
  submitLabel,
  defaultVisibility = "publish",
}: {
  action: FormAction;
  post?: PostRow;
  submitLabel: string;
  /**
   * Which publishing option to start on. Computed by the (server) page that
   * renders the form, because it depends on the current time — deriving it
   * here would risk a server/client hydration mismatch.
   */
  defaultVisibility?: Visibility;
}) {
  const [state, formAction] = useFormState(action, {} as ActionResult);
  const [title, setTitle] = useState(post?.title ?? "");
  const [slug, setSlug] = useState(post?.slug ?? "");
  const [slugTouched, setSlugTouched] = useState(Boolean(post));
  const contentRef = useRef<HTMLTextAreaElement>(null);

  const [visibility, setVisibility] = useState<Visibility>(defaultVisibility);
  // The picker holds local wall-clock time; the hidden field carries the UTC
  // instant the action stores, converted here so the server never has to guess
  // which zone the admin meant.
  const [publishLocal, setPublishLocal] = useState("");
  const [publishIso, setPublishIso] = useState(
    defaultVisibility === "schedule" ? post?.publish_at ?? "" : ""
  );
  // Null until mounted: `min`/`max` and any local-time rendering depend on the
  // browser's clock and zone, so they must not be part of the server output.
  const [bounds, setBounds] = useState<{
    min: string;
    max: string;
    maxIso: string;
  } | null>(null);

  const [date, setDate] = useState(
    post?.date ?? new Date().toISOString().slice(0, 10)
  );
  const [dateTouched, setDateTouched] = useState(Boolean(post));

  useEffect(() => {
    const now = new Date();
    const latest = maxScheduleDate(now);
    setBounds({
      min: toLocalInputValue(now),
      max: toLocalInputValue(latest),
      maxIso: latest.toISOString(),
    });
    if (post?.publish_at)
      setPublishLocal(toLocalInputValue(new Date(post.publish_at)));
  }, [post?.publish_at]);

  /** Keep the picker, the submitted UTC value and the post date in step. */
  function applySchedule(local: string) {
    setPublishLocal(local);
    const when = new Date(local); // parsed as local time, exactly as typed
    setPublishIso(Number.isNaN(when.getTime()) ? "" : when.toISOString());
    // An untouched date field still says "today", which would date the article
    // days before it appears. Follow the schedule instead.
    if (!dateTouched && local) setDate(local.slice(0, 10));
  }

  function chooseVisibility(next: Visibility) {
    setVisibility(next);
    // First switch to Schedule: offer tomorrow morning rather than an empty
    // field the browser will reject on submit.
    if (next === "schedule" && !publishLocal) {
      const suggestion = new Date();
      suggestion.setDate(suggestion.getDate() + 1);
      suggestion.setHours(9, 0, 0, 0);
      applySchedule(toLocalInputValue(suggestion));
    }
  }

  const field =
    "w-full rounded-[6px] border border-border bg-surface px-3.5 py-2.5 font-body text-[15px] text-text outline-none transition-colors focus:border-accent";
  const label =
    "mb-1.5 block font-heading text-[13px] font-semibold text-text";
  const hint = "mt-1 font-body text-[12.5px] text-muted";

  return (
    <form action={formAction} className="flex flex-col gap-6">
      {state?.error && (
        <p
          role="alert"
          className="rounded-[6px] border border-red-300 bg-red-50 px-4 py-3 font-heading text-[14px] text-red-600 dark:bg-red-950/40"
        >
          {state.error}
        </p>
      )}

      <div className="grid gap-6 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <label htmlFor="title" className={label}>
            Title *
          </label>
          <input
            id="title"
            name="title"
            required
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              if (!slugTouched) setSlug(slugify(e.target.value));
            }}
            className={field}
          />
        </div>

        <div>
          <label htmlFor="slug" className={label}>
            Slug
          </label>
          <input
            id="slug"
            name="slug"
            value={slug}
            onChange={(e) => {
              setSlug(e.target.value);
              setSlugTouched(true);
            }}
            placeholder="auto-generated-from-title"
            className={field}
          />
          <p className={hint}>URL: /articles/{slug || "…"}</p>
        </div>

        <div>
          <label htmlFor="category" className={label}>
            Category
          </label>
          <select
            id="category"
            name="category"
            defaultValue={post?.category ?? "Technology"}
            className={field}
          >
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>

        <div className="sm:col-span-2">
          <label htmlFor="excerpt" className={label}>
            Excerpt
          </label>
          <textarea
            id="excerpt"
            name="excerpt"
            rows={2}
            defaultValue={post?.excerpt ?? ""}
            className={field}
          />
          <p className={hint}>
            Shown on cards and as the standout intro on the article page.
          </p>
        </div>

        <div>
          <label htmlFor="coverImage" className={label}>
            Cover image URL
          </label>
          <input
            id="coverImage"
            name="coverImage"
            type="url"
            defaultValue={post?.cover_image ?? ""}
            placeholder="https://…"
            className={field}
          />
        </div>

        <div>
          <label htmlFor="author" className={label}>
            Author
          </label>
          <input
            id="author"
            name="author"
            defaultValue={post?.author ?? ""}
            placeholder="Paperskeep"
            className={field}
          />
        </div>

        <div>
          <label htmlFor="date" className={label}>
            Date
          </label>
          <input
            id="date"
            name="date"
            type="date"
            value={date}
            onChange={(e) => {
              setDate(e.target.value);
              setDateTouched(true);
            }}
            className={field}
          />
          <p className={hint}>The date shown on the article.</p>
        </div>

        <div>
          <label htmlFor="tags" className={label}>
            Tags
          </label>
          <input
            id="tags"
            name="tags"
            defaultValue={post?.tags?.join(", ") ?? ""}
            placeholder="Edge, Performance, Web Platform"
            className={field}
          />
          <p className={hint}>Comma-separated.</p>
        </div>
      </div>

      <div>
        <label htmlFor="content" className={label}>
          Content (Markdown / MDX)
        </label>
        <MarkdownToolbar textareaRef={contentRef} />
        <textarea
          ref={contentRef}
          id="content"
          name="content"
          rows={20}
          defaultValue={post?.content ?? ""}
          placeholder={
            "Write your article in Markdown.\n\n## A heading\n\n> A pull-quote\n\nUse the ProductCard button above to drop in an affiliate card."
          }
          className={`${field} rounded-t-none font-mono text-[14px] leading-[1.7]`}
        />
        <p className={hint}>
          Supports Markdown + the <code>&lt;ProductCard /&gt;</code> component.
        </p>
      </div>

      <fieldset className="rounded-block border border-border bg-surface p-5">
        <legend className="px-1.5 font-heading text-[13px] font-semibold text-text">
          Publishing
        </legend>

        <div className="grid gap-3 sm:grid-cols-3">
          {VISIBILITY_OPTIONS.map((option) => (
            <label
              key={option.value}
              className={`flex cursor-pointer gap-2.5 rounded-[6px] border p-3 transition-colors ${
                visibility === option.value
                  ? "border-accent bg-[color-mix(in_srgb,var(--accent)_8%,transparent)]"
                  : "border-border hover:border-accent"
              }`}
            >
              <input
                type="radio"
                name="visibility"
                value={option.value}
                checked={visibility === option.value}
                onChange={() => chooseVisibility(option.value)}
                className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]"
              />
              <span>
                <span className="block font-heading text-[14px] font-semibold text-text">
                  {option.title}
                </span>
                <span className="mt-0.5 block font-body text-[12.5px] leading-snug text-muted">
                  {option.description}
                </span>
              </span>
            </label>
          ))}
        </div>

        {visibility === "schedule" && (
          <div className="mt-5 border-t border-border pt-5">
            <label htmlFor="publishAtLocal" className={label}>
              Go live on *
            </label>
            <input
              id="publishAtLocal"
              type="datetime-local"
              required
              value={publishLocal}
              min={bounds?.min}
              max={bounds?.max}
              onChange={(e) => applySchedule(e.target.value)}
              className={`${field} max-w-[280px]`}
            />
            {/* What the action actually reads: the same instant in UTC. */}
            <input type="hidden" name="publishAt" value={publishIso} />
            {bounds && (
              <p className={hint}>
                {publishIso ? (
                  <>
                    Publishes automatically on{" "}
                    <strong className="font-semibold text-text">
                      {formatLocal(publishIso)}
                    </strong>
                    , in your local time. Until then it stays hidden from the
                    site, the feeds and search.
                  </>
                ) : (
                  "Pick a date and time."
                )}
              </p>
            )}
            <p className={hint}>
              Up to {MAX_SCHEDULE_MONTHS} month ahead
              {bounds ? ` — latest ${formatLocal(bounds.maxIso)}` : ""}.
            </p>
          </div>
        )}

        <label className="mt-5 flex cursor-pointer items-center gap-2.5 border-t border-border pt-5 font-heading text-[14px] font-medium text-text">
          <input
            type="checkbox"
            name="featured"
            defaultChecked={post?.featured ?? false}
            className="h-4 w-4 accent-[var(--accent)]"
          />
          Featured (shows in the hero)
        </label>
      </fieldset>

      <div className="flex items-center gap-4 border-t border-border pt-6">
        <SubmitButton label={submitLabel} />
        <Link
          href="/admin"
          className="font-heading text-[14px] font-semibold text-muted hover:text-accent"
        >
          Cancel
        </Link>
      </div>
    </form>
  );
}
