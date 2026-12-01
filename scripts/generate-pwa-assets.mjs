// Renders app icons and iPhone splash screens from assets/icon.svg.
// Run after changing the icon:  node scripts/generate-pwa-assets.mjs
// Needs Playwright's Chromium (pnpm exec playwright install chromium).
import { chromium } from "playwright";
import { readFile, mkdir } from "node:fs/promises";

const icon = await readFile(new URL("../assets/icon.svg", import.meta.url), "utf8");
const maskable = icon.replace("scale(26)", "scale(19)");

// iPhone portrait sizes: CSS width x height @ device pixel ratio
export const SPLASH = [
  [440, 956, 3], [430, 932, 3], [402, 874, 3], [393, 852, 3], [428, 926, 3],
  [390, 844, 3], [375, 812, 3], [414, 896, 3], [414, 896, 2], [414, 736, 3], [375, 667, 2],
];
const THEMES = { light: "#F7F8FB", dark: "#14151A" };

await mkdir(new URL("../public/icons/", import.meta.url), { recursive: true });
await mkdir(new URL("../public/splash/", import.meta.url), { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage();

async function shot(html, width, height, file, scale = 1) {
  await page.setViewportSize({ width, height });
  await page.setContent(`<html><body style="margin:0">${html}</body></html>`);
  await page.screenshot({ path: new URL(`../public/${file}`, import.meta.url).pathname, omitBackground: false, scale: "css" });
  void scale;
}

const svgAt = (svg, size) => svg.replace("<svg ", `<svg width="${size}" height="${size}" style="display:block" `);

for (const [size, name, svg] of [
  [512, "icons/icon-512.png", icon],
  [192, "icons/icon-192.png", icon],
  [180, "icons/apple-touch-icon.png", icon],
  [512, "icons/maskable-512.png", maskable],
  [32, "icons/favicon-32.png", icon],
]) {
  await shot(svgAt(svg, size), size, size, name);
}

for (const [w, h, dpr] of SPLASH) {
  for (const [theme, bg] of Object.entries(THEMES)) {
    const pw = w * dpr, ph = h * dpr, logo = Math.round(pw * 0.26);
    const rounded = icon.replace('<rect width="1024" height="1024"', '<rect width="1024" height="1024" rx="230"');
    await shot(
      `<div style="width:${pw}px;height:${ph}px;background:${bg};display:grid;place-items:center">${svgAt(rounded, logo)}</div>`,
      pw, ph, `splash/iphone-${pw}x${ph}-${theme}.png`,
    );
  }
}

await browser.close();
console.log("PWA assets written to public/icons and public/splash");
