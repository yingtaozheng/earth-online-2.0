// The app's version and release stage, shown on the start screens, in the top bar and in Settings.

/** From package.json at build time (vite.config.ts `define`). Release PRs bump it with `npm version`, so what the
 *  app shows always matches the tag and the GitHub release. Never write a version number by hand anywhere else. */
export const APP_VERSION: string = __APP_VERSION__;

/** Shown next to the version while the game is pre-launch. Set to null at the official launch. */
export const APP_STAGE: 'Beta' | null = 'Beta';

/** "Ver 1.5.1 Beta" */
export const VERSION_LABEL = `Ver ${APP_VERSION}${APP_STAGE ? ` ${APP_STAGE}` : ''}`;

/** This version's notes on the site's own "What's new" page (changelog.html, built from CHANGELOG.md), which works
 *  whether or not the GitHub repository is public. */
export const RELEASE_URL = `./changelog.html#v${APP_VERSION.replace(/\./g, '-')}`;
