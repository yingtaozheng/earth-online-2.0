# Changelog

All notable changes to Earth Online are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/): a breaking change to saves or setup
bumps the major number, a new feature the minor, a fix the patch.

## [Unreleased]

### Added

- Sponsor tier: the same Earth Online AI allowance as the top tier, no limit with your own key, and a Lifetime Earth Pass on your player card. To get it, contact support@earthlog.online.
- 中文: the game is now in Chinese and English. It follows your browser until you pick a language in Settings → Game, and your choice syncs. The Game Master also writes in your language.

### Changed

- Settings → Tiers shows each tier as a pass, with a sky and Earth horizon behind them; on a phone, tabs show one pass at a time.
- The privacy policy and Settings → Sync now say plainly that we don't read your check-ins, use them for anything else, or share them.

## [1.9.0] - 2027-01-02

### Added

- Settings → Tiers lists what every tier gets, with your own tier marked.

### Changed

- Using your own API key now has a weekly limit on Free: 2 check-ins and 1 quest suggestion every 7 days (Beta 10 and 5; Pro and Developer unlimited). Scoring it yourself stays unlimited.

## [1.8.1] - 2027-01-02

### Fixed

- The first-run tutorial now says Earth Online AI scores your week with no key needed; your own API key is the alternative.

## [1.8.0] - 2027-01-02

### Added

- Earth Online AI now works without signing in: you use it as a guest, with a smaller weekly allowance. Signing in still gives you more.

## [1.7.0] - 2027-01-01

### Added

- Earth Online AI: a Game Master that needs no API key. Once you sign in it's the default, free within a weekly allowance that depends on your tier (Free: 2 check-ins and 1 quest suggestion per 7 days). Settings shows what you've used, and the check-in page shows how long your notes can be. Your own ChatGPT, Gemini or Claude key still works as before.
- A "What's new" page on the site lists every version's changes; the version in Settings opens it at the current one.

## [1.6.0] - 2027-01-01

### Added

- Memberships: Settings shows your tier (Free, Beta Tester, Pro or Developer) and the devices on your account, and takes license keys (EARTH-XXXX-XXXX-XXXX). A paid tier covers a set number of devices; you can remove one yourself every 30 days.
- The player card shows your pass: Beta Tester Pass, Pro Pass or Lifetime Earth Pass.
- The top bar carries a Beta tag, and Settings shows the app's version with a link to what changed in it.

### Changed

- Attribute balance: the large stat icon behind the hover card is easier to see.

### Fixed

- The start screens show the real version (the Orbit screen said "Ver 2.0").

## [1.5.0] - 2026-12-31

### Added

- Attribute balance: hovering a corner of the radar on a wide screen raises a card beside the chart that says what the stat is for, with its value, this week's change and the class it leads to. The card slides in from that side while the stat's icon rises behind it.

## [1.4.0] - 2026-12-31

### Added

- Settings has a "Send feedback" link that writes to support@earthlog.online.
- The tutorial's last step offers email sign-in, so a new character can sync to other devices right away.

### Changed

- The six-stat radar has its own wide card below the character and "This week" cards, which are side by side again.

## [1.3.0] - 2026-12-30

### Added

- Every account with a confirmed email gets a permanent player number. The first 1,000 are Genesis players. Settings
  shows your player card, and "Share my card" shares it as a picture (or saves it where sharing isn't available).
- A short tutorial for new players after the start screen: what the game is, the six attributes, the weekly
  check-in, quests, and how to connect an AI. Skip it any time; Settings → Show the tutorial brings it back.
- A six-stat radar chart at the top of the Character page. Hover or focus a corner to see that stat; select it for details.
- Terms of Use and Privacy Policy pages, linked from Settings and the sync section. They describe what the app stores
  today, including that synced check-in texts are not yet encrypted.

### Fixed

- ChatGPT check-ins failed because OpenAI shut down `gpt-5-mini`, the default model. The default is now `gpt-6-luna`,
  and saves still set to a shut-down model move to it.
- When an AI service says the chosen model doesn't exist, the message now says to pick another one in Settings.

## [1.2.1] - 2026-12-30

### Fixed

- Asking for a sign-in email too often now explains Supabase's hourly email limit instead of showing "email rate limit
  exceeded".

## [1.2.0] - 2026-12-30

### Fixed

- A change made just before closing or reloading the app (a check-in, signing out of sync) could be lost.
- Signing out of sync and reloading straight away could leave the device linked, so a later sign-in merged without
  asking first.

### Added

- Sync between phone and computer: sign in with the link we email you in Settings and the same character follows you.
  Works offline and merges changes made on two devices.

## [1.1.0] - 2026-12-30

### Added

- Choose the Game Master's AI in Settings: ChatGPT (default), Gemini or Claude. Each keeps its own API key and model.

### Changed

- An existing OpenAI key and model carry over to the new AI settings. Backups now leave out every AI key.

## [1.0.0] - 2026-12-29

First numbered release: the app as it has been running on `main`.

### Added

- Six attributes (Intelligence, Strength, Vitality, Creativity, Social, Discipline) with levels, XP, ranks and classes.
- Weekly check-in scored by a ChatGPT Game Master against an editable rule book, with yes/no follow-up questions,
  a per-stat weekly cap and a manual checklist mode.
- Quests: Game Master suggestions, weekly and one-time tasks, achievements and stat milestones.
- History chart and table, check-in undo and a full adventure log.
- Start and goodbye screens with two skins: Orbit (WebGL Earth) and Classic.
- Real-time game clock with a countdown to the weekly reset, level-up and achievement toasts.
- Installable offline PWA; data stays in the browser, with JSON backup export and import.
- Deploys to GitHub Pages and, optionally, Hostinger.

[Unreleased]: https://github.com/yingtaozheng/earth-online-2.0/compare/v1.9.0...HEAD
[1.9.0]: https://github.com/yingtaozheng/earth-online-2.0/compare/v1.8.1...v1.9.0
[1.8.1]: https://github.com/yingtaozheng/earth-online-2.0/compare/v1.8.0...v1.8.1
[1.8.0]: https://github.com/yingtaozheng/earth-online-2.0/compare/v1.7.0...v1.8.0
[1.7.0]: https://github.com/yingtaozheng/earth-online-2.0/compare/v1.6.0...v1.7.0
[1.6.0]: https://github.com/yingtaozheng/earth-online-2.0/compare/v1.5.0...v1.6.0
[1.5.0]: https://github.com/yingtaozheng/earth-online-2.0/compare/v1.4.0...v1.5.0
[1.4.0]: https://github.com/yingtaozheng/earth-online-2.0/compare/v1.3.0...v1.4.0
[1.3.0]: https://github.com/yingtaozheng/earth-online-2.0/compare/v1.2.1...v1.3.0
[1.2.1]: https://github.com/yingtaozheng/earth-online-2.0/compare/v1.2.0...v1.2.1
[1.2.0]: https://github.com/yingtaozheng/earth-online-2.0/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/yingtaozheng/earth-online-2.0/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/yingtaozheng/earth-online-2.0/releases/tag/v1.0.0
