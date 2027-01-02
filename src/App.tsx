import { useEffect, useState, type CSSProperties } from 'react';
import { GameClock } from './components/GameClock';
import { skinFor } from './components/skins';
import { prefersReducedMotion } from './components/skins/shared';
import { Toasts } from './components/Toasts';
import { Tutorial } from './components/Tutorial';
import { shouldShowTutorial } from './lib/tutorial';
import { CharacterPage } from './pages/CharacterPage';
import { CheckInPage } from './pages/CheckInPage';
import { HistoryPage } from './pages/HistoryPage';
import { QuestsPage } from './pages/QuestsPage';
import { RulesPage } from './pages/RulesPage';
import { SettingsPage } from './pages/SettingsPage';
import { useGame } from './state/store';
import { APP_STAGE, VERSION_LABEL } from './data/app';
import { detectLang, setLang, t as tr } from './i18n';

const TABS = [
  { id: 'character', label: 'Character', icon: '⚔️' },
  { id: 'checkin', label: 'Check-in', icon: '🧙' },
  { id: 'quests', label: 'Quests', icon: '📜' },
  { id: 'history', label: 'History', icon: '📈' },
  { id: 'rules', label: 'Rules', icon: '📖' },
  { id: 'settings', label: 'Settings', icon: '⚙️' },
] as const;

export type Tab = (typeof TABS)[number]['id'];

/** How the game page leaves when quitting with a zooming skin. Matches `page-away` in styles.css. */
type PageAway = 'held' | 'zooming' | 'gone';
const PAGE_AWAY_MS = 1000;
/** If the goodbye scene never reports in (e.g. a very slow start), zoom anyway after this long. */
const SCENE_WAIT_MS = 1500;

const tabFromHash = (): Tab => {
  const h = window.location.hash.slice(1);
  return TABS.some((t) => t.id === h) ? (h as Tab) : 'character';
};

export function App() {
  const { state } = useGame();
  // The language is set before anything below renders; a change re-renders the whole tree (no memoised parts).
  setLang(state.settings.language ?? detectLang());
  const [tab, setTab] = useState<Tab>(tabFromHash);

  useEffect(() => {
    const onHash = () => setTab(tabFromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    if (state.settings.theme === 'auto') root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', state.settings.theme);
  }, [state.settings.theme]);

  const go = (next: Tab) => {
    window.location.hash = next;
    window.scrollTo({ top: 0 });
  };

  // The start screen covers the app on every launch; the app mounts underneath as it fades out.
  // Quitting swaps the app for the goodbye screen; coming back replays the start screen.
  // To keep Continue smooth, the app is built while the player reads the title (`onIdle`),
  // inert and hidden under the start screen, rather than in the middle of the exit animation.
  const [intro, setIntro] = useState<'showing' | 'leaving' | 'gone' | 'quit'>('showing');
  const [built, setBuilt] = useState(false);
  // The first-run tutorial waits for the start screen to finish, then shows once on this device.
  const [tutorial, setTutorial] = useState(false);
  const [tutorialChecked, setTutorialChecked] = useState(false);
  useEffect(() => {
    if (intro !== 'gone' || tutorialChecked) return;
    setTutorialChecked(true);
    if (shouldShowTutorial(state)) setTutorial(true);
  }, [intro, tutorialChecked, state]);
  const skin = skinFor(state.settings.skin);

  // The page under the start screen must not scroll while the start screen is up.
  const covered = intro === 'showing' || intro === 'leaving';
  useEffect(() => {
    document.documentElement.classList.toggle('intro-up', covered);
  }, [covered]);

  // Quitting with a zooming skin keeps the page on top of the goodbye screen until the scene is
  // drawn, then shrinks it away into the planet.
  const [away, setAway] = useState<PageAway>('gone');
  const [scrollAtQuit, setScrollAtQuit] = useState(0);
  useEffect(() => {
    if (away === 'gone') return;
    const timer = setTimeout(() => setAway(away === 'held' ? 'zooming' : 'gone'), away === 'held' ? SCENE_WAIT_MS : PAGE_AWAY_MS);
    return () => clearTimeout(timer);
  }, [away]);

  const quit = () => {
    setScrollAtQuit(window.scrollY);
    setAway(skin.quitFromPage === 'zoom' && !prefersReducedMotion() ? 'held' : 'gone');
    setIntro('quit');
    setBuilt(false);
  };

  const quitting = intro === 'quit';
  const showShell = quitting ? away !== 'gone' : intro !== 'showing' || built;
  // Same position in both trees below, so the page is not rebuilt when the goodbye screen appears.
  const shell = showShell && (
    <Shell
      tab={tab}
      go={go}
      hidden={intro === 'showing' || quitting}
      away={quitting ? away : undefined}
      scroll={scrollAtQuit}
      onQuit={quit}
      onReplayIntro={() => setIntro('showing')}
      onShowTutorial={() => setTutorial(true)}
    />
  );
  if (quitting) {
    return (
      <>
        <skin.Quit onReturn={() => setIntro('showing')} onScene={() => setAway((a) => (a === 'held' ? 'zooming' : a))} />
        {shell}
      </>
    );
  }
  return (
    <>
      {intro !== 'gone' && (
        <skin.Start onEnter={() => setIntro('leaving')} onDone={() => setIntro('gone')} onIdle={() => setBuilt(true)} />
      )}
      {shell}
      {intro === 'gone' && tutorial && <Tutorial go={go} onClose={() => setTutorial(false)} />}
    </>
  );
}

function Shell({
  tab,
  go,
  hidden,
  away,
  scroll,
  onQuit,
  onReplayIntro,
  onShowTutorial,
}: {
  tab: Tab;
  go: (tab: Tab) => void;
  /** Under the start screen: built and laid out, but out of reach of focus, clicks and screen readers. */
  hidden: boolean;
  /** Quitting: the page lies on top of the goodbye screen ('held'), then shrinks away ('zooming'). */
  away?: PageAway;
  /** Scroll position when Quit was pressed, so the page does not jump when it is lifted off. */
  scroll: number;
  onQuit: () => void;
  onReplayIntro: () => void;
  onShowTutorial: () => void;
}) {
  return (
    <div
      className={away ? `page away ${away}` : 'page'}
      style={away ? ({ '--page-scroll': `${-scroll}px` } as CSSProperties) : undefined}
    >
      <div className="app" inert={hidden}>
        <header className="topbar">
          <div className="brand">
            <img src="./icon.svg" alt="" />
            <div>
              {tr("EARTH ONLINE 2.0")}
              {APP_STAGE && (
                <span className="stage-tag" title={VERSION_LABEL}>
                  {APP_STAGE}
                </span>
              )}
              <small>{tr("Level up your real life")}</small>
            </div>
          </div>
          <GameClock />
          <button className="btn quit-btn" onClick={onQuit} title={tr("Quit Earth Online")}>
            <span aria-hidden>⏻</span>{tr(" Quit")}
          </button>
        </header>

        <nav className="nav" aria-label={tr("Main")}>
          {TABS.map((t) => (
            <button key={t.id} aria-current={tab === t.id ? 'page' : undefined} onClick={() => go(t.id)}>
              <span className="icon" aria-hidden>
                {t.icon}
              </span>{' '}
              {tr(t.label)}
            </button>
          ))}
        </nav>

        <main>
          {tab === 'character' && <CharacterPage go={go} />}
          {tab === 'checkin' && <CheckInPage go={go} />}
          {tab === 'quests' && <QuestsPage go={go} />}
          {tab === 'history' && <HistoryPage />}
          {tab === 'rules' && <RulesPage />}
          {tab === 'settings' && <SettingsPage onReplayIntro={onReplayIntro} onQuit={onQuit} onShowTutorial={onShowTutorial} />}
        </main>
        <Toasts />
      </div>
    </div>
  );
}
