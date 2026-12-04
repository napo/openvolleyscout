// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState } from 'react';
import { useTranslation, type TranslationKey } from '@src/i18n';
import { findRuns, setIndicators } from './referto-events-analysis';
import type { PointEnding } from './referto-point-endings';
import type { SetTimeline, TimelineEvent, TimelineRally } from './referto-timeline';

const ENDING_LABEL: Record<PointEnding, TranslationKey> = {
  ace: 'refertoEndingAce',
  attack: 'refertoEndingAttack',
  block: 'refertoEndingBlock',
  serve_error: 'refertoEndingServeError',
  receive_error: 'refertoEndingReceiveError',
  attack_error: 'refertoEndingAttackError',
  other_error: 'refertoEndingOther',
  unknown: 'refertoEndingUnknown',
};

const W = 800;
const H = 300;
const PAD = { left: 36, right: 12, top: 26, bottom: 26 };

/**
 * The flow of a set point by point: the lead of the studied team after each rally, the runs of three or
 * more points shaded, and the scoresheet's time-outs and substitutions on the rally where they happened.
 * Each point says (on hover) its score, phase, rotation, server and, when the scouting of the set lines up
 * with the scoresheet, what ended it.
 */
export function RefertoFlowChart({ timeline }: { timeline: SetTimeline }) {
  const { t } = useTranslation();
  const [hover, setHover] = useState<TimelineRally | null>(null);
  const { rallies, events } = timeline;
  if (rallies.length === 0) return <p className="referto-analysis__note">{t('refertoNoData')}</p>;

  const diffs = rallies.map((rally) => rally.own - rally.other);
  const span = Math.max(5, ...diffs.map((diff) => Math.abs(diff))) + 1;
  const x = (rally: number) => PAD.left + (rally / rallies.length) * (W - PAD.left - PAD.right);
  const y = (diff: number) => PAD.top + ((span - diff) / (2 * span)) * (H - PAD.top - PAD.bottom);
  const points = [{ rally: 0, diff: 0 }, ...rallies.map((rally, index) => ({ rally: rally.index, diff: diffs[index] }))];
  const path = points.map((point, index) => `${index === 0 ? 'M' : 'L'}${x(point.rally).toFixed(1)},${y(point.diff).toFixed(1)}`).join(' ');
  const runs = findRuns([timeline], 3);
  const indicators = setIndicators(timeline);
  const tickEvery = rallies.length > 40 ? 10 : 5;
  const eventText = (event: TimelineEvent): string => {
    const team = t(event.team === 'own' ? 'refertoOurs' : 'refertoTheirs');
    const where = `${event.score.own}-${event.score.other}`;
    if (event.type === 'timeout') return t('refertoFlowTimeout', { team, score: where });
    return t(event.returning ? 'refertoFlowReturn' : 'refertoFlowChange', { team, score: where, playerIn: event.playerIn ?? '', playerOut: event.playerOut ?? '' });
  };
  const rallyText = (rally: TimelineRally): string => [
    t('refertoFlowRally', { number: rally.index, own: rally.own, other: rally.other }),
    t(rally.phase === 'BP' ? 'refertoPhaseBp' : 'refertoPhaseCp'),
    rally.rotation ? `P${rally.rotation}` : '',
    rally.serverNumber ? t('refertoFlowServer', { number: rally.serverNumber }) : '',
    rally.ending ? t(ENDING_LABEL[rally.ending]) : '',
  ].filter(Boolean).join(' · ');

  return (
    <div className="referto-flow">
      <svg viewBox={`0 0 ${W} ${H}`} className="referto-flow__svg" role="img" aria-label={t('refertoFlowTitle')}>
        {runs.map((run) => (
          <rect
            key={`${run.start}-${run.team}`}
            className={`referto-flow__run referto-flow__run--${run.team}`}
            x={x(run.start - 1)}
            y={PAD.top}
            width={x(run.end) - x(run.start - 1)}
            height={H - PAD.top - PAD.bottom}
          >
            <title>{t('refertoFlowRun', { team: t(run.team === 'own' ? 'refertoOurs' : 'refertoTheirs'), length: run.length, from: `${run.from.own}-${run.from.other}`, to: `${run.to.own}-${run.to.other}` })}</title>
          </rect>
        ))}
        <line className="referto-flow__zero" x1={PAD.left} x2={W - PAD.right} y1={y(0)} y2={y(0)} />
        {Array.from({ length: Math.floor(rallies.length / tickEvery) }, (_, index) => (index + 1) * tickEvery).map((rally) => (
          <text key={rally} className="referto-flow__tick" x={x(rally)} y={H - 8} textAnchor="middle">{rally}</text>
        ))}
        {[span - 1, 0, -(span - 1)].map((diff) => (
          <text key={diff} className="referto-flow__tick" x={PAD.left - 6} y={y(diff) + 4} textAnchor="end">{diff > 0 ? `+${diff}` : diff}</text>
        ))}
        {events.map((event, index) => (
          <g key={`${event.type}-${event.team}-${event.after}-${index}`} className={`referto-flow__event referto-flow__event--${event.team}`}>
            <line x1={x(event.after)} x2={x(event.after)} y1={PAD.top - 4} y2={H - PAD.bottom} />
            <text x={x(event.after)} y={PAD.top - 8} textAnchor="middle">{event.type === 'timeout' ? 'T' : '⇄'}</text>
            <title>{eventText(event)}</title>
          </g>
        ))}
        <path className="referto-flow__line" d={path} />
        {rallies.map((rally, index) => (
          <circle
            key={rally.index}
            className={`referto-flow__point referto-flow__point--${rally.winner}${hover?.index === rally.index ? ' is-hover' : ''}`}
            cx={x(rally.index)}
            cy={y(diffs[index])}
            r={3.2}
            onMouseEnter={() => setHover(rally)}
            onMouseLeave={() => setHover(null)}
          >
            <title>{rallyText(rally)}</title>
          </circle>
        ))}
      </svg>
      <p className="referto-analysis__note" role="status">{hover ? rallyText(hover) : t('refertoFlowHover')}</p>
      <p className="referto-analysis__note">{t('refertoFlowLegend')}</p>

      <ul className="referto-analysis__list">
        {indicators.maxLead ? <li>{t('refertoFlowMaxLead', { diff: indicators.maxLead.diff, rally: indicators.maxLead.rally })}</li> : null}
        {indicators.maxDeficit ? <li>{t('refertoFlowMaxDeficit', { diff: Math.abs(indicators.maxDeficit.diff), rally: indicators.maxDeficit.rally })}</li> : null}
        <li>{t('refertoFlowLeadChanges', { changes: indicators.leadChanges, ties: indicators.ties })}</li>
        <li>{t('refertoFlowLongest', { own: indicators.longestOwnRun, other: indicators.longestOtherRun })}</li>
      </ul>
      {events.length > 0 ? (
        <ul className="referto-analysis__list">
          {events.map((event, index) => <li key={`${event.type}-${event.team}-${event.after}-${index}`}>{eventText(event)}</li>)}
        </ul>
      ) : null}
    </div>
  );
}
