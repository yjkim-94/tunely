// Dev-only: capture screenshots of the built app (out/) with mocked /api and seeded IndexedDB.
//   npm run build && node scripts/shots.mjs [outDir]
// Phone shots (390x844 @2x, light + dark) go to outDir (default /tmp/tunely-shots);
// the five README images are also written to docs/screenshots/.
// Needs Playwright with a Chromium (PLAYWRIGHT_BROWSERS_PATH or `npx playwright install chromium`).
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { createRequire } from "node:module";
import { execSync } from "node:child_process";

const require = createRequire(import.meta.url);
function loadPlaywright() {
  try {
    return require("playwright");
  } catch {
    const g = execSync("npm root -g").toString().trim();
    return createRequire(path.join(g, "/"))("playwright");
  }
}
const { chromium } = loadPlaywright();

const PORT = 4177;
const ORIGIN = `http://localhost:${PORT}`;
const root = path.resolve("out");
const outDir = path.resolve(process.argv[2] || "/tmp/tunely-shots");
const readme = path.resolve("docs/screenshots");
fs.mkdirSync(outDir, { recursive: true });
fs.mkdirSync(readme, { recursive: true });

// ---------- static server for out/ ----------
const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webmanifest": "application/manifest+json",
};
const server = http.createServer((req, res) => {
  const url = new URL(req.url, ORIGIN);
  let file = path.join(root, decodeURIComponent(url.pathname));
  if (!file.startsWith(root)) return res.writeHead(403).end();
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory())
    file = path.join(file.endsWith(".html") ? "" : root, "index.html");
  res.setHeader(
    "Content-Type",
    types[path.extname(file)] || "application/octet-stream",
  );
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(PORT, r));

// ---------- mock data ----------
const COVER_COLORS = [
  ["#22305a", "navy"],
  ["#fff3b0", "pale yellow"],
  ["#808080", "grey"],
  ["#0f3d3e", "teal"],
  ["#b3261e", "red"],
  ["#e8a0bf", "pink"],
  ["#2e7d32", "green"],
  ["#f2f2f0", "near white"],
];
const SONGS = [
  ["밤편지", "아이유", 253],
  ["Spring Day", "BTS", 274],
  ["너의 의미", "산울림", 218],
  ["Blueming", "IU", 217],
  ["Dynamite", "BTS", 199],
  ["취중진담", "김동률", 261],
  ["Hype Boy", "NewJeans", 179],
  ["좋은 날", "아이유", 233],
];
const jobs = [
  {
    id: "j1",
    video_id: "aaaaaaaaaa1",
    title: "Super Shy",
    artist: "NewJeans",
    duration: 156,
    status: "processing",
    progress: 46,
    stage: "변환 중",
  },
  {
    id: "j2",
    video_id: "aaaaaaaaaa2",
    title: "Ditto",
    artist: "NewJeans",
    duration: 187,
    status: "queued",
  },
  {
    id: "j3",
    video_id: "aaaaaaaaaa3",
    title: "존재하지 않는 영상",
    artist: "알 수 없음",
    duration: 0,
    status: "failed",
    error: "영상을 가져오지 못했어요. 주소를 확인해 주세요.",
  },
];
const results = Array.from({ length: 8 }, (_, i) => ({
  id: `bbbbbbbbbb${i}`,
  title: [
    "봄날 라이브 클립",
    "Lo-fi 공부할 때 듣는 음악",
    "새벽 감성 플레이리스트",
    "Official MV",
    "Piano cover",
    "비 오는 날 재즈",
    "Acoustic session",
    "한 시간 연속 재생",
  ][i],
  artist: [
    "채널 이름",
    "Lofi Girl",
    "Dreamy",
    "Label Official",
    "Pianist",
    "Jazz Cafe",
    "Studio Live",
    "Mix Channel",
  ][i],
  duration: 120 + i * 47,
  thumbnail: `${ORIGIN}/__mock/thumb/${i}.svg`,
  url: `https://www.youtube.com/watch?v=bbbbbbbbbb${i}`,
  views: [1200000, 53000, 840, 9800000, 22000, 410000, 7700, 130000][i],
  published: Math.floor(Date.now() / 1000) - (i + 1) * 86400 * 9,
}));

async function mockApi(ctx, { loggedIn }) {
  await ctx.route("**/__mock/thumb/*.svg", (route) => {
    const n = Number(
      route
        .request()
        .url()
        .match(/(\d+)\.svg/)[1],
    );
    const c = COVER_COLORS[n % COVER_COLORS.length][0];
    route.fulfill({
      contentType: "image/svg+xml",
      body: `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" fill="${c}"/><circle cx="160" cy="100" r="48" fill="rgba(255,255,255,.28)"/></svg>`,
    });
  });
  await ctx.route("**/api/**", (route) => {
    const p = new URL(route.request().url()).pathname.replace(/^\/api\//, "");
    const json = (body, status = 200) =>
      route.fulfill({
        status,
        contentType: "application/json",
        body: JSON.stringify(body),
      });
    if (p === "auth/session")
      return loggedIn
        ? json({ expires: Math.floor(Date.now() / 1000) + 20 * 86400 })
        : json({ detail: "로그인이 필요합니다." }, 401);
    if (p === "jobs") return json({ jobs, agent: { online: true } });
    if (p === "search") return json(results);
    if (p === "library") return json({ tracks: [], playlists: [] });
    if (p === "devices")
      return json({
        devices: [
          {
            id: "AAAAAAAAAAAAAAAAAAAAAA",
            name: "iPhone",
            tracks: 8,
            playlists: 2,
            last_seen: new Date().toISOString(),
            current: true,
          },
          {
            id: "BBBBBBBBBBBBBBBBBBBBBB",
            name: "iPad",
            tracks: 120,
            playlists: 5,
            last_seen: new Date(Date.now() - 2 * 86400000).toISOString(),
            current: false,
          },
          {
            id: "legacy",
            name: "",
            tracks: 42,
            playlists: 1,
            last_seen: null,
            current: false,
          },
        ],
      });
    if (p === "devices/me") return json({ ok: true });
    if (p === "devices/adopt")
      return json({ id: "BBBBBBBBBBBBBBBBBBBBBB", name: "iPad" });
    if (p === "health") return json({ ok: true });
    return json({ ok: true });
  });
}

// ---------- seeding (runs in the page) ----------
async function seed(page) {
  await page.waitForFunction(
    async () =>
      (await indexedDB.databases()).some(
        (d) => d.name === "soriham" && d.version >= 40,
      ),
    null,
    { timeout: 15000 },
  );
  await page.waitForTimeout(500);
  await page.evaluate(
    async ({ covers, songs }) => {
      // Blobs are made BEFORE the transaction opens: awaiting inside would auto-commit it.
      const art = [];
      for (const [color] of covers) {
        const c = new OffscreenCanvas(240, 240);
        const g = c.getContext("2d");
        g.fillStyle = color;
        g.fillRect(0, 0, 240, 240);
        g.fillStyle = "rgba(0,0,0,.12)";
        g.beginPath();
        g.arc(120, 120, 70, 0, Math.PI * 2);
        g.fill();
        art.push(await c.convertToBlob({ type: "image/png" }));
      }
      const wav = (sec) => {
        const rate = 8000,
          n = rate * sec,
          b = new DataView(new ArrayBuffer(44 + n));
        const w = (o, s) =>
          [...s].forEach((ch, i) => b.setUint8(o + i, ch.charCodeAt(0)));
        w(0, "RIFF");
        b.setUint32(4, 36 + n, true);
        w(8, "WAVEfmt ");
        b.setUint32(16, 16, true);
        b.setUint16(20, 1, true);
        b.setUint16(22, 1, true);
        b.setUint32(24, rate, true);
        b.setUint32(28, rate, true);
        b.setUint16(32, 1, true);
        b.setUint16(34, 8, true);
        w(36, "data");
        b.setUint32(40, n, true);
        for (let i = 0; i < n; i++) b.setUint8(44 + i, 128);
        return new Blob([b.buffer], { type: "audio/wav" });
      };
      const rows = songs.map(([title, artist, duration], i) => {
        const audio = wav(duration);
        return {
          id: `seed00000${i}`.slice(0, 11).padEnd(11, "x"),
          title,
          artist,
          duration,
          art: art[i % art.length],
          audio,
          size: audio.size,
          codec: "aac",
          added: Date.now() - i * 86400000,
          ...(i === 2 ? { trim: { start: 12, end: 12 + 118 } } : {}),
        };
      });
      const db = await new Promise((res, rej) => {
        const r = indexedDB.open("soriham");
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      await new Promise((res, rej) => {
        const tx = db.transaction(
          ["tracks", "meta", "playlists", "settings"],
          "readwrite",
        );
        for (const t of rows) {
          tx.objectStore("tracks").put(t);
          const { audio, ...m } = t;
          tx.objectStore("meta").put({ ...m, size: audio.size });
        }
        tx.objectStore("playlists").put({
          id: "pl1",
          name: "출근길",
          tracks: rows.slice(0, 4).map((r) => r.id),
        });
        tx.objectStore("playlists").put({
          id: "pl2",
          name: "잠들기 전에",
          tracks: rows.slice(3, 8).map((r) => r.id),
        });
        tx.oncomplete = res;
        tx.onerror = () => rej(tx.error);
      });
      db.close();
    },
    { covers: COVER_COLORS, songs: SONGS },
  );
}

// ---------- capture ----------
const browser = await chromium.launch({
  args: ["--autoplay-policy=no-user-gesture-required"],
});
const shot = async (page, name, extra) => {
  await page.waitForTimeout(450);
  const file = path.join(outDir, name + ".png");
  await page.screenshot({ path: file });
  for (const to of extra ?? []) fs.copyFileSync(file, path.join(readme, to));
  console.log("wrote", file);
};
const mobile = {
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
};

async function open(theme, opts) {
  const ctx = await browser.newContext({
    ...opts.device,
    colorScheme: theme,
    serviceWorkers: "block",
    reducedMotion: "reduce",
  });
  // The name sheet opens on first launch; the regular shots start from a named device.
  if (opts.named !== false)
    await ctx.addInitScript(() =>
      localStorage.setItem("tunely-device-name", "iPhone"),
    );
  await mockApi(ctx, { loggedIn: opts.loggedIn !== false });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.log("pageerror:", e.message));
  await page.goto(ORIGIN);
  if (opts.loggedIn !== false) {
    await seed(page);
    await page.reload();
  }
  return page;
}
const tab = (page, label) =>
  page.locator(".mobile-nav button", { hasText: label }).click();

for (const theme of ["light", "dark"]) {
  const L = theme === "light";
  const page = await open(theme, { device: mobile });
  await page.locator(".track-row").first().waitFor();
  await shot(page, `${theme}-01-list`);
  await page.getByRole("button", { name: "앨범", exact: true }).click();
  await shot(page, `${theme}-02-grid`);
  await page.getByRole("button", { name: "곡", exact: true }).click();
  await tab(page, "찾기");
  await page.getByLabel("YouTube 검색어 또는 URL").fill("봄날");
  await page.keyboard.press("Enter");
  await page.locator(".result-card").first().waitFor();
  await shot(page, `${theme}-03-search`, L ? ["search.png"] : []);
  await tab(page, "목록");
  await shot(page, `${theme}-04-playlists`);
  await tab(page, "설정");
  await shot(page, `${theme}-05-settings`, L ? ["customize.png"] : []);
  await page.locator(".queue-panel").scrollIntoViewIfNeeded();
  await page.evaluate(() =>
    document.querySelector(".queue-panel")?.scrollIntoView({ block: "start" }),
  );
  await shot(page, `${theme}-06-queue`, L ? ["queue.png"] : []);
  await tab(page, "보관함");
  await page.locator(".track-row .track-main").first().click();
  await page.locator('[aria-label="전체 플레이어 열기"]').waitFor();
  await page.evaluate(() => scrollTo(0, 0));
  await shot(page, `${theme}-07-mini`, L ? ["library.png"] : []);
  await page.locator('[aria-label="전체 플레이어 열기"]').click();
  await page.locator(".full-player").waitFor();
  await shot(page, `${theme}-08-full-player`, L ? ["player.png"] : []);
  await page.getByRole("button", { name: "재생목록에 추가" }).click();
  await page.locator(".list-choice", { hasText: "출근길" }).click();
  await page
    .locator(".toast")
    .waitFor({ timeout: 4000 })
    .catch(() => console.log("no toast appeared"));
  await shot(page, `${theme}-09-full-player-toast`);
  await page.context().close();

  const login = await open(theme, { device: mobile, loggedIn: false });
  await login.waitForSelector("input[type=password]");
  await shot(login, `${theme}-10-login`);
  await login.context().close();

  const d = await open(theme, {
    device: { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 },
  });
  await d.locator(".track-row .track-main").first().waitFor();
  await d.locator(".track-row .track-main").nth(1).click();
  await d.waitForTimeout(600);
  await shot(d, `${theme}-11-desktop`);
  await d.context().close();
}
await browser.close();
server.close();
