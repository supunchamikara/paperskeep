// Self-check for lib/auth.ts:  node --experimental-strip-types scripts/auth.test.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";

process.env.ADMIN_EMAIL = "Admin@Example.com";
process.env.AUTH_SECRET = "x".repeat(40);
process.env.ADMIN_PASSWORD_HASH = execFileSync("node", ["scripts/hash-password.mjs", "s3cret pass"]).toString().trim();

const auth = await import("../lib/auth.ts");
assert.equal(await auth.checkCredentials("admin@example.com ", "s3cret pass"), true);
assert.equal(await auth.checkCredentials("admin@example.com", "wrong"), false);
assert.equal(await auth.checkCredentials("other@example.com", "s3cret pass"), false);

const token = await auth.createSessionToken();
assert.equal(await auth.verifySessionToken(token), true);
assert.equal(await auth.verifySessionToken(token.slice(0, -2) + "AA"), false); // tampered signature
assert.equal(await auth.verifySessionToken(`${Date.now() + 9e9}.${token.split(".")[1]}`), false); // extended expiry
assert.equal(await auth.verifySessionToken(`${Date.now() - 1}.x`), false); // expired
assert.equal(await auth.verifySessionToken(undefined), false);
process.env.AUTH_SECRET = "y".repeat(40);
assert.equal(await auth.verifySessionToken(token), false); // rotated secret logs everyone out
console.log("auth: all checks passed");
