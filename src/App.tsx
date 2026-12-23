import { useEffect, useState } from 'react';
import { GameClock } from './components/GameClock';
import { skinFor } from './components/skins';
import { Toasts } from './components/Toasts';
import { CharacterPage } from './pages/CharacterPage';
import { CheckInPage } from './pages/CheckInPage';
import { HistoryPage } from './pages/HistoryPage';
import { QuestsPage } from './pages/QuestsPage';
import { RulesPage } from './pages/RulesPage';
import { SettingsPage } from './pages/SettingsPage';
import { useGame } from './state/store';

const TABS = [
  { id: 'character', label: 'Character', icon: '⚔️' },
  { id: 'checkin', label: 'Check-in', icon: '🧙' },
  { id: 'quests', label: 'Quests', icon: '📜' },
  { id: 'history', label: 'History', icon: '📈' },
  { id: 'rules', label: 'Rules', icon: '📖' },
  { id: 'settings', label: 'Settings', icon: '⚙️' },
] as const;

export type Tab = (typeof TABS)[number]['id'];

const tabFromHash = (): Tab => {
  const h = window.location.hash.slice(1);
  return TABS.some((t) => t.id === h) ? (h as Tab) : 'character';
};

export function App() {
  const { state } = useGame();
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
  const skin = skinFor(state.settings.skin);

  // The page under the start screen must not scroll while the start screen is up.
  const covered = intro === 'showing' || intro === 'leaving';
  useEffect(() => {
    document.documentElement.classList.toggle('intro-up', covered);
  }, [covered]);

  if (intro === 'quit') return <skin.Quit onReturn={() => setIntro('showing')} />;
  const quit = () => {
    setIntro('quit');
    setBuilt(false);
  };
  return (
    <>
      {intro !== 'gone' && (
        <skin.Start onEnter={() => setIntro('leaving')} onDone={() => setIntro('gone')} onIdle={() => setBuilt(true)} />
      )}
      {(intro !== 'showing' || built) && (
        <Shell tab={tab} go={go} hidden={intro === 'showing'} onQuit={quit} onReplayIntro={() => setIntro('showing')} />
      )}
    </>
  );
}

function Shell({
  tab,
  go,
  hidden,
  onQuit,
  onReplayIntro,
}: {
  tab: Tab;
  go: (tab: Tab) => void;
  /** Under the start screen: built and laid out, but out of reach of focus, clicks and screen readers. */
  hidden: boolean;
  onQuit: () => void;
  onReplayIntro: () => void;
}) {
  return (
    <div className="app" inert={hidden}>
      <header className="topbar">
        <div className="brand">
          <img src="./icon.svg" alt="" />
          <div>
            EARTH ONLINE 2.0
            <small>Level up your real life</small>
          </div>
        </div>
        <GameClock />
        <button className="btn quit-btn" onClick={onQuit} title="Quit Earth Online">
          <span aria-hidden>⏻</span> Quit
        </button>
      </header>

      <nav className="nav" aria-label="Main">
        {TABS.map((t) => (
          <button key={t.id} aria-current={tab === t.id ? 'page' : undefined} onClick={() => go(t.id)}>
            <span className="icon" aria-hidden>
              {t.icon}
            </span>{' '}
            {t.label}
          </button>
        ))}
      </nav>

      <main>
        {tab === 'character' && <CharacterPage go={go} />}
        {tab === 'checkin' && <CheckInPage go={go} />}
        {tab === 'quests' && <QuestsPage go={go} />}
        {tab === 'history' && <HistoryPage />}
        {tab === 'rules' && <RulesPage />}
        {tab === 'settings' && <SettingsPage onReplayIntro={onReplayIntro} onQuit={onQuit} />}
      </main>
      <Toasts />
    </div>
  );
}
