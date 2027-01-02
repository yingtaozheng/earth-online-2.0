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
import { dateLocale, getLang, LANG_NAMES, LANGS, t as tr, type Lang } from '../i18n';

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
        <h2>{tr("Character")}</h2>
        <label>
          {tr("Name")}
          <input value={s.characterName} onChange={(e) => update({ characterName: e.target.value })} />
        </label>
        <span className="small muted">{tr("Adventure started ")}{new Date(s.startedAt).toLocaleDateString(dateLocale())}{tr('.')}</span>
      </section>

      <AiSection />

      <section className="card stack">
        <h2>{tr("Game")}</h2>
        <div className="field-row">
          <label>
            {tr("Week starts on")}
            <select value={s.weekStartsOn} onChange={(e) => update({ weekStartsOn: Number(e.target.value) as 0 | 1 })}>
              <option value={1}>{tr("Monday")}</option>
              <option value={0}>{tr("Sunday")}</option>
            </select>
          </label>
          <label>
            {tr("Max change per stat per week")}
            <input
              type="number"
              min={1}
              max={10}
              value={s.weeklyCapPerStat}
              onChange={(e) => update({ weeklyCapPerStat: Math.max(1, Math.min(10, Number(e.target.value) || 1)) })}
            />
          </label>
          <label>
            {tr("Language")}
            <select
              value={s.language ?? getLang()}
              onChange={(e) => update({ language: e.target.value as Lang })}
              data-language-picker
            >
              {LANGS.map((l) => (
                <option key={l} value={l} lang={l === 'zh' ? 'zh-CN' : 'en'}>
                  {LANG_NAMES[l]}
                </option>
              ))}
            </select>
          </label>
          <label>
            {tr("Theme")}
            <select value={s.theme} onChange={(e) => update({ theme: e.target.value as Settings['theme'] })}>
              <option value="auto">{tr("Match device")}</option>
              <option value="dark">{tr("Dark")}</option>
              <option value="light">{tr("Light")}</option>
            </select>
          </label>
        </div>
        <span className="small muted">{tr("Changing the week start moves past weeks by a day to match; nothing is lost.")}</span>
      </section>

      <section className="card stack">
        <h2>{tr("Start &amp; goodbye screens")}</h2>
        <div className="skin-list" role="radiogroup" aria-label={tr("Skin")}>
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
            {tr("Preview start screen")}
          </button>
          <button className="btn small" onClick={onQuit}>
            {tr("Preview goodbye screen")}
          </button>
          <button className="btn small" onClick={onShowTutorial}>
            {tr("Show the tutorial")}
          </button>
        </div>
      </section>

      {cloudEnabled && <CloudSection />}
      {cloudEnabled && <MembershipSection />}
      {cloudEnabled && <TierTable />}

      <DataSection />

      <p className="small muted">
        {state.sync
          ? tr("Your data is saved in this browser and in your account. A backup now and then is still a good idea.")
          : tr("Your data is saved in this browser only. Export a backup regularly.")}
      </p>
      <p className="small muted legal-links">
        <a href={LEGAL.terms} target="_blank" rel="noopener">
          {tr("Terms of Use")}
        </a>
        {' · '}
        <a href={LEGAL.privacy} target="_blank" rel="noopener">
          {tr("Privacy Policy")}
        </a>
        {' · '}
        <a href={`mailto:${EMAIL.support}?subject=${encodeURIComponent('Earth Online feedback')}`}>{tr("Send feedback")}</a>
        {' · '}
        <a className="app-version" href={RELEASE_URL} target="_blank" rel="noopener" title={tr("What's new in this version")}>
          {tr("Earth Online ")}{VERSION_LABEL}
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
      <h2 style={{ margin: 0 }}>{tr("🧙 Game Master AI")}</h2>
      <div className="ai-list" role="radiogroup" aria-label={tr("AI service")}>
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
                {id === 'earth' ? tr("No key needed") : AI_PROVIDERS[id].company}
                {id === DEFAULT_PROVIDER && tr(" · default")}
                {ai.keys[id] && tr(" · connected")}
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
      setStatus({ kind: 'ok', message: tr("Connected. {0} models available.", { 0: found.length }) });
    } catch (e) {
      setStatus({ kind: 'error', message: e instanceof AiError ? e.message : String(e) });
    }
  }

  const connected = Boolean(savedKey);

  return (
    <>
      <div className="spread">
        <strong>{provider.name}</strong>
        <span className={`chip ${connected ? 'good' : ''}`}>{connected ? tr("● Connected") : tr("○ Not connected")}</span>
      </div>
      <p className="small muted" style={{ margin: 0 }}>
        {tr("Paste an API key from")}{' '}
        <a href={provider.keyUrl} target="_blank" rel="noreferrer">
          {provider.keyUrl.replace('https://', '')}
        </a>
        {tr(". The key is stored only on this device and sent only to ")}{provider.company}{tr(". Your weekly text goes to")}{' '}
        {provider.company}{tr(" when you ask the Game Master. ")}{provider.company}{tr(" bills API use separately from any")}{' '}
        {provider.name}{tr(" subscription.")}
      </p>

      {connected ? (
        <div className="row">
          <span className="mono small">…{savedKey.slice(-4)}</span>
          <button className="btn small" disabled={status.kind === 'busy'} onClick={() => connect(savedKey)}>
            {status.kind === 'busy' ? tr("Testing…") : tr("Test connection")}
          </button>
          <button
            className="btn small danger"
            onClick={() => {
              dispatch({ type: 'updateAi', provider: id, key: '' });
              setStatus({ kind: 'idle' });
            }}
          >
            {tr("Remove key")}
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
            aria-label={tr("{0} API key", { 0: provider.company })}
          />
          <button className="btn primary" type="submit" disabled={!keyInput.trim() || status.kind === 'busy'}>
            {status.kind === 'busy' ? tr("Connecting…") : tr("Connect")}
          </button>
        </form>
      )}
      {status.message && <div className={`notice small ${status.kind === 'error' ? 'error' : ''}`}>{status.message}</div>}

      <label>
        {tr("Model")}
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
          {tr("Default ")}{provider.defaultModel}{tr(". Use \"Test connection\" to list the models your key can use.")}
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
      if (!confirm(tr("Replace all current data{0} with this backup?", { 0: everywhere }))) return;
      const next = normalizeState(parsed);
      next.settings.ai = state.settings.ai;
      dispatch({ type: 'replaceState', state: next });
      setMessage(tr("Imported {0} check-ins and {1} events.", { 0: next.checkins.length, 1: next.ledger.length }));
    } catch {
      setMessage(tr("That file is not a valid Earth Online backup."));
    }
  }

  return (
    <section className="card stack">
      <h2>{tr("Data")}</h2>
      <div className="row">
        <button className="btn" onClick={exportData}>
          {tr("Export backup")}
        </button>
        <button className="btn" onClick={() => fileRef.current?.click()}>
          {tr("Import backup")}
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
              tr("Start a brand-new character? All stats, history, tasks and custom rules on this device{0} will be erased.", { 0: everywhere }),
            ) &&
            dispatch({ type: 'resetAll' })
          }
        >
          {tr("New game")}
        </button>
      </div>
      {message && <div className="notice small">{message}</div>}
    </section>
  );
}
