"use client";

import { useFormState, useFormStatus } from "react-dom";
import { useSearchParams } from "next/navigation";
import { signIn, type ActionResult } from "../actions";

function SubmitButton() {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className="rounded-[6px] bg-navy px-[26px] py-[13px] font-heading text-[15px] font-semibold text-white transition-transform hover:-translate-y-0.5 disabled:opacity-60"
    >
      {pending ? "Signing in…" : "Sign in"}
    </button>
  );
}

export default function LoginForm() {
  const params = useSearchParams();
  const [state, formAction] = useFormState(signIn, {} as ActionResult);
  const error = state.error;

  const field =
    "w-full rounded-[6px] border border-border bg-surface px-3.5 py-3 font-body text-[15px] text-text outline-none transition-colors focus:border-accent";
  const label = "mb-1.5 block font-heading text-[13px] font-semibold text-text";

  return (
    <form action={formAction} className="flex flex-col gap-5">
      <input
        type="hidden"
        name="redirectedFrom"
        value={params.get("redirectedFrom") ?? "/admin"}
      />
      <div>
        <label htmlFor="email" className={label}>
          Email
        </label>
        <input
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          required
          className={field}
        />
      </div>
      <div>
        <label htmlFor="password" className={label}>
          Password
        </label>
        <input
          id="password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          className={field}
        />
      </div>

      {error && (
        <p role="alert" className="font-heading text-[14px] text-red-500">
          {error}
        </p>
      )}

      <SubmitButton />
    </form>
  );
}
