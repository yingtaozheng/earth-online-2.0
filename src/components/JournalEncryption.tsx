import { useState } from 'react';
import { decodeCode, newRecoveryCode, storedCode } from '../lib/journalCrypto';
import { useSync } from '../state/sync';
import { t as tr } from '../i18n';

const sameCode = (a: string, b: string) => {
  const x = decodeCode(a);
  const y = decodeCode(b);
  return Boolean(x && y && x.every((v, i) => v === y[i]));
};

function download(code: string) {
  const text = `Earth Online recovery code\n\n${code}\n\nYou need this code to read your journals on a new device.\nKeep it somewhere safe, such as a password manager. Nobody else can recover it for you.\n`;
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: 'earth-online-recovery-code.txt' });
  a.click();
  URL.revokeObjectURL(url);
}

function CodeBox({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="stack" style={{ gap: 8 }}>
      <code className="recovery-code" data-recovery-code>
        {code.split('-').map((g, i) => (
          <span key={i}>{g}</span>
        ))}
      </code>
      <div className="row">
        <button
          type="button"
          className="btn small"
          onClick={() => navigator.clipboard?.writeText(code).then(() => setCopied(true), () => setCopied(false))}
        >
          {copied ? tr("Copied") : tr("Copy")}
        </button>
        <button type="button" className="btn small" onClick={() => download(code)}>
          {tr("Download as a file")}
        </button>
      </div>
    </div>
  );
}

/** Settings → Sync: journal encryption (lib/journalCrypto.ts). Off, being set up, on, or locked on this device. */
export function JournalEncryption() {
  const { journal, encryptJournals, stopEncrypting, unlock, status } = useSync();
  const [step, setStep] = useState<'idle' | 'show' | 'confirm'>('idle');
  const [code, setCode] = useState('');
  const [typed, setTyped] = useState('');
  const [reveal, setReveal] = useState(false);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);

  if (status === 'locked') {
    return (
      <form
        className="notice stack"
        data-journal="locked"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setProblem('');
          const ok = await unlock(typed);
          setBusy(false);
          if (ok) setTyped('');
          else setProblem(tr("That is not the recovery code for this account. Check it and try again."));
        }}
      >
        <strong>{tr("🔒 Enter your recovery code to sync this device")}</strong>
        <span className="small">
          {tr("Your journals are encrypted, and this device doesn't have the code yet. Until you enter it, this device keeps playing on its own and uploads nothing. You saved the code when you turned encryption on; another device of yours can show it under Settings → Sync.")}
        </span>
        <div className="row">
          <input
            className="mono"
            aria-label={tr("Recovery code")}
            placeholder={tr("Recovery code")}
            autoComplete="off"
            spellCheck={false}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            style={{ flex: 1, minWidth: 220 }}
          />
          <button className="btn primary" disabled={busy || !decodeCode(typed)}>
            {tr("Unlock")}
          </button>
        </div>
        {problem && <span className="small" role="alert">{problem}</span>}
      </form>
    );
  }

  if (journal.on) {
    const stored = journal.hasKey ? storedCode() : null;
    return (
      <div className="stack journal-lock" data-journal="on">
        <strong>{tr("🔒 Your journals are encrypted")}</strong>
        <span className="small muted">
          {tr("What you write each week and the Game Master's notes are encrypted on this device before they upload, so nobody else can read them, including whoever runs Earth Online. Stats, tasks and rules stay readable so sync works. Backups you export are not encrypted.")}
        </span>
        {reveal && stored && <CodeBox code={stored.code} />}
        <div className="row">
          {stored && (
            <button type="button" className="btn small" onClick={() => setReveal((r) => !r)}>
              {reveal ? tr("Hide recovery code") : tr("Show recovery code")}
            </button>
          )}
          <button
            type="button"
            className="btn small"
            onClick={() =>
              confirm(tr("Stop encrypting? Your journals will upload readable again, and this device forgets the recovery code.")) &&
              stopEncrypting()
            }
          >
            {tr("Stop encrypting")}
          </button>
        </div>
      </div>
    );
  }

  if (step === 'idle') {
    return (
      <div className="stack journal-lock" data-journal="off">
        <strong>{tr("🔓 Journal encryption is off")}</strong>
        <span className="small muted">
          {tr("Turn it on and what you write each week is encrypted on your devices before it uploads. Only your devices can read it, with a recovery code that you keep.")}
        </span>
        <div className="row">
          <button
            type="button"
            className="btn small"
            onClick={() => {
              setCode(newRecoveryCode());
              setTyped('');
              setProblem('');
              setStep('show');
            }}
          >
            {tr("Encrypt my journals")}
          </button>
        </div>
      </div>
    );
  }

  if (step === 'show') {
    return (
      <div className="notice stack" data-journal="setup">
        <strong>{tr("Step 1 of 2: save your recovery code")}</strong>
        <span className="small">
          {tr("You'll need this code to read your journals on another device. Keep it somewhere safe, such as a password manager. If you lose it and all your devices, your journals in the cloud can't be read by anyone, us included; your stats are not affected.")}
        </span>
        <CodeBox code={code} />
        <div className="row">
          <button type="button" className="btn primary" onClick={() => setStep('confirm')}>
            {tr("I've saved it")}
          </button>
          <button type="button" className="btn" onClick={() => setStep('idle')}>
            {tr("Cancel")}
          </button>
        </div>
      </div>
    );
  }

  return (
    <form
      className="notice stack"
      data-journal="confirm"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!sameCode(typed, code)) return setProblem(tr("That doesn't match the code. Check it and try again."));
        setBusy(true);
        await encryptJournals(code);
        setBusy(false);
        setStep('idle');
      }}
    >
      <strong>{tr("Step 2 of 2: type the code to confirm")}</strong>
      <span className="small">{tr("This makes sure you saved it correctly. Paste it or type it; dashes and case don't matter.")}</span>
      <div className="row">
        <input
          className="mono"
          aria-label={tr("Confirm recovery code")}
          placeholder={tr("Recovery code")}
          autoComplete="off"
          spellCheck={false}
          value={typed}
          onChange={(e) => {
            setTyped(e.target.value);
            setProblem('');
          }}
          style={{ flex: 1, minWidth: 220 }}
        />
        <button className="btn primary" disabled={busy}>
          {tr("Turn on encryption")}
        </button>
        <button type="button" className="btn" onClick={() => setStep('show')}>
          {tr("Back")}
        </button>
      </div>
      {problem && <span className="small" role="alert">{problem}</span>}
    </form>
  );
}
