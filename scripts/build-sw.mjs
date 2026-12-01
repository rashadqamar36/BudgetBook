// Builds the service worker after `next build` has written the static site to out/.
// 1. bundle src/sw/sw.ts with esbuild
// 2. inject the precache manifest: every HTML page, script, style and icon in out/
import { build } from "esbuild";
import { injectManifest } from "@serwist/build";

const outDir = "out";
const swDest = `${outDir}/sw.js`;

await build({
  entryPoints: ["src/sw/sw.ts"],
  bundle: true,
  format: "iife",
  target: "es2020",
  minify: true,
  outfile: swDest,
  define: { "process.env.NODE_ENV": '"production"' },
});

const { count, size, warnings } = await injectManifest({
  swSrc: swDest,
  swDest,
  globDirectory: outDir,
  globPatterns: ["**/*.{html,js,css,png,svg,ico,woff2,webmanifest,json,txt}"],
  globIgnores: ["sw.js", "splash/**", "**/*.map"],
  // Next.js hashes files under _next/static; their names change when content does.
  dontCacheBustURLsMatching: /^_next\/static\//,
  maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
});

for (const w of warnings) console.warn("[sw]", w);
console.log(`[sw] precached ${count} files, ${(size / 1024).toFixed(0)} KB`);
