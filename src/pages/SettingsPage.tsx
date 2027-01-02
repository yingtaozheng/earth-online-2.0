import { useRef, useState } from 'react';
import { AI_PROVIDERS, AVAILABLE_PROVIDERS, AiError, DEFAULT_PROVIDER } from '../lib/ai';
import { EarthAiPanel } from '../components/EarthAiPanel';
import { normalizeState, toBackup } from '../lib/save';
import { useGame } from '../state/store';
import { EMAIL, LEGAL } from '../data/legal';
import { cloudEnabled } from '../data/cloud';
import { CloudSection } from './CloudSection';
import { MembershipSection } from '../components/MembershipSection';
import { TierTable } from '../components/TierTable';
import { SKINS } from '../components/skins';
import type { AiProviderId, Settings, SkinId } from '../types';
import { SKIN_IDS } from '../types';
import { RELEASE_URL, VERSION_LABEL } from '../data/app';

export function SettingsPage({
  onReplayIntro,
  onQuit,
  onShowTutorial,
}: {
  onReplayIntro: () => void;
  onQuit: () => void;
  onShowTutorial: () => void;
}) {
  const { state, dispatch } = useGame();
  const s = state.settings;
  const update = (patch: Partial<Settings>) => dispatch({ type: 'updateSettings', patch });

  return (
    <div className="stack" style={{ gap: 20 }}>
      <section className="card stack">
        <h2>Character</h2>
        <label>
          Name
          <input value={s.characterName} onChange={(e) => update({ characterName: e.target.value })} />
        </label>
        <span className="small muted">Adventure started {new Date(s.startedAt).toLocaleDateString()}.</span>
      </section>

      <AiSection />

      <section className="card stack">
        <h2>Game</h2>
        <div className="field-row">
          <label>
            Week starts on
            <select value={s.weekStartsOn} onChange={(e) => update({ weekStartsOn: Number(e.target.value) as 0 | 1 })}>
              <option value={1}>Monday</option>
              <option value={0}>Sunday</option>
            </select>
          </label>
          <label>
            Max change per stat per week
            <input
              type="number"
              min={1}
              max={10}
              value={s.weeklyCapPerStat}
              onChange={(e) => update({ weeklyCapPerStat: Math.max(1, Math.min(10, Number(e.target.value) || 1)) })}
            />
          </label>
          <label>
            Theme
            <select value={s.theme} onChange={(e) => update({ theme: e.target.value as Settings['theme'] })}>
              <option value="auto">Match device</option>
              <option value="dark">Dark</option>
              <option value="light">Light</option>
            </select>
          </label>
        </div>
        <span className="small muted">Changing the week start moves past weeks by a day to match; nothing is lost.</span>
      </section>

      <section className="card stack">
        <h2>Start &amp; goodbye screens</h2>
        <div className="skin-list" role="radiogroup" aria-label="Skin">
          {SKIN_IDS.map((id: SkinId) => (
            <button
              key={id}
              role="radio"
              aria-checked={s.skin === id}
              className={`skin-option skin-${id}`}
              onClick={() => update({ skin: id })}
            >
              <span className="skin-swatch" aria-hidden />
              <span className="stack" style={{ gap: 2 }}>
                <strong>{SKINS[id].name}</strong>
                <span className="small muted">{SKINS[id].description}</span>
              </span>
            </button>
          ))}
        </div>
        <div className="row">
          <button className="btn small" onClick={onReplayIntro}>
            Preview start screen
          </button>
          <button className="btn small" onClick={onQuit}>
            Preview goodbye screen
          </button>
          <button className="btn small" onClick={onShowTutorial}>
            Show the tutorial
          </button>
        </div>
      </section>

      {cloudEnabled && <CloudSection />}
      {cloudEnabled && <MembershipSection />}
      {cloudEnabled && <TierTable />}

      <DataSection />

      <p className="small muted">
        {state.sync
          ? 'Your data is saved in this browser and in your account. A backup now and then is still a good idea.'
          : 'Your data is saved in this browser only. Export a backup regularly.'}
      </p>
      <p className="small muted legal-links">
        <a href={LEGAL.terms} target="_blank" rel="noopener">
          Terms of Use
        </a>
        {' · '}
        <a href={LEGAL.privacy} target="_blank" rel="noopener">
          Privacy Policy
        </a>
        {' · '}
        <a href={`mailto:${EMAIL.support}?subject=${encodeURIComponent('Earth Online feedback')}`}>Send feedback</a>
        {' · '}
        <a className="app-version" href={RELEASE_URL} target="_blank" rel="noopener" title="What's new in this version">
          Earth Online {VERSION_LABEL}
        </a>
      </p>
    </div>
  );
}

function AiSection() {
  const { state, dispatch } = useGame();
  const { ai } = state.settings;
  return (
    <section className="card stack">
      <h2 style={{ margin: 0 }}>🧙 Game Master AI</h2>
      <div className="ai-list" role="radiogroup" aria-label="AI service">
        {AVAILABLE_PROVIDERS.map((id) => (
          <button
            key={id}
            role="radio"
            aria-checked={ai.provider === id}
            className="skin-option"
            onClick={() => dispatch({ type: 'chooseAi', provider: id })}
          >
            <span className="stack" style={{ gap: 2 }}>
              <strong>{AI_PROVIDERS[id].name}</strong>
              <span className="small muted">
                {id === 'earth' ? 'No key needed' : AI_PROVIDERS[id].company}
                {id === DEFAULT_PROVIDER && ' · default'}
                {ai.keys[id] && ' · connected'}
              </span>
            </span>
          </button>
        ))}
      </div>
      {/* Keyed so a half-typed key or an old test result never carries over to another service. */}
      {ai.provider === 'earth' ? <EarthAiPanel /> : <ProviderPanel key={ai.provider} id={ai.provider} />}
    </section>
  );
}

function ProviderPanel({ id }: { id: AiProviderId }) {
  const { state, dispatch } = useGame();
  const provider = AI_PROVIDERS[id];
  const savedKey = state.settings.ai.keys[id];
  const [keyInput, setKeyInput] = useState('');
  const [status, setStatus] = useState<{ kind: 'idle' | 'busy' | 'ok' | 'error'; message?: string }>({ kind: 'idle' });
  const [models, setModels] = useState<string[]>([]);

  async function connect(key: string) {
    setStatus({ kind: 'busy' });
    try {
      const found = await provider.listModels(key);
      setModels(found);
      dispatch({ type: 'updateAi', provider: id, key });
      setKeyInput('');
      setStatus({ kind: 'ok', message: `Connected. ${found.length} models available.` });
    } catch (e) {
      setStatus({ kind: 'error', message: e instanceof AiError ? e.message : String(e) });
    }
  }

  const connected = Boolean(savedKey);

  return (
    <>
      <div className="spread">
        <strong>{provider.name}</strong>
        <span className={`chip ${connected ? 'good' : ''}`}>{connected ? '● Connected' : '○ Not connected'}</span>
      </div>
      <p className="small muted" style={{ margin: 0 }}>
        Paste an API key from{' '}
        <a href={provider.keyUrl} target="_blank" rel="noreferrer">
          {provider.keyUrl.replace('https://', '')}
        </a>
        . The key is stored only on this device and sent only to {provider.company}. Your weekly text goes to{' '}
        {provider.company} when you ask the Game Master. {provider.company} bills API use separately from any{' '}
        {provider.name} subscription.
      </p>

      {connected ? (
        <div className="row">
          <span className="mono small">…{savedKey.slice(-4)}</span>
          <button className="btn small" disabled={status.kind === 'busy'} onClick={() => connect(savedKey)}>
            {status.kind === 'busy' ? 'Testing…' : 'Test connection'}
          </button>
          <button
            className="btn small danger"
            onClick={() => {
              dispatch({ type: 'updateAi', provider: id, key: '' });
              setStatus({ kind: 'idle' });
            }}
          >
            Remove key
          </button>
        </div>
      ) : (
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            if (keyInput.trim()) connect(keyInput.trim());
          }}
        >
          <input
            type="password"
            autoComplete="off"
            placeholder={provider.keyPlaceholder}
            value={keyInput}
            onChange={(e) => setKeyInput(e.target.value)}
            style={{ flex: 1, minWidth: 200 }}
            aria-label={`${provider.company} API key`}
          />
          <button className="btn primary" type="submit" disabled={!keyInput.trim() || status.kind === 'busy'}>
            {status.kind === 'busy' ? 'Connecting…' : 'Connect'}
          </button>
        </form>
      )}
      {status.message && <div className={`notice small ${status.kind === 'error' ? 'error' : ''}`}>{status.message}</div>}

      <label>
        Model
        <input
          list="model-options"
          value={state.settings.ai.models[id]}
          onChange={(e) =>
            dispatch({ type: 'updateAi', provider: id, model: e.target.value.trim() || provider.defaultModel })
          }
        />
        <datalist id="model-options">
          {models.map((m) => (
            <option key={m} value={m} />
          ))}
        </datalist>
        <span className="small muted">
          Default {provider.defaultModel}. Use "Test connection" to list the models your key can use.
        </span>
      </label>
    </>
  );
}

function DataSection() {
  const { state, dispatch } = useGame();
  const fileRef = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState('');
  const everywhere = state.sync ? ' and on your other synced devices' : '';

  function exportData() {
    const blob = new Blob([JSON.stringify(toBackup(state), null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `earth-online-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  async function importData(file: File) {
    try {
      const parsed = JSON.parse(await file.text());
      if (!confirm(`Replace all current data${everywhere} with this backup?`)) return;
      const next = normalizeState(parsed);
      next.settings.ai = state.settings.ai;
      dispatch({ type: 'replaceState', state: next });
      setMessage(`Imported ${next.checkins.length} check-ins and ${next.ledger.length} events.`);
    } catch {
      setMessage('That file is not a valid Earth Online backup.');
    }
  }

  return (
    <section className="card stack">
      <h2>Data</h2>
      <div className="row">
        <button className="btn" onClick={exportData}>
          Export backup
        </button>
        <button className="btn" onClick={() => fileRef.current?.click()}>
          Import backup
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) importData(f);
            e.target.value = '';
          }}
        />
        <button
          className="btn danger"
          onClick={() =>
            confirm(
              `Start a brand-new character? All stats, history, tasks and custom rules on this device${everywhere} will be erased.`,
            ) &&
            dispatch({ type: 'resetAll' })
          }
        >
          New game
        </button>
      </div>
      {message && <div className="notice small">{message}</div>}
    </section>
  );
}
