/**
 * Single-admin auth, replacing Supabase Auth.
 *
 * The admin's credentials live in env vars (ADMIN_EMAIL, ADMIN_PASSWORD_HASH),
 * and a signed, expiring cookie marks the session. Web Crypto only, so the same
 * code runs in middleware (edge) and in server actions (node).
 *
 * ponytail: one admin account. Add a users table if you ever need several.
 *
 * Generate the hash with:  node scripts/hash-password.mjs 'your-password'
 */

export const SESSION_COOKIE = "pk_admin";
export const SESSION_MAX_AGE = 60 * 60 * 24 * 7; // 7 days, in seconds

const enc = new TextEncoder();

function b64url(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = "";
  bytes.forEach((b) => (s += String.fromCharCode(b)));
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromB64(s: string): Uint8Array {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

/** Constant-time comparison, so timing doesn't leak how much matched. */
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function hmac(data: string): Promise<string> {
  const secret = process.env.AUTH_SECRET;
  if (!secret || secret.length < 32) throw new Error("AUTH_SECRET must be set (32+ chars)");
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  return b64url(await crypto.subtle.sign("HMAC", key, enc.encode(data)));
}

/** A fresh session token: `<expiry ms>.<signature>`. */
export async function createSessionToken(): Promise<string> {
  const exp = Date.now() + SESSION_MAX_AGE * 1000;
  return `${exp}.${await hmac(`admin:${exp}`)}`;
}

/** True when the token is ours and not expired. Never throws. */
export async function verifySessionToken(token: string | undefined | null): Promise<boolean> {
  if (!token) return false;
  const [exp, sig] = token.split(".");
  if (!exp || !sig || !(Number(exp) > Date.now())) return false;
  try {
    return safeEqual(sig, await hmac(`admin:${exp}`));
  } catch {
    return false;
  }
}

/** Format: pbkdf2:<iterations>:<salt b64url>:<hash b64url> (no "$": Next.js expands it in .env files) */
async function pbkdf2(password: string, salt: Uint8Array, iterations: number) {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, [
    "deriveBits",
  ]);
  return b64url(
    await crypto.subtle.deriveBits(
      { name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations },
      key,
      256
    )
  );
}

/** Check an email + password against ADMIN_EMAIL / ADMIN_PASSWORD_HASH. */
export async function checkCredentials(email: string, password: string): Promise<boolean> {
  const adminEmail = (process.env.ADMIN_EMAIL ?? "").trim().toLowerCase();
  const stored = process.env.ADMIN_PASSWORD_HASH ?? "";
  const [scheme, iter, salt, hash] = stored.split(":");
  if (!adminEmail || scheme !== "pbkdf2" || !iter || !salt || !hash) return false;

  const candidate = await pbkdf2(password, fromB64(salt), Number(iter));
  // Evaluate both so a wrong email takes as long as a wrong password.
  const emailOk = safeEqual(email.trim().toLowerCase(), adminEmail);
  const passOk = safeEqual(candidate, hash);
  return emailOk && passOk;
}
