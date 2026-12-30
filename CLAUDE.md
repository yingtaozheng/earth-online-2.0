# CLAUDE.md

Guide for Claude Code working in this repository.

## What this is

Earth Online 2.0: a personal RPG-style weekly life tracker. React 19 + TypeScript 7 + Vite 8 single-page PWA. The save lives in `localStorage` (`earth-online/v1`) and optionally syncs to Supabase. The "Game Master" (ChatGPT by default, or Gemini or Claude) is called directly from the browser with the user's own API key.

Product context and the feature backlog: `README.md`, `docs/IDEAS.md`.

## Commands

```bash
npm run dev        # dev server
npm test           # vitest (src/**/*.test.ts)
npm run typecheck  # tsc
npm run build      # tsc + vite build → dist/
npm run smoke      # scripts/smoke.mjs: real-browser click-through of dist/ (needs Chrome or Edge, AIs and Supabase mocked)
npm run nightly    # scripts/nightly.mjs: typecheck + tests + build + smoke + secret scan + audit
npm run save       # scripts/auto-commit.sh (commit all + push)
```

Before finishing a change, run `npm test` and `npm run build`. Both must pass. For anything that touches the UI, also run `npm run smoke` (after the build): unit tests cannot see a broken key handler or a layout that overflows at 390px. Run it with `SMOKE_SHOTS=<scratch dir>` and look at the screenshots when the look matters. When you add a screen or a flow, add it to `scripts/smoke.mjs`.

## Architecture: rules that matter

- **The ledger is the source of truth.** Stats are never stored. `computeStats(baseStats, ledger)` replays `LedgerEvent`s in order and floors at 0. Every point change must be a ledger event with a `source` (`checkin | task | achievement | adjust`). Undo means removing events.
- **XP = sum of positive deltas** over the ledger. Levels never go down. Curve: `xpForLevel(n) = 5·n·(n−1)/2`.
- **Weeks** are identified by the local date of their first day (`"2026-10-05"`), and `settings.weekStartsOn` picks Monday (1) or Sunday (0). Use `lib/week.ts`. Never use ISO week numbers or UTC dates.
- **One check-in per week.** `applyCheckIn` replaces any earlier check-in for that `weekId`, including its ledger event. The per-stat weekly cap (`capDeltas`) applies to the check-in only, not to tasks or achievements.
- **Achievements** are evaluated by `applyAutoAchievements` after every state-changing action, on load, and on import. It loops until stable because rewards can unlock more. Once unlocked they stay unlocked; only manual ones can be re-locked.
- **Stat milestones** (`STAT_MILESTONES` in `data/defaults.ts`) are generated: tiers 15/20/30 per stat (`statReaches`) plus "every stat" tiers (`allStatsReach`, progress = weakest stat). The Quests page hides later locked tiers (`laterTierIds`). New built-in content reaches existing saves through `state.seed` in `normalizeState`: bump `SEED_VERSION` and add once, so items a player deleted don't come back.
- **Quest suggestions** (`suggestQuests`) use the same key and model as the check-in. The prompt carries stats weakest-first, the last 8 weeks of gains and losses, existing tasks and the last 4 check-in schedules. Output goes through `parseQuestSuggestions` and waits in `state.suggestions` until accepted (becomes a `Task`) or dismissed.
- **Start & goodbye screens are skins** (`components/skins/`, chosen by `settings.skin`, registered in `skins/index.ts`). Each skin is a `Start` and a `Quit` component; the flow (intro timer, Enter starts from anywhere, any other key or a tap skips, one-shot enter, quit timer + `window.close()`) lives in `skins/shared.ts` so skins only decide looks. The start screen shows on every launch. Once the intro ends, `onIdle` builds the app underneath it (`inert`, page scroll locked via `html.intro-up`), so Continue only switches it on: never mount heavy UI during the exit animation. Quitting with a skin whose registry entry says `quitFromPage: 'zoom'` (Orbit) keeps the same page instance on top of the goodbye screen (`.page.away`) until the Quit screen calls `onScene` (the Earth's first frame), then shrinks it into the spot where the planet ends up. `window.close()` only works in an installed PWA window; in a tab the goodbye stays up with a "Back to the game" button. Timings are constants at the top of each skin file and must match the CSS delays (`.splash…` for Classic, `.orbit…` for Orbit). Every skin root carries `data-screen="start|quit"` and its buttons `data-action="continue|return"`; the smoke test relies on those.
- **Orbit skin's Earth** (`skins/EarthCanvas.tsx`) is one WebGL fragment shader, no 3D library: a shaded disc textured with `public/earth.jpg` (NASA Blue Marble, public domain), plus procedural clouds, atmosphere, city lights and stars. The noise (clouds, city lights, placeholder continents) is baked once into a 2048×1024 texture at startup, so frames only sample it; keep per-frame noise out of the main shader. Shaders compile without blocking (`KHR_parallel_shader_compile`) and the render scale drops on slow devices. In CSS, animate only `opacity`/`transform` on the skins: animating `filter: blur`, `box-shadow` or using `backdrop-filter` over the canvas caused 90–200 ms frames. "Camera moves" are `animateTo(view)` on the disc's centre and radius; `blend` zooms about a fixed screen point. It falls back to made-up continents until the texture loads and to a CSS planet without WebGL.
- **Week ids must share one grid.** When `weekStartsOn` changes, `alignWeeks` (reducer `updateSettings` and `normalizeState`) re-keys every stored `weekId`; `weeklySeries` also aligns and clamps, so its last point always equals `computeStats`. Comparing week ids from different grids silently drops events (this was the "flat chart" bug).
- **First-run tutorial** (`components/Tutorial.tsx`, `lib/tutorial.ts`): shown after the start screen once per device (`earth-online/tutorial` in localStorage, not synced), and only for a save with no check-ins or ledger events, so players arriving on a new device with a synced character don't see it. Settings can show it again. Its email sign-in step stays off until `SIGN_IN_IN_TUTORIAL` (`data/cloud.ts`) is turned on, after custom SMTP is set up. The smoke test marks it seen in `newPage` unless `tutorial: true`.
- **Titles**: a character is "Lv N <rank> <class>". Rank comes from level (`RANKS`, `rankTitle`); class from the highest stat (`classTitle`). `LevelGuide` lists both.
- **Toasts** (`components/Toasts.tsx`) announce level-ups and newly unlocked achievements by diffing each state against the previous one.
- **Character page stays minimal**: the hero card holds name, level, XP and the six-stat radar (`components/StatRadar.tsx`, the owner's choice for the top of the page; its corners open `StatDetail`, and it shares `statScale` with the stat bars so both show the same proportions). Stat cards show name, value, weekly change and bar only. Description, next milestone, rules and manual adjust live in the `StatDetail` modal (`components/Modal.tsx`, a native `<dialog>`). Put new detail there, not on the card.
- **History chart** plots `withStartPoint(weeklySeries(...))`: end-of-week values plus the base stats as a "Start" point, otherwise first-week changes are invisible.
- **The reducer** (`state/store.tsx`) holds all state transitions. Pages dispatch actions and never mutate state. Keep scoring logic in `lib/scoring.ts` as pure functions with tests.
- **Game Master**: `lib/gameMaster.ts` builds the prompts and validates replies; `lib/ai.ts` has one adapter per service (OpenAI Chat Completions, Gemini `generateContent`, Claude Messages), all with JSON-schema output. The model output always goes through `parseAnalysis`, which drops unknown stats and task ids and clamps numbers. Never trust raw model output. The system prompt is built from the live rule book, so rule edits change the Game Master's behaviour. To add a service: extend `AI_PROVIDER_IDS` and `AI_PROVIDERS`, and mock it in the smoke test.
- **Terms and privacy** are static pages in `public/legal/` (linked through `data/legal.ts`). They must describe what the app actually collects: any change to what is stored, uploaded or sent to a service updates `privacy.html` (and its date) in the same PR.
- **API keys**: stored only in `settings.ai.keys`, one per service. Never log them. `toBackup` and `toCloud` (`lib/save.ts`) strip them; anything that leaves the device must go through one of the two. `settings.ai` (choice, keys, models) belongs to the device and is not synced.
- **Cloud sync** is off until `data/cloud.ts` has a Supabase URL and publishable key. The local save is always what the game runs on. `state.sync` is `{ userId, version, base }`, where `base` is the cloud save this device last saw; it lives inside the save so both are written in one `setItem` (a base newer than its state would look like deletions and erase data). `state/sync.tsx` decides when to pull and push, the reducer (`mergeCloud`, `adoptCloud`, `linkCloud`) does the work, and `mergeSaves` (`lib/merge.ts`) is a pure three-way merge. Sign-in is by emailed link (implicit flow: the session comes back as `#access_token=…`, which collides with tab routing, so `lib/cloud.ts` `signInReturn` spots it, `finishLinkSignIn` consumes it and the app lands on `#settings`) or by code when the project's templates include `{{ .Token }}`. Pushes only succeed on top of the version last read. Merging must settle: merging an already merged save has to return it unchanged, or devices upload back and forth forever. New top-level fields in `GameState` must be added to `mergeSaves`. Compare saves with `sameJson`, never `JSON.stringify` (Postgres reorders keys). Table and access rules: `supabase/schema.sql`; changes also go in `supabase/migrations/` as dated files, applied to the live project only when the owner says so.
- **Player numbers** (`lib/player.ts`, `components/PlayerCard.tsx`): the database gives each account a number when its email is confirmed (trigger on `auth.users`, table `profiles`, sequence `player_no_seq`; never reused, anonymous accounts get none). The app only reads its own row; `fetchProfile` never throws, so sync works without the table. The first 1,000 are Genesis. The shared picture is drawn on a canvas in the current theme's colours.

## Stats & colors

`STAT_IDS` order (`int, str, vit, cre, soc, dis`) is also the chart color-slot order. Colors are CSS variables `--stat-<id>` in `src/styles.css`, with separate light and dark values taken from a CVD-validated categorical palette (slots 1–6). Assign colors in that slot order; never invent hues. To add a stat: extend `STAT_IDS`, `STATS`, `DEFAULT_BASE_STATS`, default rules, and add `--stat-<id>` to all three theme blocks in `styles.css` (slot 7 violet `#6250d6` / dark `#9085e9`).

## UI conventions

- Plain CSS in `src/styles.css` with tokens on `:root`, a dark theme via `prefers-color-scheme`, and a `data-theme` override. No CSS framework.
- Must work at a 390px phone width: below 640px the nav becomes a fixed bottom bar.
- Destructive actions use `confirm()`. Text never uses series colors; stat identity is a colored dot or bar next to text (`StatChip`).
- Tabs are routed via `location.hash` (`#character`, `#checkin`, `#quests`, `#history`, `#rules`, `#settings`).

## Repo workflow

GitHub flow with semantic versioning. `main` is always what is live: every push to it deploys.

- **Never commit to `main` directly.** Start each change on a branch from the latest `main`: `feat/<topic>`, `fix/<topic>`, `docs/<topic>`, `chore/<topic>`, or `release/vX.Y.Z`. One topic per branch.
- **Open a pull request into `main`** and fill in `.github/pull_request_template.md`. CI (`deploy.yml`'s `build` job: unit tests, build, browser smoke test) must pass; the "Protect main" ruleset (`.github/rulesets/protect-main.json`, imported in the repo settings) requires it. The owner reviews and merges; Claude merges only when asked to. Merge with **Squash and merge**: the PR title becomes the commit subject on `main`, so write it like a commit subject, and the PR number is appended.
- **Keep a branch current by merging `main` into it**, not by rebasing a branch that is already pushed (no force pushes).
- **CHANGELOG.md**: every PR with a change a player would notice adds a line under `## [Unreleased]` (Added / Changed / Fixed / Removed). Internal-only work (CI, docs for developers, refactors) needs none.
- **Versions** follow semver: a fix is a patch (1.0.1), a new feature a minor (1.1.0), and anything that breaks existing saves or setup a major (2.0.0).
- **Releasing**: a `release/vX.Y.Z` PR runs `npm version X.Y.Z --no-git-tag-version`, moves the Unreleased entries under `## [X.Y.Z] - <date>` and updates the compare links at the bottom. After it is merged, `.github/workflows/release.yml` tags that commit `vX.Y.Z` and publishes a GitHub release with the section as notes (`scripts/release-notes.mjs`). Nothing is done by hand. **Claude decides when a release is due** (a patch once a fix or two has landed, at once for a fix that breaks use; a minor when a player-visible feature is done; a major only when saves or setup break) and opens the release PR; the owner reviews and merges it.
- **Commit your own work before a turn ends**, with a message that says what changed and why (a short subject, then bullets for the separate changes). The owner does not want generic messages in the history. A **Stop hook** (`.claude/settings.json` → `scripts/auto-commit.sh`) commits whatever is still uncommitted and tries `git push -u origin HEAD`; treat it as a safety net, not as the way work gets committed. It does nothing on `main`.
- **Automation** (no manual steps): `cleanup-branches.yml` deletes a branch once its PR is merged (unless it got new commits since). Dependabot (`.github/dependabot.yml`) opens update PRs; `dependabot-automerge.yml` merges the grouped minor/patch ones after their `build` run passes and then dispatches the deploys and cleanup, because merges made with `GITHUB_TOKEN` start no workflows. Majors wait for review. `deploy.yml` queues per branch; only its deploy job shares the `pages` queue, so pull requests never cancel each other or a deploy. Claude sessions cannot change repo settings, rulesets, tags or branches through the GitHub API, which is why these are workflows.
- `.github/workflows/nightly.yml` runs `npm run nightly` every night (18:00 UTC) and calls `public.keepalive()` on Supabase so the free project never pauses.
- `vite.config.ts` uses `base: './'` so the build works under GitHub Pages' `/<repo>/` path. Keep asset URLs relative (`./icon.svg`).
- `.github/workflows/deploy.yml` runs tests and deploys `main` to GitHub Pages.
- `.github/workflows/hostinger.yml` uploads `dist/` to Hostinger over FTPS on pushes to `main` (secrets `HOSTINGER_FTP_*`, optional variables `HOSTINGER_DIR`, `HOSTINGER_FTP_PROTOCOL`). It skips and passes while the secrets are missing. `public/.htaccess` (HTTPS redirect, caching) ships in `dist/` for Apache hosts.
- `public/sw.js` is a minimal network-first service worker, registered in production only. Bump `CACHE` if caching behaviour changes.
