// Chinese and English (roadmap §10.2). No library: `t()` takes the English text itself as the key and returns the
// Chinese translation from zh.ts when the game is in Chinese, or the English text when there is none. Because the
// key is the text, default rules, tasks and achievements a player never edited translate too, and anything not yet
// translated simply shows in English.
//
// The language is `settings.language` (synced with the save); until a player picks one, it follows the browser.
// <LanguageProvider> (App.tsx) sets it before the app renders and keys the app by language, so everything re-renders.

import { ZH } from './zh';

export const LANGS = ['en', 'zh'] as const;
export type Lang = (typeof LANGS)[number];
/** Each language in its own name, as language pickers should show them. */
export const LANG_NAMES: Record<Lang, string> = { en: 'English', zh: '中文' };

let current: Lang = 'en';

/** The browser's preferred language, if it is one we have: any Chinese → zh, everything else → en. */
export function detectLang(languages: readonly string[] = typeof navigator === 'undefined' ? [] : navigator.languages ?? [navigator.language]): Lang {
  for (const l of languages) {
    const code = l.toLowerCase();
    if (code.startsWith('zh')) return 'zh';
    if (code.startsWith('en')) return 'en';
  }
  return 'en';
}

export function setLang(lang: Lang) {
  current = lang;
  if (typeof document !== 'undefined') document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
}

export const getLang = () => current;

// Full-width punctuation takes no space beside it in Chinese.
const FULL_WIDTH_START = /^[，。；：！？、（）「」『』《》—…]/;
const FULL_WIDTH_END = /[，。；：！？、（）「」『』《》—…]$/;

/**
 * The text in the current language. `{name}` placeholders are filled from `vars`. Spaces around the English key
 * (JSX text next to an element) are kept, except beside Chinese full-width punctuation.
 */
export function t(text: string, vars?: Record<string, string | number | null | undefined>): string {
  let out = text;
  if (current === 'zh') {
    const key = text.trim();
    const zh = ZH[key];
    if (zh !== undefined) {
      const lead = text.startsWith(' ') && !FULL_WIDTH_START.test(zh) ? ' ' : '';
      const trail = text.endsWith(' ') && !FULL_WIDTH_END.test(zh) ? ' ' : '';
      out = lead + zh + trail;
    }
  }
  if (vars) out = out.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
  return out;
}

/** The Game Master's instruction for the language of everything it writes for the player. */
export function replyLanguageRule(lang: Lang = current): string {
  return lang === 'zh'
    ? 'Write every text meant for the player (summary, reasons, questions, quest titles and reasons) in Simplified Chinese.'
    : 'Write every text meant for the player in English.';
}

/** History titles are stored in English (they are data); this shows their fixed part in the current language. */
export function eventTitle(title: string): string {
  const m = title.match(/^(Task complete|Achievement unlocked): (.*)$/);
  if (m) return t(`${m[1]}: {0}`, { 0: t(m[2]) });
  return t(title);
}

/** The locale for dates: Chinese in Chinese, otherwise the browser's own (or British English if it is Chinese). */
export function dateLocale(): string | undefined {
  if (current === 'zh') return 'zh-CN';
  return typeof navigator !== 'undefined' && navigator.language?.toLowerCase().startsWith('zh') ? 'en-GB' : undefined;
}
