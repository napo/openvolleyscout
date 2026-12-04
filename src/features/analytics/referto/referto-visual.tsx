// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ReactNode } from 'react';
import { useTranslation, type TranslationKey } from '@src/i18n';
import { POINT_ENDINGS, type PointEnding } from './referto-point-endings';

/** Small visual helpers of the scoresheet analysis: colour tells good and bad at a glance. */
export const ENDING_COLOR: Record<PointEnding, string> = {
  ace: '#0d9488',
  attack: '#16a34a',
  block: '#2563eb',
  serve_error: '#f97316',
  receive_error: '#dc2626',
  attack_error: '#9f1239',
  other_error: '#94a3b8',
  unknown: '#cbd5e1',
};

export const ENDING_LABEL: Record<PointEnding, TranslationKey> = {
  ace: 'refertoEndingAce',
  attack: 'refertoEndingAttack',
  block: 'refertoEndingBlock',
  serve_error: 'refertoEndingServeError',
  receive_error: 'refertoEndingReceiveError',
  attack_error: 'refertoEndingAttackError',
  other_error: 'refertoEndingOther',
  unknown: 'refertoEndingUnknown',
};

const clamp = (value: number): number => Math.max(0, Math.min(1, value));

/** A table cell shaded in proportion to its value (0 = plain, `max` = full colour). */
export function HeatCell({ value, max, tone, children }: { value: number; max: number; tone: 'good' | 'bad' | 'neutral'; children?: ReactNode }) {
  const strength = max > 0 ? clamp(value / max) : 0;
  const rgb = tone === 'good' ? '22, 163, 74' : tone === 'bad' ? '220, 38, 38' : '37, 99, 235';
  return (
    <td className="referto-heat" style={{ background: `rgba(${rgb}, ${(strength * 0.45).toFixed(2)})` }}>{children ?? value}</td>
  );
}

/** Part of a whole as a bar with the percentage written on it. */
export function PercentBar({ part, total, tone = 'neutral', plain = false }: { part: number; total: number; tone?: 'good' | 'bad' | 'neutral'; plain?: boolean }) {
  if (total <= 0) return <span className="referto-muted">-</span>;
  const percent = Math.round((part / total) * 100);
  return (
    <span className={`referto-bar referto-bar--${tone}`} title={`${part}/${total}`}>
      <span className="referto-bar__fill" style={{ width: `${percent}%` }} />
      <span className="referto-bar__text">{percent}%{plain ? null : <small> ({part}/{total})</small>}</span>
    </span>
  );
}

/** Up (green) or down (red) arrow with the change; `better` says which direction is good. */
export function Delta({ before, after, better = 'higher', unit = '' }: { before: number | null; after: number | null; better?: 'higher' | 'lower'; unit?: string }) {
  if (before === null || after === null) return <span className="referto-muted">-</span>;
  const change = Math.round((after - before) * 10) / 10;
  if (change === 0) return <span className="referto-delta referto-delta--same">=</span>;
  const good = better === 'higher' ? change > 0 : change < 0;
  return <span className={`referto-delta referto-delta--${good ? 'good' : 'bad'}`}>{change > 0 ? '▲' : '▼'} {Math.abs(change)}{unit}</span>;
}

export const share = (part: number, total: number): number | null => (total > 0 ? (part / total) * 100 : null);

/** How the points ended as one coloured bar (one segment per ending, wide in proportion to its count). */
export function EndingsBar({ counts }: { counts: Record<PointEnding, number> }) {
  const { t } = useTranslation();
  const total = POINT_ENDINGS.reduce((sum, ending) => sum + counts[ending], 0);
  if (total === 0) return <span className="referto-muted">-</span>;
  return (
    <span className="referto-stack" role="img" aria-label={POINT_ENDINGS.filter((ending) => counts[ending] > 0).map((ending) => `${counts[ending]} ${t(ENDING_LABEL[ending])}`).join(', ')}>
      {POINT_ENDINGS.filter((ending) => counts[ending] > 0).map((ending) => (
        <span key={ending} className="referto-stack__part" style={{ flexGrow: counts[ending], background: ENDING_COLOR[ending] }} title={`${t(ENDING_LABEL[ending])}: ${counts[ending]}`}>
          {counts[ending]}
        </span>
      ))}
    </span>
  );
}

export function EndingsLegend() {
  const { t } = useTranslation();
  return (
    <p className="referto-legend" aria-hidden="true">
      {POINT_ENDINGS.map((ending) => (
        <span key={ending} className="referto-legend__item"><i style={{ background: ENDING_COLOR[ending] }} />{t(ENDING_LABEL[ending])}</span>
      ))}
    </p>
  );
}

/** A small coloured label (who scored a run, whether a time-out was called, a result). */
export function Chip({ tone, children }: { tone: 'good' | 'bad' | 'own' | 'other' | 'neutral'; children: ReactNode }) {
  return <span className={`referto-chip referto-chip--${tone}`}>{children}</span>;
}

/** A cell coloured green above zero and red below, as strong as |value| / max; `faded` for a figure built on few rallies. */
export function DivergingCell({ value, max, faded = false, children }: { value: number; max: number; faded?: boolean; children: ReactNode }) {
  const strength = max > 0 ? clamp(Math.abs(value) / max) : 0;
  const rgb = value >= 0 ? '22, 163, 74' : '220, 38, 38';
  return (
    <td className="referto-heat referto-matrix__cell" style={{ background: `rgba(${rgb}, ${(strength * 0.6).toFixed(2)})`, opacity: faded ? 0.5 : 1 }}>{children}</td>
  );
}

/** A balance as a bar from the middle: green to the right when positive, red to the left when negative. */
export function BalanceBar({ value, max }: { value: number; max: number }) {
  const width = max > 0 ? (Math.abs(value) / max) * 50 : 0;
  return (
    <span className="referto-balance-row" role="img" aria-label={String(value)}>
      <span className="referto-balance">
        <span className="referto-balance__axis" />
        <span className={`referto-balance__bar referto-balance__bar--${value >= 0 ? 'good' : 'bad'}`} style={value >= 0 ? { left: '50%', width: `${width}%` } : { right: '50%', width: `${width}%` }} />
      </span>
      <strong className={`referto-balance__value referto-balance__value--${value > 0 ? 'good' : value < 0 ? 'bad' : 'same'}`}>{value > 0 ? `+${value}` : value}</strong>
    </span>
  );
}
