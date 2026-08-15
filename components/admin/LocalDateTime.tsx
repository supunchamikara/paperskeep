"use client";

import { useEffect, useState } from "react";

/**
 * A timestamp rendered in the admin's own time zone.
 *
 * The server has no idea what zone that is, so it renders UTC first and the
 * browser swaps in local time on mount. Doing it in an effect (rather than
 * formatting locally during render) keeps the server and client output
 * identical on the first pass, which is what hydration checks.
 */
export default function LocalDateTime({
  iso,
  className,
}: {
  iso: string;
  className?: string;
}) {
  const format = (zone?: string) =>
    new Date(iso).toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      ...(zone ? { timeZone: zone, timeZoneName: "short" } : {}),
    });

  const [text, setText] = useState(() => format("UTC"));
  useEffect(() => setText(format()), [iso]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <time dateTime={iso} className={className}>
      {text}
    </time>
  );
}
