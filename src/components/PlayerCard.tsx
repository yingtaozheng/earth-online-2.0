import { useEffect, useState } from 'react';
import { STAT_LIST } from '../data/defaults';
import { fetchProfile } from '../lib/cloud';
import { PASS_TITLES } from '../lib/membership';
import { isGenesis, memberSince, playerTitle, type PlayerProfile } from '../lib/player';
import { classTitle, rankTitle } from '../lib/scoring';
import { useMembership } from '../state/membership';
import { useCharacter, useGame } from '../state/store';
import type { StatValues } from '../types';
import { t as tr } from '../i18n';

interface CardData {
  profile: PlayerProfile;
  name: string;
  title: string;
  stats: StatValues;
  site: string;
  /** "Beta Tester Pass" and the like; none on Free. */
  pass: string | null;
}

const WIDTH = 1080;
const HEIGHT = 1350;

/** The player card as a picture to share: number, name, title, member year and the six stats as a radar. */
export function drawCard(canvas: HTMLCanvasElement, card: CardData) {
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const css = getComputedStyle(document.documentElement);
  const color = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
  const surface = color('--surface', '#1a1a19');
  const text = color('--text', '#f0efec');
  const text2 = color('--text-2', '#c3c2b7');
  const grid = color('--grid', '#2c2c2a');
  const accent = color('--accent', '#f2b63c');
  const font = color('--font', 'system-ui, sans-serif');

  ctx.fillStyle = surface;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  ctx.strokeStyle = accent;
  ctx.lineWidth = 12;
  ctx.strokeRect(36, 36, WIDTH - 72, HEIGHT - 72);

  ctx.textAlign = 'center';
  ctx.fillStyle = accent;
  ctx.font = `800 54px ${font}`;
  ctx.fillText(`🌍 ${playerTitle(card.profile.playerNo)}`, WIDTH / 2, 170);
  ctx.fillStyle = text;
  ctx.font = `800 88px ${font}`;
  ctx.fillText(card.name, WIDTH / 2, 290, WIDTH - 160);
  ctx.fillStyle = text2;
  ctx.font = `600 44px ${font}`;
  ctx.fillText(card.title, WIDTH / 2, 360, WIDTH - 160);
  ctx.fillText(tr("Member since {0}{1}", { 0: memberSince(card.profile), 1: card.pass ? ` · ${card.pass}` : '' }), WIDTH / 2, 420, WIDTH - 160);

  // The six stats, the same shape as the Character page radar.
  const cx = WIDTH / 2;
  // Labels sit 70px outside the ring: keep the top one clear of the member line and the bottom one off the footer.
  const cy = 820;
  const r = 240;
  const scale = Math.max(20, Math.ceil(Math.max(...Object.values(card.stats)) / 10) * 10);
  const at = (i: number, f: number, radius = r) => {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / STAT_LIST.length;
    return [cx + Math.cos(a) * radius * f, cy + Math.sin(a) * radius * f] as const;
  };
  ctx.strokeStyle = grid;
  ctx.lineWidth = 2;
  for (const ring of [0.25, 0.5, 0.75, 1]) {
    ctx.beginPath();
    STAT_LIST.forEach((_, i) => ctx.lineTo(...at(i, ring)));
    ctx.closePath();
    ctx.stroke();
  }
  const fractions = STAT_LIST.map((s) => Math.min(1, card.stats[s.id] / scale));
  ctx.beginPath();
  fractions.forEach((f, i) => ctx.lineTo(...at(i, f)));
  ctx.closePath();
  ctx.globalAlpha = 0.15;
  ctx.fillStyle = accent;
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.strokeStyle = accent;
  ctx.lineWidth = 6;
  ctx.lineJoin = 'round';
  ctx.stroke();
  STAT_LIST.forEach((s, i) => {
    const [x, y] = at(i, fractions[i]);
    ctx.beginPath();
    ctx.arc(x, y, 14, 0, Math.PI * 2);
    ctx.fillStyle = color(`--stat-${s.id}`, accent);
    ctx.fill();
    ctx.lineWidth = 6;
    ctx.strokeStyle = surface;
    ctx.stroke();
    const [lx, ly] = at(i, 1, r + 70);
    ctx.fillStyle = text2;
    ctx.font = `700 34px ${font}`;
    ctx.fillText(`${s.icon} ${s.abbr}`, lx, ly - 6);
    ctx.fillStyle = text;
    ctx.font = `800 42px ${font}`;
    ctx.fillText(String(card.stats[s.id]), lx, ly + 40);
  });

  ctx.fillStyle = text2;
  ctx.font = `600 36px ${font}`;
  ctx.fillText(card.site, WIDTH / 2, HEIGHT - 80);
}

const toBlob = (canvas: HTMLCanvasElement) =>
  new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));

/** Settings → sync: the signed-in player's number, with a picture to share or save. */
export function PlayerCardSection({ userId }: { userId: string }) {
  const { state } = useGame();
  const { stats, level } = useCharacter();
  const [profile, setProfile] = useState<PlayerProfile | null>(null);
  const membership = useMembership(userId);
  const pass = membership ? (PASS_TITLES[membership.tier] && tr(PASS_TITLES[membership.tier]!)) : null;
  const [message, setMessage] = useState('');

  useEffect(() => {
    let gone = false;
    fetchProfile(userId).then((p) => !gone && setProfile(p));
    return () => {
      gone = true;
    };
  }, [userId]);

  if (!profile) return null;
  const title = `Lv ${level} ${rankTitle(level)} ${classTitle(stats)}`;
  const site = location.host || 'earthlog.online';

  async function share() {
    setMessage('');
    const canvas = document.createElement('canvas');
    drawCard(canvas, { profile: profile!, name: state.settings.characterName, title, stats, site, pass });
    const blob = await toBlob(canvas);
    if (!blob) return setMessage(tr("Could not draw the card in this browser."));
    const file = new File([blob], `earth-online-player-${profile!.playerNo}.png`, { type: 'image/png' });
    const text = `I'm ${playerTitle(profile!.playerNo)} on Earth Online 🌍 ${location.origin}${location.pathname}`;
    if (navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file], text });
        return;
      } catch (e) {
        if (e instanceof DOMException && e.name === 'AbortError') return; // closed the share sheet
      }
    }
    const link = document.createElement('a');
    link.href = URL.createObjectURL(file);
    link.download = file.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
    setMessage(tr("Saved the card as a picture."));
  }

  return (
    <div className={`player-card ${isGenesis(profile.playerNo) ? 'genesis' : ''}`} data-player-no={profile.playerNo}>
      <span className="player-card-title">🌍 {playerTitle(profile.playerNo)}</span>
      {pass && <span className="player-card-pass">{pass}</span>}
      <strong className="player-card-name">{state.settings.characterName}</strong>
      <span className="small muted">
        {title}{tr(" · Member since ")}{memberSince(profile)}
      </span>
      <div className="row">
        <button className="btn small" onClick={share}>
          {tr("Share my card")}
        </button>
        {message && <span className="small muted">{message}</span>}
      </div>
    </div>
  );
}
