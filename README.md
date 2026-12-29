# 🌍 Earth Online 2.0

**Level up your real life, one week at a time.**

Earth Online is an RPG where the game world is your actual life. Your character has six attributes — Strength, Intelligence, Social, Vitality, Discipline and Creativity. Once a week you tell the **Game Master** (ChatGPT) what you did, and it updates your character by the rules: two gym sessions → +2 Strength; no exercise all week → −1 Strength. If you forget to mention something, the Game Master asks you a yes/no question instead of guessing.

It's an installable web app (PWA) that works on phone and desktop, keeps your data on your device, and runs offline. ChatGPT is needed only for the automatic scoring.

## Features

| Page | What it does |
|---|---|
| 🚀 **Start & goodbye** | A title screen on launch (Continue or Enter) and an animated goodbye from the Quit button. Two skins, chosen in Settings: **Orbit** (a 3D Earth you dive into) and **Classic** |
| ⚔️ **Character** | Six attribute cards, level & XP bar, rank and class (e.g. Apprentice Bard), this week's changes, streak, and the weekly check-in button. Select a stat for its rules, next milestone and manual adjust; select your title for the full list of levels, ranks and classes |
| 🧙 **Check-in** | Paste your week → the Game Master scores it, asks follow-up yes/no questions, and spots completed tasks. You review and tweak everything before applying. You can also score the week yourself with a rule checklist. |
| 📜 **Quests** | Quests suggested by the Game Master from your recent weeks and weakest stats, your tasks (weekly or one-time), and achievements, including milestones at 15, 20 and 30 for each stat and for all six together |
| 📈 **History** | Stat chart from your starting stats to now, with a hover tooltip and table view, every weekly check-in (with undo), and a full adventure log |
| 📖 **Rules** | How the game works, plus the editable rule book the Game Master follows |
| ⚙️ **Settings** | Connect ChatGPT, character name, week start, weekly cap, theme, start/goodbye skin, backup export/import |

The header shows a **real-time game clock**: live time, day count, and a countdown to the weekly reset.

## Quick start

Requires [Node.js](https://nodejs.org/) 20 or newer.

```bash
npm install
npm run dev        # http://localhost:5173
```

Other commands:

```bash
npm test           # unit tests (Vitest)
npm run build      # type-check + production build into dist/
npm run preview    # serve the production build
npm run smoke      # click through the built app in a real browser (Chrome or Edge), OpenAI mocked
npm run nightly    # everything: type check, tests, build, smoke test, secret scan, npm audit
npm run save       # commit everything and push (same script the auto-commit hook uses)
```

`npm run smoke` needs Chrome or Edge installed and a fresh `npm run build`. Set `SMOKE_SHOTS=<folder>` to save a
screenshot of every screen, or `SMOKE_HEADED=1` to watch it run. `.github/workflows/nightly.yml` runs
`npm run nightly` every night and uploads the screenshots.

## Connecting ChatGPT

1. Create an API key at [platform.openai.com/api-keys](https://platform.openai.com/api-keys).
2. In the app, go to **Settings → ChatGPT Game Master**, paste the key and press **Connect**.
3. Optionally pick a model. The default is `gpt-5-mini`, and **Test connection** lists every model your key can use.

The key is stored only in your browser's local storage and is sent only to OpenAI. Backups never include it. API usage is billed by OpenAI separately from a ChatGPT Plus subscription; a weekly check-in costs a fraction of a cent.

> "Sign in with ChatGPT" (OAuth) is currently a partner-only beta at OpenAI, so personal apps can't use it yet. See [docs/IDEAS.md](docs/IDEAS.md) for the upgrade path.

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

## Deploying to GitHub Pages

`.github/workflows/deploy.yml` runs the tests and deploys `main` to GitHub Pages on every push.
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

Everything (stats, history, rules, tasks) is saved in your browser's local storage on each device. Use **Settings → Export backup** to save a JSON file, and **Import backup** to restore it or move to another device. The text of your week is sent to OpenAI only when you press **Send to Game Master**.

## Project structure

```
src/
  types.ts              data model
  data/defaults.ts      stats, default rules, tasks, achievements
  lib/scoring.ts        stats, XP/levels, streaks, achievements, weekly history (pure functions)
  lib/openai.ts         Game Master prompt, API calls, response validation
  lib/week.ts           week ids, countdown formatting
  state/store.tsx       reducer + localStorage persistence
  pages/                one file per tab
  components/           game clock, stat chips, history chart, modal, level guide, toasts
  components/skins/     start & goodbye screens: Orbit (WebGL Earth) and Classic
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
2. Commit, push, and open a pull request. CI runs the tests and the build.
3. Add a line to the `Unreleased` section of [CHANGELOG.md](CHANGELOG.md) if players would notice the change.
4. Squash and merge once CI passes.

Releases use [semantic versioning](https://semver.org/). A `release/vX.Y.Z` pull request bumps the version with
`npm version X.Y.Z --no-git-tag-version` and moves the Unreleased entries under the new version. After merging it, tag
the merge commit `vX.Y.Z` and publish a GitHub release (**Releases → Draft a new release**) with that changelog section.

This repo is set up for [Claude Code](https://claude.com/claude-code). A **Stop hook** in `.claude/settings.json` runs `scripts/auto-commit.sh` after each Claude turn: it commits anything Claude left uncommitted and tries to push the current branch to `origin`. It does nothing on `main`. Claude is asked to commit its own work with a message that says what changed, so the hook is only a safety net. If a push fails (for example, missing SSH key), the commit stays local and Claude Code shows a message. Run `git push` to see the error.
To turn auto-commit off, remove the hook from `.claude/settings.json` (or open `/hooks` in Claude Code).
