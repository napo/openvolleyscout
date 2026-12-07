// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMemo } from 'react';
import type { KeyboardEvent } from 'react';
import type { MatchupAnalysis } from '../model/incastro';
import { renderCourtSvg } from '../model/svg';
import type { MatchupPlayers, RoleGroup } from '../model/types';
import { MatchupMessageList } from './MatchupMessageList';
import { LEVEL_SIGNS, levelLabel, levelStyleVars } from './level-style';
import { phaseTitle } from './MatchupWheel';
import type { MatchupText } from './matchup-text';

interface MatchupCourtProps {
  analysis: MatchupAnalysis;
  phaseIndex: number;
  onPhaseChange: (phaseIndex: number) => void;
  players: { A: MatchupPlayers; B: MatchupPlayers };
  text: MatchupText;
}

const ROLES: readonly RoleGroup[] = ['setter', 'outside', 'opposite', 'middle', 'libero'];
const RELIABILITY_KEYS = { low: 'matchupReliabilityLow', medium: 'matchupReliabilityMedium', high: 'matchupReliabilityHigh' } as const;

/**
 * One phase of the matchup on a vertical court (the team that chooses below, the other above),
 * with its title, the success value, how far the value can be trusted and the remarks. The
 * arrows, and the left / right keys, move through the 12 phases of the set.
 */
export function MatchupCourt({ analysis, phaseIndex, onPhaseChange, players, text }: MatchupCourtProps) {
  const { t } = text;
  const count = analysis.phases.length;
  const index = Math.min(Math.max(phaseIndex, 0), Math.max(count - 1, 0));
  const phase = analysis.phases[index];
  const title = phase ? phaseTitle(phase.titleParams, text) : '';

  const svg = useMemo(() => (phase ? renderCourtSvg({
    phase,
    names: analysis.names,
    players,
    labels: {
      net: t('matchupNet'),
      actions: { receiving: t('matchupCourtReceiving'), serving: t('matchupCourtServing') },
      roles: Object.fromEntries(ROLES.map((role) => [role, text.roleLabel(role)])),
      setterFront: t('matchupCourtSetterFront'),
      backRowAttack: t('matchupCourtBackRowAttack', { jerseys: '{{jerseys}}' }),
      description: title,
    },
  }) : ''), [phase, analysis.names, players, t, text, title]);

  if (!phase) return null;

  const go = (step: number) => onPhaseChange((index + step + count) % count);
  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const target = event.target as HTMLElement;
    if (target.tagName === 'SELECT' || target.tagName === 'INPUT' || target.tagName === 'TEXTAREA') return;
    if (event.key === 'ArrowLeft') { event.preventDefault(); go(-1); }
    if (event.key === 'ArrowRight') { event.preventDefault(); go(1); }
  };

  const whole = text.formatNumber(phase.successA, 0);
  const reliabilityText = t(RELIABILITY_KEYS[phase.reliability.level], { rallies: text.count('rallies', phase.reliability.rallies) });

  return (
    <section
      className="matchup-card matchup-court"
      aria-label={t('matchupCourtTitle')}
      tabIndex={0}
      onKeyDown={handleKeyDown}
      data-phase-index={index}
    >
      <div className="matchup-court__nav">
        <button type="button" className="btn-secondary btn-small" onClick={() => go(-1)} aria-label={t('matchupPhasePrevious')} data-phase-nav="previous">
          <span aria-hidden="true">{'←'}</span>
        </button>
        <div className="matchup-court__heading">
          <p className="matchup-court__counter">{t('matchupPhaseCounter', { index: index + 1, count })}</p>
          <h3 className="matchup-court__title" aria-live="polite">{title}</h3>
        </div>
        <button type="button" className="btn-secondary btn-small" onClick={() => go(1)} aria-label={t('matchupPhaseNext')} data-phase-nav="next">
          <span aria-hidden="true">{'→'}</span>
        </button>
      </div>
      <ol className="matchup-court__steps" aria-label={t('matchupPhaseStepsLabel')}>
        {analysis.phases.map((entry) => (
          <li key={entry.index}>
            <button
              type="button"
              className={`matchup-court__step matchup-court__step--${entry.outcome}${entry.level.lowReliability ? ' matchup-court__step--low' : ''}${entry.index === index ? ' is-selected' : ''}`}
              style={levelStyleVars(entry.level)}
              data-level={entry.level.level}
              onClick={() => onPhaseChange(entry.index)}
              aria-current={entry.index === index ? 'step' : undefined}
              aria-label={`${entry.index + 1}. ${phaseTitle(entry.titleParams, text)} - ${levelLabel(entry.level, text, true)}`}
              title={phaseTitle(entry.titleParams, text)}
            >
              {entry.index + 1}
            </button>
          </li>
        ))}
      </ol>
      {/* The string comes from our own renderer, which escapes every text it is given. */}
      <div className="matchup-court__drawing matchup-drawing" dangerouslySetInnerHTML={{ __html: svg }} />
      <div className={`matchup-indicator matchup-indicator--${phase.outcome}`} data-indicator={phase.outcome}>
        <p className="matchup-indicator__value">
          <span className={`matchup-level-swatch${phase.level.lowReliability ? ' matchup-level-swatch--low' : ''}`} style={levelStyleVars(phase.level)} data-indicator-level={phase.level.level} aria-hidden="true">{LEVEL_SIGNS[phase.outcome]}</span>
          <strong>{text.formatNumber(phase.successA, 1)}</strong> - {levelLabel(phase.level, text)}
        </p>
        <p className="matchup-indicator__caption">
          {t('matchupIndicatorCaption', { team: analysis.names.A, wins: whole })}
        </p>
        <p className={`matchup-indicator__reliability matchup-indicator__reliability--${phase.reliability.level}`} data-reliability={phase.reliability.level}>
          {reliabilityText}
        </p>
      </div>
      {/* The remarks of the phase open on request: the court and its value stay in one screen. */}
      <details className="matchup-court__remarks" data-phase-remarks={phase.messages.length}>
        <summary>{t('matchupCourtRemarksToggle', { count: phase.messages.length })}</summary>
        <MatchupMessageList messages={phase.messages} text={text} emptyText={t('matchupPhaseNoRemarks')} />
      </details>
    </section>
  );
}
