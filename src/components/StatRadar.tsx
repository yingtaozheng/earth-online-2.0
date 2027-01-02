import { useState, type CSSProperties } from 'react';
import { STAT_LIST } from '../data/defaults';
import type { StatDeltas, StatId, StatValues } from '../types';
import { t as tr } from '../i18n';

/**
 * The value a full bar (or the radar's outer ring) stands for. Shared by the stat cards and the radar so both
 * show the same proportions: at least 20, then the next multiple of 10 above the top stat.
 */
export const statScale = (stats: StatValues) => Math.max(20, Math.ceil(Math.max(...Object.values(stats)) / 10) * 10);

const SIZE = 320;
const CENTER = SIZE / 2;
const RADIUS = 96;
const LABEL_RADIUS = RADIUS + 18;
const RINGS = [0.25, 0.5, 0.75, 1];

/** Where stat `index` sits at `fraction` of the outer ring: the first stat points straight up, then clockwise. */
export function radarPoint(index: number, fraction: number, radius = RADIUS) {
  const angle = -Math.PI / 2 + (index * 2 * Math.PI) / STAT_LIST.length;
  return { x: CENTER + Math.cos(angle) * radius * fraction, y: CENTER + Math.sin(angle) * radius * fraction, angle };
}

/** Which side of the radar a stat's card comes out of: the side its corner points to (top goes right, bottom left). */
function popSide(index: number): 'left' | 'right' {
  const { angle } = radarPoint(index, 1);
  const cos = Math.cos(angle);
  if (Math.abs(cos) > 0.3) return cos > 0 ? 'right' : 'left';
  return Math.sin(angle) < 0 ? 'right' : 'left';
}

const signed = (n: number) => `${n > 0 ? '+' : ''}${n}`;

const pointList = (fractions: number[]) =>
  fractions
    .map((f, i) => radarPoint(i, f))
    .map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`)
    .join(' ');

/**
 * The six stats as one shape, for the top of the Character page. Each corner carries its stat's color; text stays
 * in text colors. The stat cards below hold the same numbers, so they double as the table view.
 *
 * Hovering or focusing a corner, when the card is wide enough, raises a card beside the chart on that corner's side
 * (`.radar-pop`): it slides in from the side while the stat's icon rises large behind it. The card is decoration
 * (`aria-hidden`); the caption below says the same thing to screen readers and is what narrow screens show.
 */
export function StatRadar({
  stats,
  thisWeek,
  onSelect,
}: {
  stats: StatValues;
  thisWeek: StatDeltas;
  onSelect: (id: StatId) => void;
}) {
  const [focus, setFocus] = useState<StatId | null>(null);
  // The card stays mounted after the pointer leaves so it can fade out; `focus` says whether it is in or out.
  const [shown, setShown] = useState<StatId | null>(null);
  const show = (id: StatId) => {
    setFocus(id);
    setShown(id);
  };
  const scale = statScale(stats);
  const fractions = STAT_LIST.map((s) => Math.min(1, Math.max(0, stats[s.id] / scale)));
  const top = STAT_LIST.reduce((a, b) => (stats[b.id] > stats[a.id] ? b : a));
  const focused = STAT_LIST.find((s) => s.id === focus);
  const popIndex = STAT_LIST.findIndex((s) => s.id === shown);
  const pop = popIndex >= 0 ? STAT_LIST[popIndex] : null;
  const summary = STAT_LIST.map((s) => `${s.name} ${stats[s.id]}`).join(', ');

  return (
    <figure className="radar-figure">
      <div className="radar-stage">
        <svg
          className="radar"
          viewBox={`0 0 ${SIZE} ${SIZE}`}
          role="img"
          aria-labelledby="radar-title radar-desc"
          onMouseLeave={() => setFocus(null)}
        >
          <title id="radar-title">{tr("Attributes at a glance")}</title>
          <desc id="radar-desc">
            {summary}{tr('. The outer ring is {0}.', { 0: scale })}
          </desc>

          {RINGS.map((r) => (
            <polygon key={r} className="radar-ring" points={pointList(STAT_LIST.map(() => r))} />
          ))}
          {STAT_LIST.map((s, i) => {
            const end = radarPoint(i, 1);
            return (
              <line
                key={s.id}
                className={`radar-spoke ${focus === s.id ? 'on' : ''}`}
                x1={CENTER}
                y1={CENTER}
                x2={end.x}
                y2={end.y}
              />
            );
          })}
          <text className="radar-scale" x={CENTER + 4} y={CENTER - RADIUS - 4}>
            {scale}
          </text>

          <polygon className="radar-area" points={pointList(fractions)} />

          {STAT_LIST.map((s, i) => {
            const dot = radarPoint(i, fractions[i]);
            const label = radarPoint(i, 1, LABEL_RADIUS);
            const cos = Math.cos(label.angle);
            const anchor = cos > 0.3 ? 'start' : cos < -0.3 ? 'end' : 'middle';
            const above = Math.sin(label.angle) < -0.5;
            const below = Math.sin(label.angle) > 0.5;
            const nameY = above ? label.y - 16 : below ? label.y + 6 : label.y - 6;
            const delta = thisWeek[s.id];
            return (
              <g
                key={s.id}
                className="radar-stat"
                style={{ '--stat-color': `var(--stat-${s.id})` } as CSSProperties}
                role="button"
                tabIndex={0}
                aria-label={tr("{0} {1}{2}. Show details", { 0: s.name, 1: stats[s.id], 2: delta ? `, ${delta > 0 ? '+' : ''}${delta} this week` : '' })}
                onMouseEnter={() => show(s.id)}
                onFocus={() => show(s.id)}
                onBlur={() => setFocus(null)}
                onClick={() => onSelect(s.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelect(s.id);
                  }
                }}
              >
                <text className="radar-label" x={label.x} y={nameY} textAnchor={anchor}>
                  <tspan aria-hidden>{s.icon}</tspan> {s.abbr}
                </text>
                <text className="radar-value" x={label.x} y={nameY + 16} textAnchor={anchor}>
                  {stats[s.id]}
                </text>
                {/* Bigger than the dot, so it is easy to hover and tap. */}
                <circle className="radar-hit" cx={dot.x} cy={dot.y} r={18} />
                {focus === s.id && <circle className="radar-pulse" cx={dot.x} cy={dot.y} r={7} />}
                <circle
                  className={`radar-dot ${focus === s.id ? 'on' : ''}`}
                  cx={dot.x}
                  cy={dot.y}
                  r={focus === s.id ? 6.5 : 5}
                />
              </g>
            );
          })}
        </svg>
        {pop && (
          <div
            key={pop.id}
            className={`radar-pop ${popSide(popIndex)} ${focus ? 'on' : 'off'}`}
            style={{ '--stat-color': `var(--stat-${pop.id})` } as CSSProperties}
            aria-hidden
          >
            <span className="radar-pop-halo" />
            <span className="radar-pop-avatar">{pop.icon}</span>
            <div className="radar-pop-head">
              <span className="radar-pop-abbr">{pop.abbr}</span>
              <strong>{pop.name}</strong>
            </div>
            <div className="radar-pop-value">
              {stats[pop.id]}
              {thisWeek[pop.id] ? (
                <span className={`radar-pop-delta ${thisWeek[pop.id]! > 0 ? 'gain' : 'loss'}`}>
                  {signed(thisWeek[pop.id]!)}{tr(" this week")}
                </span>
              ) : null}
            </div>
            <p className="radar-pop-desc">{pop.description}</p>
            <p className="radar-pop-class">
              {tr("Top stat → ")}<strong>{pop.classTitle}</strong>{tr(" class")}
            </p>
          </div>
        )}
      </div>
      <figcaption className="small muted radar-caption" aria-live="polite">
        {focused ? (
          <>
            <span
              className="dot"
              style={{ '--stat-color': `var(--stat-${focused.id})` } as CSSProperties}
              aria-hidden
            />{' '}
            <strong>{focused.name}</strong> {stats[focused.id]}
            {thisWeek[focused.id] ? tr(" · {0} this week", { 0: signed(thisWeek[focused.id]!) }) : ''}
            <span className="radar-caption-desc">
              {' · '}
              {focused.description}
            </span>
          </>
        ) : (
          <>
            {tr("Strongest: ")}<strong>{top.name}</strong> {stats[top.id]}{tr(" · select a corner for details")}
          </>
        )}
      </figcaption>
    </figure>
  );
}
