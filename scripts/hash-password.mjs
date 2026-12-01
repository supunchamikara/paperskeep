/**
 * Print an ADMIN_PASSWORD_HASH value for lib/auth.ts.
 *   node scripts/hash-password.mjs 'your-password'
 */
const password = process.argv[2];
if (!password) {
  console.error("Usage: node scripts/hash-password.mjs 'your-password'");
  process.exit(1);
}
const iterations = 210000;
const salt = crypto.getRandomValues(new Uint8Array(16));
const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256);
const b64 = (b) => Buffer.from(b).toString("base64url");
console.log(`pbkdf2:${iterations}:${b64(salt)}:${b64(bits)}`);
