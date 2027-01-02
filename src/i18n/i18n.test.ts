import { afterEach, describe, expect, it } from 'vitest';
import { detectLang, eventTitle, replyLanguageRule, setLang, t } from './index';
import { ZH } from './zh';

afterEach(() => setLang('en'));

// Every game source file (not the admin console or tests), as text.
const SOURCES = import.meta.glob(['../**/*.{ts,tsx}', '!../admin/**', '!../**/*.test.ts'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

describe('i18n', () => {
  it('follows the browser: any Chinese → zh, otherwise en', () => {
    expect(detectLang(['zh-CN'])).toBe('zh');
    expect(detectLang(['zh-TW', 'en'])).toBe('zh');
    expect(detectLang(['en-GB', 'zh-CN'])).toBe('en');
    expect(detectLang(['fr-FR'])).toBe('en');
    expect(detectLang([])).toBe('en');
  });

  it('returns English unchanged, and Chinese when the game is in Chinese', () => {
    expect(t('Send to Game Master')).toBe('Send to Game Master');
    setLang('zh');
    expect(t('Send to Game Master')).toBe('发给 GM');
    expect(t('A text nobody translated')).toBe('A text nobody translated');
  });

  it('fills placeholders in either language', () => {
    expect(t('Level up! You are now Lv {0}', { 0: 5 })).toBe('Level up! You are now Lv 5');
    setLang('zh');
    expect(t('Level up! You are now Lv {0}', { 0: 5 })).toBe('升级了！你现在是 Lv 5');
  });

  it('keeps spaces around fragments, except beside Chinese punctuation', () => {
    setLang('zh');
    expect(t('Signed in as ')).toBe('已登录：');
    expect(t(' (not signed in)')).toBe('（未登录）');
    expect(t('Tip: ')).toBe('提示：');
  });

  it('translates the fixed part of stored history titles', () => {
    setLang('zh');
    expect(eventTitle('Task complete: Read 30 pages of a book')).toBe('完成任务：读 30 页书');
    expect(eventTitle('Task complete: my own task')).toBe('完成任务：my own task');
    expect(eventTitle('Weekly check-in (Game Master)')).toBe('每周打卡（GM）');
  });

  it('tells the Game Master which language to write in', () => {
    expect(replyLanguageRule('zh')).toMatch(/Simplified Chinese/);
    expect(replyLanguageRule('en')).toMatch(/English/);
  });

  it('has a Chinese translation for every literal text the game shows', () => {
    const missing = new Set<string>();
    for (const [file, src] of Object.entries(SOURCES)) {
      for (const m of src.matchAll(/\btr?\((["'])((?:\\.|(?!\1).)*)\1/g)) {
        const key = m[2].replace(/\\(["'\\])/g, '$1').trim();
        if (/[A-Za-z]{2}/.test(key) && !(key in ZH)) missing.add(`${file}: ${key}`);
      }
    }
    expect(Object.keys(SOURCES).length).toBeGreaterThan(40);
    expect([...missing]).toEqual([]);
  });

  it('keeps every placeholder in every translation', () => {
    const bad = Object.entries(ZH).filter(([en, zh]) => {
      const holes = (s: string) => (s.match(/\{\d+\}/g) ?? []).sort().join();
      return holes(en) !== holes(zh);
    });
    expect(bad).toEqual([]);
  });
});
