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

// Maskable: background (bg rect + glow circle) stays full-bleed; only the
// foreground (disc onward) is scaled to 80% around the centre, so no seam.
const FG_START = '<circle cx="256" cy="256" r="164" fill="url(#body)"/>';
if (!svg.includes(FG_START)) throw new Error("icon.svg foreground marker not found");
const maskableSvg = svg
  .replace(FG_START, `<g transform="translate(256 256) scale(0.8) translate(-256 -256)">${FG_START}`)
  .replace("</svg>", "</g></svg>");
const maskableUri = "data:image/svg+xml;base64," + Buffer.from(maskableSvg).toString("base64");

const page_for = (size, uri) =>
  `<!doctype html><html><body style="margin:0"><img src="${uri}" style="width:${size}px;height:${size}px;display:block"></body></html>`;

const jobs = [
  ["icon-192.png", 192, svgUri],
  ["icon-512.png", 512, svgUri],
  ["apple-touch-icon.png", 180, svgUri],
  ["icon-maskable-512.png", 512, maskableUri],
  ["favicon-32.png", 32, svgUri],
];

const browser = await chromium.launch();
try {
  for (const [name, size, uri] of jobs) {
    const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
    await page.setContent(page_for(size, uri));
    await page.waitForFunction(() => document.images[0].complete);
    await page.screenshot({ path: path.join(pub, name), clip: { x: 0, y: 0, width: size, height: size }, omitBackground: false });
    await page.close();
    console.log("wrote", name, `${size}x${size}`);
  }
} finally {
  await browser.close();
}
