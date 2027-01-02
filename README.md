# 🌍 Earth Online 2.0

**Level up your real life, one week at a time.**

Earth Online is an RPG where the game world is your actual life. Your character has six attributes — Strength, Intelligence, Social, Vitality, Discipline and Creativity. Once a week you tell the **Game Master** (ChatGPT, Gemini or Claude) what you did, and it updates your character by the rules: two gym sessions → +2 Strength; no exercise all week → −1 Strength. If you forget to mention something, the Game Master asks you a yes/no question instead of guessing.

It's an installable web app (PWA) that works on phone and desktop, keeps your data on your device, and runs offline. The AI is needed only for the automatic scoring.

## Features

| Page | What it does |
|---|---|
| 🚀 **Start & goodbye** | A title screen on launch (Continue or Enter) and an animated goodbye from the Quit button. Two skins, chosen in Settings: **Orbit** (a 3D Earth you dive into) and **Classic** |
| ⚔️ **Character** | Six attribute cards, level & XP bar, rank and class (e.g. Apprentice Bard), this week's changes, streak, and the weekly check-in button. Select a stat for its rules, next milestone and manual adjust; select your title for the full list of levels, ranks and classes |
| 🧙 **Check-in** | Paste your week → the Game Master scores it, asks follow-up yes/no questions, and spots completed tasks. You review and tweak everything before applying. You can also score the week yourself with a rule checklist. |
| 📜 **Quests** | Quests suggested by the Game Master from your recent weeks and weakest stats, your tasks (weekly or one-time), and achievements, including milestones at 15, 20 and 30 for each stat and for all six together |
| 📈 **History** | Stat chart from your starting stats to now, with a hover tooltip and table view, every weekly check-in (with undo), and a full adventure log |
| 📖 **Rules** | How the game works, plus the editable rule book the Game Master follows |
| ⚙️ **Settings** | Pick and connect the AI, sync between devices, character name, week start, weekly cap, theme, start/goodbye skin, backup export/import |

The header shows a **real-time game clock**: live time, day count, and a countdown to the weekly reset.

## Quick start

Requires [Node.js](https://nodejs.org/) 22.12 or newer.

```bash
npm install
npm run dev        # http://localhost:5173
```

Other commands:

```bash
npm test           # unit tests (Vitest)
npm run build      # type-check + production build into dist/
npm run preview    # serve the production build
npm run smoke      # click through the built app in a real browser (Chrome or Edge), AIs and sync mocked
npm run nightly    # everything: type check, tests, build, smoke test, secret scan, npm audit
npm run save       # commit everything and push (same script the auto-commit hook uses)
```

`npm run smoke` needs Chrome or Edge installed and a fresh `npm run build`. Set `SMOKE_SHOTS=<folder>` to save a
screenshot of every screen, or `SMOKE_HEADED=1` to watch it run. `.github/workflows/nightly.yml` runs
`npm run nightly` every night and uploads the screenshots.

## Connecting an AI

The Game Master can be **ChatGPT** (the default), **Gemini** or **Claude**. In **Settings → Game Master AI**, pick one,
paste an API key and press **Connect**:

| AI | Get a key | Default model |
|---|---|---|
| ChatGPT | [platform.openai.com/api-keys](https://platform.openai.com/api-keys) | `gpt-6-luna` |
| Gemini | [aistudio.google.com/apikey](https://aistudio.google.com/apikey) | `gemini-3.8-flash` |
| Claude | [platform.claude.com/settings/keys](https://platform.claude.com/settings/keys) | `claude-haiku-5-5` |

Each AI remembers its own key and model, so you can switch back and forth. **Test connection** lists the models your key
can use. Keys are stored only in your browser and sent only to the company they belong to. Backups and cloud sync never
include them. API usage is billed separately from any ChatGPT, Gemini or Claude subscription.

> "Sign in with ChatGPT" (OAuth) is currently a partner-only beta at OpenAI, so personal apps can't use it yet. See [docs/IDEAS.md](docs/IDEAS.md) for the upgrade path.

## Sync between devices

Players sign in with a link we email them in **Settings → Sync between devices**, and the same character follows them to every
device. The game still runs from the local save, so it works offline; changes made on two devices are merged. The section
only appears once the app is connected to a [Supabase](https://supabase.com) project. This repository is
connected to the owner's project; for your own copy:

1. Create a Supabase project. In **SQL Editor**, paste [`supabase/schema.sql`](supabase/schema.sql) and run it.
2. In **Authentication → URL Configuration**, set **Site URL** to the game's address (e.g. `https://earthlog.online`) and
   add every address the game runs at to **Redirect URLs**, each ending in `/**`. The sign-in link in the email leads
   back there; any other address is refused.
3. To let anyone sign in, set up **custom SMTP** in **Authentication → Emails**. Supabase's built-in sender only
   delivers to your project's own team members, a couple of emails per hour, which is enough to try it yourself.
   With custom SMTP the project can send 30 sign-in emails an hour (change it in **Authentication → Rate Limits**),
   and the first-run tutorial offers sign-in as its last step (`SIGN_IN_IN_TUTORIAL` in `src/data/cloud.ts`).
   Once custom SMTP is on, paste the two templates from [`supabase/templates/`](supabase/templates/README.md) into
   **Magic link or OTP** and **Confirm sign up**: each email has a button and a code, which players can type in when the
   link opens in the wrong browser. (Free projects
   created after June 3, 2026 cannot edit templates without custom SMTP; the default emails contain only the link.)
4. Copy the project URL and the **publishable** key (`sb_publishable_…`) into `src/data/cloud.ts`, commit and deploy.
   Both are public by design. Never use a secret or `service_role` key there.

Free Supabase projects are paused after about a week with little activity. Nothing is lost, but sync stops until you
restore the project in the dashboard. As the project's owner you can read what players store, including their check-in
text; the app tells them so.

## How scoring works

- **Weekly check-in:** the Game Master applies the rule book. Rules are either "each time" (+1 per gym session) or once per week (−1 for no exercise at all).
- **Follow-up questions:** a stat with no evidence gets a yes/no question (e.g. "Did you meet anyone in person this week?" Yes +1 / No −1).
- **Weekly cap:** each stat moves at most ±3 per check-in (configurable).
- **Tasks** give bonus points. **Achievements** give big rewards.
- **XP:** every point gained counts as XP. Losses lower stats but never XP, so your level never goes down.

The full, editable rules are on the in-app **Rules** page.

## Install as an app

- **Phone:** open the deployed site in Safari or Chrome → Share / menu → **Add to Home Screen**.
- **Desktop (Chrome/Edge):** click the install icon in the address bar.

## Deploying to Cloudflare Pages

`.github/workflows/cloudflare-pages.yml` builds and deploys `main` to Cloudflare Pages once the secrets
`CLOUDFLARE_API_TOKEN` (permission: Account · Cloudflare Pages · Edit) and `CLOUDFLARE_ACCOUNT_ID` exist; until then it
skips. It works for private repositories, which GitHub Pages does not on the free plan. Response headers for it are in
`public/_headers`. Setup steps (in Chinese): `docs/ADMIN.md` → 把仓库改成私有.

## Deploying to GitHub Pages

`.github/workflows/deploy.yml` runs the tests and deploys `main` to GitHub Pages on every push while the repository
is public; once it is private, the GitHub Pages deploy is skipped.
One-time setup: **repo Settings → Pages → Source: GitHub Actions**. The app will then be at `https://<user>.github.io/<repo>/`.

## Deploying to Hostinger (or any web host)

The app is static files, so any host works. `.github/workflows/hostinger.yml` uploads the build to Hostinger
over FTPS after every push to `main`, once it has the login details:

1. In Hostinger **hPanel → Websites → Manage → Files → FTP Accounts**, note the FTP server, username and
   password (or create an FTP account just for this).
2. In GitHub, **repo Settings → Secrets and variables → Actions → New repository secret**, add
   `HOSTINGER_FTP_SERVER`, `HOSTINGER_FTP_USERNAME` and `HOSTINGER_FTP_PASSWORD`.
3. Optional, under the **Variables** tab: `HOSTINGER_DIR` picks the folder. The default `public_html/earth-online/`
   puts the app at `https://yourdomain.com/earth-online/`; `public_html/` puts it at the domain root; a
   subdomain's folder (create the subdomain in hPanel first) puts it at e.g. `https://earth.yourdomain.com/`.
4. Run it from **Actions → Deploy to Hostinger → Run workflow**, or push to `main`.

The upload only touches files it put there itself, so an existing website in the same folder is safe.
`public/.htaccess` forces HTTPS and sets caching so updates show up right away.

Without GitHub Actions: run `npm run build` and upload the contents of `dist/` (including the hidden `.htaccess`)
with hPanel's File Manager.

Each web address keeps its own save, so a character played on the GitHub Pages address does not appear on your
Hostinger address. Move it with **Settings → Export backup** on the old address and **Import backup** on the new one.

## Your data

Everything (stats, history, rules, tasks) is saved in your browser's local storage on each device, and in your account if you turn on sync. Use **Settings → Export backup** to save a JSON file, and **Import backup** to restore it or move to another device. The text of your week is sent to the AI you picked only when you press **Send to Game Master** or ask for quests.

## Project structure

```
src/
  types.ts              data model
  data/defaults.ts      stats, default rules, tasks, achievements
  lib/scoring.ts        stats, XP/levels, streaks, achievements, weekly history (pure functions)
  lib/gameMaster.ts     Game Master prompts and response validation
  lib/ai.ts             ChatGPT, Gemini and Claude: one adapter each
  lib/save.ts           loading old saves, backups, what may be uploaded
  lib/merge.ts          combining the saves of two devices
  lib/cloud.ts          Supabase sign-in and save storage
  data/cloud.ts         which Supabase project to use (empty = no sync)
  lib/week.ts           week ids, countdown formatting
  state/store.tsx       reducer + localStorage persistence
  state/sync.tsx        when to pull and push
  pages/                one file per tab
  components/           game clock, stat chips, history chart, modal, level guide, toasts
  components/skins/     start & goodbye screens: Orbit (WebGL Earth) and Classic
supabase/schema.sql     database table and access rules for sync
public/legal/           Terms of Use and Privacy Policy (static pages; update them whenever what we collect changes)
public/earth.jpg        Earth texture for the Orbit skin
scripts/smoke.mjs       browser smoke test
scripts/nightly.mjs     nightly check (runs everything)
scripts/auto-commit.sh  commit + push helper (used by the Claude Code hook)
docs/IDEAS.md           proposed features to review
CLAUDE.md               guide for Claude Code working in this repo
```

## Credits

The Earth texture (`public/earth.jpg`) is NASA's Blue Marble Next Generation (August 2004), from NASA Earth
Observatory / Visible Earth. NASA imagery is in the public domain.

## Development workflow

Changes reach `main` through pull requests, and `main` is what is deployed:

1. Branch from the latest `main`: `feat/…`, `fix/…`, `docs/…` or `chore/…`.
2. Commit, push, and open a pull request. CI runs the unit tests, the build and the browser smoke test.
3. Add a line to the `Unreleased` section of [CHANGELOG.md](CHANGELOG.md) if players would notice the change.
4. Squash and merge once CI passes. The branch is deleted automatically.

Releases use [semantic versioning](https://semver.org/). A `release/vX.Y.Z` pull request bumps the version with
`npm version X.Y.Z --no-git-tag-version` and moves the Unreleased entries under the new version. Merging it tags the
commit and publishes the GitHub release by itself (`.github/workflows/release.yml`).

Dependabot opens dependency updates every Monday; minor and patch updates merge themselves once CI passes.

One-time repository settings (the workflows depend on them):

- **Settings → Rules → Rulesets → New ruleset → Import a ruleset**: pick
  [`.github/rulesets/protect-main.json`](.github/rulesets/protect-main.json), then **Create**. `main` then only
  changes through pull requests whose CI passed.

This repo is set up for [Claude Code](https://claude.com/claude-code). A **Stop hook** in `.claude/settings.json` runs `scripts/auto-commit.sh` after each Claude turn: it commits anything Claude left uncommitted and tries to push the current branch to `origin`. It does nothing on `main`. Claude is asked to commit its own work with a message that says what changed, so the hook is only a safety net. If a push fails (for example, missing SSH key), the commit stays local and Claude Code shows a message. Run `git push` to see the error.
To turn auto-commit off, remove the hook from `.claude/settings.json` (or open `/hooks` in Claude Code).
