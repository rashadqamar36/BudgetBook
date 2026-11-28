// Fails if a real secret key is anywhere in the source or the built app.
// Looks for key values, not words: libraries (and our own guard) mention
// "sb_secret_" and "service_role" in code that refuses such keys.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const ROOTS = process.argv.slice(2).length ? process.argv.slice(2) : ["src", "out"];
const SECRET_KEY = /sb_secret_[A-Za-z0-9_-]{16,}/;
const JWT = /eyJ[A-Za-z0-9_-]{8,}\.(eyJ[A-Za-z0-9_-]{8,})\.[A-Za-z0-9_-]{8,}/g;

function* files(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* files(path);
    else if (/\.(m?[jt]sx?|json|html|txt|css)$/.test(name)) yield path;
  }
}

const problems = [];
for (const root of ROOTS) {
  for (const file of files(root)) {
    const text = readFileSync(file, "utf8");
    if (SECRET_KEY.test(text)) problems.push(`${file}: secret API key`);
    for (const [, payload] of text.matchAll(JWT)) {
      try {
        const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
        if (claims.role && claims.role !== "anon" && claims.role !== "authenticated") problems.push(`${file}: JWT with role ${claims.role}`);
      } catch {
        /* not a JWT */
      }
    }
  }
}

if (problems.length) {
  console.error("Secret keys found. Only the publishable key may reach the browser:\n" + problems.join("\n"));
  process.exit(1);
}
console.log(`No secret keys in ${ROOTS.join(", ")}.`);
