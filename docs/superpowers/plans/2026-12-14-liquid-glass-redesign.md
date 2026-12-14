# Liquid Glass Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the paper-notebook look with a neutral UI whose player surfaces take the current song's cover colour, with liquid-glass material only on the floating controls, and fix the usability issues from the design review.

**Architecture:** Tokens and glass material live in CSS custom properties; the 2,700-line `app/globals.css` is split into per-area files so screen tasks can run in parallel. Cover colour is a pure function (`app/lib/tint.ts`, unit-tested) fed by a small canvas sampler (`app/tint.ts`) and cached on the `meta` record. The 꾸미기 settings shrink to theme only.

**Tech Stack:** Next 16 static export, React 19, Dexie (IndexedDB), lucide-react, plain CSS, `node --test` for unit tests, Playwright (preinstalled Chromium) for screenshots.

**Spec:** `docs/superpowers/specs/2026-12-14-liquid-glass-redesign-design.md` (mockup copy in `docs/superpowers/specs/assets/`). Read both before any task.

## Global Constraints

- Read `AGENTS.md`; Next APIs per `node_modules/next/dist/docs/`. After Task 1, every UI change follows the new `DESIGN.md`; values not in it are added to it first.
- No colour literals in TSX (`#hex`, `rgb()`), only CSS variables — except `app/lib/tint.ts` (computes colours) and the icon SVG source.
- Mutable per-song values go to `db.meta` only, never `db.tracks` (iOS rewrites the audio Blob on any `tracks` write — `app/db.ts` comment).
- Glass only on: bottom tab bar, mini player (and desktop bottom player bar), full-player control panel, the small buttons on the full player. Nowhere else.
- Text contrast ≥ 4.5:1 (body), ≥ 3:1 for icons/large bold. Glass surfaces carrying text: light glass background alpha ≥ 0.6.
- Body font: `-apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", system-ui, sans-serif`. No web-font downloads.
- Icons: lucide-react only.
- `prefers-reduced-transparency: reduce` → glass becomes opaque; `prefers-reduced-motion: reduce` → no movement animation.
- Touch targets ≥ 44×44px; no text under 11px; page never scrolls sideways.
- Existing IndexedDB data and the `tunely-look` localStorage key must keep loading without errors.
- Commit messages end with the two attribution lines given in the session (`Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` / `Claude-Session: …`).

## Review Focus

1. **Old 꾸미기 values in localStorage** (`{"theme":"night","accent":"tomato","font":"jua","icons":"hand"}`) → app opens in the dark theme, no error, no font request. Test in Task 2.
2. **Near-white, near-black or grey covers** → tint still meets contrast or falls back to the default; never white text on a pale background. Tests in Task 3.
3. **Cross-origin thumbnail (canvas tainted, `getImageData` throws) or broken image** → default colour, no crash, no retry loop on every render. Test of the pure fallback in Task 3; sampler wraps in try/catch and caches a `null` result for the session (Task 3).
4. **Tint saved while a song is playing** → playback does not stop (write goes to `meta`, never `tracks`). Checked in Task 3 review and Task 9 manual check.
5. **Toast while the full player is open** → toast does not cover the play controls or speed/timer buttons. Checked by screenshot in Task 6.

---

## Shared names (all tasks)

**CSS tokens (defined in Task 1, `app/styles/tokens.css`):**

| token | light (`:root`, `[data-theme=day]`) | dark (`[data-theme=night]`, auto+dark) |
|---|---|---|
| `--bg` | `#f4f4f2` | `#0f0f10` |
| `--surface` | `#ffffff` | `#1b1b1d` |
| `--surface-2` | `#ebebe7` | `#26262a` |
| `--text` | `#151515` | `#f2f2f0` |
| `--text-2` | `#5c5c57` | `#a6a6a0` |
| `--line-color` (1px dividers) | `#e2e2dd` | `#2c2c30` |
| `--ink` (UI point fill) | `#151515` | `#f2f2f0` |
| `--ink-on` (text on `--ink`) | `#ffffff` | `#111111` |
| `--danger` / `--success` / `--warning` | `#b42318` / `#2f6b3f` / `#7f5200` | `#ff8f80` / `#7fd18b` / `#f2b84b` |
| `--cover` / `--cover-ink` / `--cover-ink-2` / `--cover-accent` | default `#2f3136` / `#ffffff` / `#d6d6d6` / `#ffffff` (set inline per song) | same |
| `--r-sm` / `--r-md` / `--r-lg` / `--r-pill` | `10px` / `14px` / `20px` / `999px` | same |
| `--shadow-float` | `0 12px 32px rgba(10,14,30,.22), 0 2px 6px rgba(10,14,30,.12)` | `0 12px 32px rgba(0,0,0,.5), 0 2px 6px rgba(0,0,0,.4)` |
| `--font-body` | system stack above | same |

Keep the existing `--space-*`, `--text-*` size tokens and `--dur-*`/`--ease` motion tokens; delete every paper token (`--desk`, `--paper*`, `--rule`, `--margin`, `--tape`, `--polaroid`, `--lamp`, `--tab-*`, `--accent*`, `--font-title`, `--title-scale`, `--line*` 2px outlines, `--shadow-sm/md/lg` offset shadows). Task 1 adds temporary aliases from old names to new ones so screens still render until each screen task removes its uses; Task 9 deletes the aliases.

**Glass classes (Task 1, `app/styles/glass.css`):** `.glass` (base: blur 12px + saturate 190%, `--shadow-float`, `overflow:hidden`, `position:relative`) + one of `.glass-light`, `.glass-tint` (uses `--cover`), `.glass-dark`, `.glass-clear`; child `<span class="glass-rim" aria-hidden>` draws rim light and sheen. Refraction: `backdrop-filter: url(#tunely-refract) blur(2.5px) saturate(190%)` inside `@supports not (-webkit-hyphens: none)`. In dark theme `.glass-light` becomes dark glass with light text. Values start from `docs/superpowers/specs/assets/2026-12-14-glass-mockup.dc.html`.

**TS interfaces:**
- `type Tint = { bg: string; ink: string; ink2: string; accent: string }` — `app/lib/tint.ts`
- `Meta.tint?: Tint | null` — `app/db.ts` (`null` = tried, no usable colour)
- `useTint(track?: Pick<Meta, "id" | "art" | "thumbnail" | "tint">): Tint` — `app/tint.ts`, returns `DEFAULT_TINT` until known
- `tintStyle(t: Tint): React.CSSProperties` — `app/tint.ts`, returns `{ "--cover": t.bg, "--cover-ink": t.ink, "--cover-ink-2": t.ink2, "--cover-accent": t.accent }`
- `type Look = { theme: "auto" | "day" | "night" }`, `validLook(raw: unknown): Look` — `app/look-config.ts`
- Setting key `"library-view"`: `"list" | "grid"` (default `"list"`) via `setting`/`setSetting` in `app/db.ts`.

## File map

| file | responsibility | task |
|---|---|---|
| `DESIGN.md` | new rules (rewrite) | 1 |
| `app/globals.css` | only `@import`s of `app/styles/*.css` + base reset | 1 |
| `app/styles/tokens.css`, `glass.css`, `base.css` | tokens, glass, base elements/buttons/focus | 1 |
| `app/styles/shell.css` | sidebar, bottom tabs, page header, toast, dialogs, splash/login | 1 (move) → 4, 6, 7 |
| `app/styles/library.css` | library list/grid, track rows, hint banner, empty states | 1 (move) → 4 |
| `app/styles/player.css` | mini player, full player, seekbar, trim sheet | 1 (move) → 5, 6 |
| `app/styles/screens.css` | search, playlists, settings, save queue | 1 (move) → 7 |
| `app/look-config.ts`, `app/look.ts`, `app/layout.tsx`, `app/icons.tsx` | theme-only settings, no fonts, lucide icons, refraction filter | 2 |
| `app/lib/tint.ts`, `app/lib/tint.test.ts`, `app/tint.ts`, `app/db.ts` | cover colour | 3 |
| `public/icon.svg`, `scripts/icons.mjs`, `public/*.png`, `public/favicon.svg`, `public/manifest.webmanifest` | app icon | 8 |
| `.gitignore`, `out/` | stop committing builds | 2 |

## Execution order

- **Wave 1 (sequential):** Task 1.
- **Wave 2 (parallel, each in its own git worktree):** Tasks 2, 3, 4, 5, 7, 8. They touch disjoint CSS files; their `app/page.tsx` edits are in disjoint regions (Task 2: imports + settings 꾸미기 block lines ~3026–3105 and the font loader ~359–390; Task 4: sidebar/nav ~2300–2420, library ~2422–2731, mobile nav ~3619–3640; Task 5: mini player ~3566–3618 and full player ~3647–3800; Task 7: search ~2732–2951, playlists ~2952–3025, settings rest ~3106–3320, queue ~3321–3565, dialogs ~3805–end). Merge order: 2, 3, 8, 4, 5, 7; resolve conflicts by keeping both sides.
- **Wave 3 (sequential):** Task 6 (wire tint + toast, needs 3, 4, 5), Task 9 (cleanup, full verification).

---

### Task 1: New DESIGN.md, CSS split, tokens and glass material

**Files:**
- Modify: `DESIGN.md` (rewrite), `app/globals.css`
- Create: `app/styles/tokens.css`, `app/styles/glass.css`, `app/styles/base.css`, `app/styles/shell.css`, `app/styles/library.css`, `app/styles/player.css`, `app/styles/screens.css`

**Interfaces:**
- Produces: the tokens and glass classes in "Shared names"; the per-area CSS files every later task edits.

- [ ] **Step 1: Rewrite `DESIGN.md`** from the spec §5.2: concept, themes (자동·밝게·어둡게), the token table above, cover colour rules, glass (4 kinds + dark tab, where allowed, Safari fallback, reduced transparency), type (system font, keep the size scale), spacing, radius, motion, components and states (buttons, chips, inputs, list row, album card, tab bar, mini player, full player, toast, dialog, empty/loading/error), accessibility, iPhone notes, "don't" list (glass on content, offset shadows, outlines, handwriting fonts, colour-only state). Keep sections for behaviours that do not change (8.2 reorder handle, 8.4 toast undo, 8.5 sleep timer, 8.6 trim sheet, 8.7 empty/error copy, 8.8 long lists) with values translated to the new tokens.
- [ ] **Step 2: Split `app/globals.css`** by its existing section comments into the files in the file map (move only; no rule changes). `app/globals.css` keeps just `@import "./styles/tokens.css";` … in order tokens, base, glass, shell, library, player, screens.
- [ ] **Step 3: Write `tokens.css`** with the new tokens (light, dark, `@media (prefers-color-scheme: dark)` for `data-theme=auto`), plus temporary aliases mapping each removed paper token to its nearest new token (e.g. `--paper: var(--surface)`, `--desk: var(--bg)`, `--accent: var(--ink)`, `--line: 1px solid var(--line-color)`). Remove the accent and title-font blocks.
- [ ] **Step 4: Write `glass.css`** per "Shared names", including `@media (prefers-reduced-transparency: reduce)` (opaque `--surface`/`--cover` backgrounds, no backdrop-filter).
- [ ] **Step 5: Verify** — Run: `npm run typecheck && npm run build` → both succeed. Run the screenshot script from Task 9 Step 1 (or a quick Playwright load of `out/index.html` via `python3 -m http.server`) → app renders with no CSS console errors.
- [ ] **Step 6: Commit** — `git add DESIGN.md app/globals.css app/styles && git commit -m "Rewrite DESIGN.md, split CSS, add neutral tokens and glass material"`

### Task 2: Theme-only settings, no web fonts, lucide icons, stop committing builds

**Files:**
- Modify: `app/look-config.ts`, `app/look.ts`, `app/layout.tsx`, `app/icons.tsx`, `app/page.tsx` (imports, font loader ~359–390, 꾸미기 block ~3037–3105), `app/styles/screens.css` (look-group rules), `.gitignore`
- Create: `app/look-config.test.ts`
- Remove from git: `out/`

**Interfaces:**
- Produces: `type Look = { theme: "auto" | "day" | "night" }`, `validLook(raw: unknown): Look`, `THEMES = [["auto","자동"],["day","밝게"],["night","어둡게"]]`; `app/icons.tsx` exports the same icon names the app imports today, as lucide components.

- [ ] **Step 1: Write the failing test** `app/look-config.test.ts`:

```ts
test("old 꾸미기 values are dropped, theme kept", () => {
  assert.deepEqual(validLook({ theme: "night", accent: "tomato", font: "jua", icons: "hand" }), { theme: "night" });
});
test("bad input falls back to auto", () => {
  assert.deepEqual(validLook({ theme: "sepia" }), { theme: "auto" });
  assert.deepEqual(validLook(null), { theme: "auto" });
  assert.deepEqual(validLook("x"), { theme: "auto" });
});
```

- [ ] **Step 2: Run** `node --test app/look-config.test.ts` → FAIL (`validLook` not exported).
- [ ] **Step 3: Implement** `validLook` in `app/look-config.ts`; drop `ACCENTS`, `FONTS`, `ICON_SETS`, `fontHref`; `EARLY_LOOK_SCRIPT` sets only `data-theme` and `theme-color` (light `#f4f4f2`, dark `#0f0f10`); `app/look.ts` uses `validLook` and `applyLook` sets only theme + theme-color.
- [ ] **Step 4: Run** `node --test app/look-config.test.ts` → PASS.
- [ ] **Step 5: Layout and icons** — `app/layout.tsx`: remove Pretendard/Google Fonts links, `data-accent/title-font/icons`, the two wobble filters; add the refraction filter `<filter id="tunely-refract">` (feTurbulence `baseFrequency="0.009 0.013"` `numOctaves=2` `seed=11` → feGaussianBlur `stdDeviation=3` → feDisplacementMap `scale=30` R/G); `themeColor` `#f4f4f2`. `app/icons.tsx`: re-export lucide components under the current names; delete the hand-drawn shapes and `useLook` use.
- [ ] **Step 6: Settings 꾸미기 block** in `app/page.tsx` → one group "화면" with the three `THEMES` chips; delete 포인트 색 / 제목 글꼴 / 아이콘 groups and the font preloader. Remove now-unused CSS in `screens.css`.
- [ ] **Step 7: Builds out of git** — add `out/` to `.gitignore`; `git rm -r -q --cached out`.
- [ ] **Step 8: Verify** — `npm run typecheck && npm test && npm run build` → all pass; `grep -rn "fonts.googleapis\|jsdelivr\|pretendard" app` → no matches.
- [ ] **Step 9: Commit** — `git add -A app .gitignore && git commit -m "Theme-only settings, system font, lucide icons; stop committing out/"`

### Task 3: Cover colour (tint)

**Files:**
- Create: `app/lib/tint.ts`, `app/lib/tint.test.ts`, `app/tint.ts`
- Modify: `app/db.ts` (`Meta.tint`)

**Interfaces:**
- Produces: `contrast(a: string, b: string): number`; `pickTint(rgba: ArrayLike<number>): Tint | null`; `DEFAULT_TINT: Tint` (`{ bg: "#2f3136", ink: "#ffffff", ink2: "#d6d6d6", accent: "#ffffff" }`); `useTint`, `tintStyle` (see Shared names).

- [ ] **Step 1: Write the failing tests** `app/lib/tint.test.ts` (helper `solid(hex, n=64)` builds an RGBA array of one colour; `mix(a, b)` concatenates):

```ts
test("contrast of black and white is 21", () => assert.equal(Math.round(contrast("#000000", "#ffffff")), 21));
test("navy cover keeps its hue, white ink passes", () => {
  const t = pickTint(solid("#22305a"))!;
  assert.ok(contrast(t.bg, t.ink) >= 4.5); assert.equal(t.ink, "#ffffff");
  assert.ok(contrast(t.bg, t.ink2) >= 4.5); assert.ok(contrast(t.bg, t.accent) >= 3);
});
test("pale yellow cover is darkened until text passes", () => {
  const t = pickTint(solid("#fff3b0"))!;
  assert.ok(contrast(t.bg, t.ink) >= 4.5);
});
test("white, black and grey covers give null", () => {
  assert.equal(pickTint(solid("#ffffff")), null);
  assert.equal(pickTint(solid("#050505")), null);
  assert.equal(pickTint(solid("#808080")), null);
});
test("empty input gives null", () => assert.equal(pickTint([]), null));
test("dominant colour wins over a small accent", () => {
  const t = pickTint(mix(solid("#0f3d3e", 200), solid("#f4a259", 30)))!;
  // bg is the teal family (green/blue > red), accent comes from the orange
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(t.bg.slice(i, i + 2), 16));
  assert.ok(g > r && b > r);
});
```

- [ ] **Step 2: Run** `node --test app/lib/tint.test.ts` → FAIL (module missing).
- [ ] **Step 3: Implement `app/lib/tint.ts`** — Algorithm: skip pixels with alpha < 128, HSL lightness > 0.92 or < 0.06, or saturation < 0.15; quantise the rest to 4 bits per channel; score buckets by `count × (0.5 + saturation)`; `bg` = average colour of the top bucket, then lower its HSL lightness in 0.02 steps until `contrast(bg, "#ffffff") ≥ 4.5` (cap lightness at 0.45); `ink = "#ffffff"`; `ink2` = `bg` mixed toward white until contrast ≥ 4.5 (start at 82% white); `accent` = top bucket whose hue differs from `bg` by > 30°, lightened until `contrast(bg, accent) ≥ 3`, else `"#ffffff"`. No candidates → `null`. Hex output lowercase `#rrggbb`.
- [ ] **Step 4: Run** `node --test app/lib/tint.test.ts` → PASS.
- [ ] **Step 5: Implement `app/tint.ts`** — `sampleTint(src: Blob | string): Promise<Tint | null>`: draw into a 32×32 canvas (`createImageBitmap` for Blob; `Image` with `crossOrigin="anonymous"` for URL), `getImageData`, `pickTint`; any error → `null`. `useTint(track)`: if `track.tint !== undefined` return it (`null` → `DEFAULT_TINT`); else sample once per id per session (module-level `Map<string, Promise>`), then `db.meta.update(id, { tint })` and return the result. Never write `db.tracks`. Add `tint?: Tint | null` to `Meta` in `app/db.ts` (no schema version change: `meta` has no index on it).
- [ ] **Step 6: Verify** — `npm run typecheck && npm test` → pass.
- [ ] **Step 7: Commit** — `git add app/lib/tint.ts app/lib/tint.test.ts app/tint.ts app/db.ts && git commit -m "Add cover colour extraction with contrast-safe tint"`

### Task 4: Shell and library (header, list/grid, bottom tabs, sidebar)

**Files:**
- Modify: `app/page.tsx` (sidebar/header ~2300–2420, library ~2422–2731, mobile nav ~3619–3640), `app/trackrow.tsx`, `app/cover.tsx`, `app/styles/shell.css`, `app/styles/library.css`

**Interfaces:**
- Consumes: tokens, `.glass`/`.glass-light`/`.glass-rim` (Task 1); setting key `"library-view"`.
- Produces: `.mobile-nav` as floating light glass (left/right 16px, bottom `26px + safe-area`, height 66px, pill); `--nav-clearance` CSS variable (height the mini player and toast sit above) defined in `shell.css`.

- [ ] **Step 1: Library header** — delete the eyebrow, title dot, subtitle, `banner-*` hero (photos, kicker, 전체 재생/셔플 big card). Header row: `<h1>보관함</h1>` (`--text-display`, 800) + count; then search field; then a row of view chips 곡 / 앨범 (persist `"library-view"`), the sort select, and a round `--ink` 전체 재생 button (44px, `aria-label="전체 재생"`). Keep 셔플 재생 in the existing ⋯ / sort row as a text button.
- [ ] **Step 2: List view** — remove the `# · 제목 / 아티스트` table head and index numbers on phones; row = cover 48px (`--r-sm`) · title/artist · duration (`tabular-nums`, `--text-2`) · ⋯. Trimmed songs show badge `구간` + the trimmed length (use `trackRange` from `app/lib/range.ts`) instead of the full duration. Keep `content-visibility` rule (DESIGN 8.8).
- [ ] **Step 3: Grid view** — 2 columns (≥720px 3, ≥1050px 4), card = cover square `--r-md` + title (1 line) + artist; tap plays, ⋯ opens the same menu.
- [ ] **Step 4: Hint banner and empty state** restyled: `--surface-2` fill, no dashed outline, 44px close.
- [ ] **Step 5: Bottom tabs** — floating light glass per Interfaces; active tab = inner `.glass .glass-light` pill (54px tall); labels `--text-xs` 600/700; in dark theme the tab bar is dark glass. Sidebar (desktop) flat: `--surface`, no captions ("A LITTLE SPACE…" removed).
- [ ] **Step 6: Verify** — `npm run typecheck && npm run build`; screenshots (Task 9 Step 1 script) of library list, library grid, light and dark → first track visible above the fold at 390×844; no element overflows sideways.
- [ ] **Step 7: Commit** — `git commit -am "Library and shell: list-first layout, album grid, floating glass tabs"`

### Task 5: Mini player and full player layout

**Files:**
- Modify: `app/page.tsx` (mini ~3566–3618, full player ~3647–3800), `app/controls.tsx`, `app/seekbar.tsx`, `app/styles/player.css`

**Interfaces:**
- Consumes: `.glass-tint`, `.glass-dark`, `.glass-clear`, `--cover*` tokens (Task 1). Uses `--cover*` with their defaults; Task 6 sets them per song.
- Produces: `.mini-player` and `.full-player` read only `--cover`, `--cover-ink`, `--cover-ink-2`, `--cover-accent` for colour.

- [ ] **Step 1: Mini player** — `.glass .glass-tint`, radius 22px, height 64px, left/right 12px, sits `var(--nav-clearance)` above the bottom; text `--cover-ink` / `--cover-ink-2`; desktop bottom bar uses the same classes.
- [ ] **Step 2: Full player** — background `--cover`; cover image full width at the top (square, no polaroid/tape/tilt); a `.glass .glass-dark` panel (radius 32px, left/right 12px) overlapping the cover's lower edge holds title (`--text-h2`-sized, 700), artist, seekbar (6px track, white fill), and controls; play button opaque white circle 76px with `--cover` icon; shuffle/repeat on = `--cover-accent` + 5px dot under the icon (`aria-pressed`); close/⋯ are 44px `.glass-clear` circles; speed, sleep timer and 다음 재생 become `.glass-clear` pills (44px) in one row below the panel; the existing sheets/selects they open stay. Remove "NOW PLAYING" eyebrow (use "지금 재생 중", `--text-xs`). Swipe-down-to-close behaviour unchanged.
- [ ] **Step 3: Seekbar/controls** — restyle to tokens; keep keyboard and pointer behaviour.
- [ ] **Step 4: Verify** — typecheck + build; screenshots of mini player and full player, light and dark, with default tint → matches the mockup structure; controls ≥ 44px.
- [ ] **Step 5: Commit** — `git commit -am "Mini and full player: cover-coloured glass layout"`

### Task 6: Wire tint, toast placement, queue entry point

**Files:**
- Modify: `app/page.tsx`, `app/styles/shell.css`, `app/styles/player.css`

**Interfaces:**
- Consumes: `useTint`, `tintStyle` (Task 3); `.mini-player`, `.full-player` (Task 5); `--nav-clearance` (Task 4).

- [ ] **Step 1: Tint** — in the component that renders the mini player and full player, `const tint = useTint(current)`; apply `style={tintStyle(tint)}` on both roots (and the desktop bar). Received songs: after a song is saved in the receive flow (the `db.transaction` that writes `db.meta`, ~line 1282), call `sampleTint(art)` and `db.meta.update(id, { tint })` outside the transaction; failure ignored.
- [ ] **Step 2: Toast** — when the full player is open, add class `toast over-player` placing it at `top: calc(env(safe-area-inset-top) + 12px)`; otherwise `bottom: calc(var(--nav-clearance) + 76px)` when the mini player shows, `var(--nav-clearance)` when not.
- [ ] **Step 3: Queue entry** — the top PC status (`agent-status`) becomes a button: when jobs that are not finished exist it shows "PC 저장 N" and scrolls the `.queue-panel` into view (switching to the tab that shows it if needed); `aria-label="PC 저장 대기열 N곡 보기"`.
- [ ] **Step 4: Verify** — typecheck + build; screenshots: full player with a toast (toast above, controls uncovered), mini player with a navy cover and with a pale cover (text readable); queue button visible with mocked jobs.
- [ ] **Step 5: Commit** — `git commit -am "Apply cover tint, move toast clear of the player, add queue shortcut"`

### Task 7: Search, playlists, settings, queue, dialogs, trim sheet, login

**Files:**
- Modify: `app/page.tsx` (search ~2732–2951, playlists ~2952–3025, settings ~3106–3320, queue ~3321–3565, dialogs ~3805–end, splash/login ~2250–2300), `app/trim.tsx`, `app/reorder.tsx` (styles only), `app/styles/screens.css`, `app/styles/shell.css` (dialog, splash/login sections only)

**Interfaces:**
- Consumes: tokens (Task 1). No glass in these screens.

- [ ] **Step 1: Headers** — every tab header is `<h1>` + nothing else (remove eyebrows, title dots, subtitles).
- [ ] **Step 2: Search** — result cards on `--surface`, `--r-md` cover, duration chip; the round '+' selection control appears only in selection mode (entered via '여러 곡 선택'); the card's main action is "담기". Sort chips per DESIGN chips.
- [ ] **Step 3: Playlists** — cover tile without "N TRACKS"; name (body font) + "N곡" below; keep only the header "새 목록" button, show the dashed create card only when there are no playlists.
- [ ] **Step 4: Settings** — regroup into sections with `<h2>`: 화면 (theme) · 저장과 백업 (storage, persistence, backup/restore) · 알림 · 계정과 연결 (login expiry, server check, logout) · 정보 (storage notice, version, update). Cards on `--surface`, 1px `--line-color`, `--r-md`.
- [ ] **Step 5: Queue, dialogs, trim sheet, toast body, splash/login** — restyle to tokens (dialog: `--surface`, `--r-lg`, `--shadow-float`, no tape; trim waveform colours `--ink`/`--text-2`; login: plain centered form, app icon on top).
- [ ] **Step 6: Verify** — typecheck + build; screenshots of search (with mocked results), playlists, settings, queue, login, light and dark.
- [ ] **Step 7: Commit** — `git commit -am "Restyle search, playlists, settings, queue, dialogs and login"`

### Task 8: App icon and favicon

**Files:**
- Create: `public/icon.svg`, `scripts/icons.mjs`
- Modify: `public/icon-192.png`, `public/icon-512.png`, `public/icon-maskable-512.png`, `public/apple-touch-icon.png`, `public/favicon-32.png`, `public/favicon.svg`, `public/manifest.webmanifest`

**Interfaces:** none.

- [ ] **Step 1: Candidates (coordinator, not a subagent)** — draw three candidates on the design canvas (https://claude.ai/artifact/4C3sVs4AHjU6AFqxtVoY13), each at 512 and at 32px; ask the user to pick. Stop until they pick.
- [ ] **Step 2: Write `public/icon.svg`** for the picked candidate (512 viewBox, full-bleed background; no filters so it renders the same everywhere) and `public/favicon.svg` (same art, simplified for 16–32px).
- [ ] **Step 3: Write `scripts/icons.mjs`** — renders `public/icon.svg` with Playwright Chromium to `icon-192.png`, `icon-512.png`, `apple-touch-icon.png` (180, no transparency), `icon-maskable-512.png` (art scaled to 80% on the background colour), `favicon-32.png`.
- [ ] **Step 4: Run** `node scripts/icons.mjs` → files written; `file public/*.png` shows the expected pixel sizes.
- [ ] **Step 5: Manifest** — `background_color` and `theme_color` `#f4f4f2`.
- [ ] **Step 6: Commit** — `git add public scripts/icons.mjs && git commit -m "New app icon and favicon"`

### Task 9: Cleanup and full verification

**Files:**
- Modify: `app/styles/tokens.css` (remove aliases), any file still using an alias, `README.md` (screenshots section + note to re-add the home-screen app for the new icon)
- Create: `scripts/shots.mjs` (if not created earlier) — dev-only screenshot script
- Modify: `docs/screenshots/*.png`

- [ ] **Step 1: Screenshot script** `scripts/shots.mjs` — serves `out/` (static server on a free port), mocks `/api/**` (`auth/session` → `{expires: now+20d}`, `jobs` → 3 jobs incl. one failed, `search` → 8 results, `library` → `{tracks: []}`), seeds IndexedDB `soriham` (version 40 stores: tracks, playlists, settings, parts, plays, meta) with 8 songs (covers as small PNG Blobs drawn on a canvas in-page: navy, pale yellow, grey, teal…; one trimmed) and 2 playlists, then captures at 390×844 in light and dark: library list, library grid, search, playlists, settings, queue, mini player, full player, full player + toast, login (no session), and desktop 1280×800 library.
- [ ] **Step 2: Remove token aliases**; `grep -rn "var(--\(paper\|desk\|accent\|tape\|polaroid\|rule\|margin\|lamp\|tab-\|font-title\)" app` → no matches.
- [ ] **Step 3: Static checks** — `grep -rnE "#[0-9a-fA-F]{3,8}\b|rgb\(" app --include=*.tsx` → only `app/lib/tint.ts`-derived values passed via `tintStyle` (none literal). `npm run typecheck && npm test && npm run build` → pass. `python3 -m pytest -q tests` → unchanged result.
- [ ] **Step 4: Spec check** — go through every goal, decision (§5), usability fix (§6) and verification item (§7) in the spec; for each, point to the screenshot or code that shows it. Record the table in the final report; anything missing goes back to its task.
- [ ] **Step 5: Contrast check** — compute contrast for every text/background token pair in both themes and for the tints of the seeded covers; all ≥ 4.5 (≥ 3 for icons/accent).
- [ ] **Step 6: README** — replace `docs/screenshots/*` with the new captures; add the note about re-adding the home-screen app.
- [ ] **Step 7: Commit and push** — `git commit -am "Remove paper aliases, refresh screenshots"`; `git push -u origin claude/confident-mayer-9jn2x5`.
