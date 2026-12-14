// Renders public/icon.svg into the PNG icons. Re-runnable: node scripts/icons.mjs
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { execSync } from "node:child_process";

const require = createRequire(import.meta.url);
function loadPlaywright() {
  try {
    return require("playwright");
  } catch {
    const globalRoot = execSync("npm root -g").toString().trim();
    return require(path.join(globalRoot, "playwright"));
  }
}
const { chromium } = loadPlaywright();

const pub = path.resolve(import.meta.dirname, "..", "public");
const svg = fs.readFileSync(path.join(pub, "icon.svg"), "utf8");
const svgUri = "data:image/svg+xml;base64," + Buffer.from(svg).toString("base64");
const BG = "#111113";

const page_for = (size, scale) =>
  `<!doctype html><html><body style="margin:0;background:${BG}">
<div style="width:${size}px;height:${size}px;display:flex;align-items:center;justify-content:center;background:${BG}">
<img src="${svgUri}" style="width:${size * scale}px;height:${size * scale}px;display:block"></div></body></html>`;

const jobs = [
  ["icon-192.png", 192, 1],
  ["icon-512.png", 512, 1],
  ["apple-touch-icon.png", 180, 1],
  ["icon-maskable-512.png", 512, 0.8],
  ["favicon-32.png", 32, 1],
];

const browser = await chromium.launch();
try {
  for (const [name, size, scale] of jobs) {
    const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
    await page.setContent(page_for(size, scale));
    await page.waitForFunction(() => document.images[0].complete);
    await page.screenshot({ path: path.join(pub, name), clip: { x: 0, y: 0, width: size, height: size }, omitBackground: false });
    await page.close();
    console.log("wrote", name, `${size}x${size}`);
  }
} finally {
  await browser.close();
}
