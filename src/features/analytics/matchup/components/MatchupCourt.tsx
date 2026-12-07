// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMemo, useState } from 'react';
import type { KeyboardEvent } from 'react';
import type { MatchupAnalysis } from '../model/incastro';
import { renderCourtSvg } from '../model/svg';
import type { MatchupPlayers, RoleGroup } from '../model/types';
import { MatchupMessageList } from './MatchupMessageList';
import { MatchupPhaseBar } from './MatchupPhaseBar';
import { levelLabel, levelStyleVars, useLevelPalette } from './level-style';
import { courtRotationLabels, phaseAria, phaseTip, phaseIndicatorLine, phaseReliabilityText, phaseTitle } from './phase-tip';
import type { MatchupText } from './matchup-text';

interface MatchupCourtProps {
  analysis: MatchupAnalysis;
  phaseIndex: number;
  onPhaseChange: (phaseIndex: number) => void;
  players: { A: MatchupPlayers; B: MatchupPlayers };
  text: MatchupText;
}

const ORIENTATION_KEY = 'ovs.matchup.courtOrientation';

function readOrientation(): 'vertical' | 'horizontal' {
  try {
    return window.localStorage.getItem(ORIENTATION_KEY) === 'horizontal' ? 'horizontal' : 'vertical';
  } catch {
    return 'vertical';
  }
}

const ROLES: readonly RoleGroup[] = ['setter', 'outside', 'opposite', 'middle', 'libero'];

/**
 * One phase of the matchup on a vertical court (the team that chooses below, the other above),
 * with its title, the success value, how far the value can be trusted and the remarks. The
 * arrows, and the left / right keys, move through the 12 phases of the set in the order they are
 * played; the phase bar above the court reaches each of them by rotation (MatchupPhaseBar).
 */
export function MatchupCourt({ analysis, phaseIndex, onPhaseChange, players, text }: MatchupCourtProps) {
  const { t } = text;
  const [orientation, setOrientation] = useState(readOrientation);
  const count = analysis.phases.length;
  const index = Math.min(Math.max(phaseIndex, 0), Math.max(count - 1, 0));
  const phase = analysis.phases[index];
  const title = phase ? phaseTitle(phase.titleParams, text) : '';
  // The colours are those of the evaluation scale: the levels are painted again when the accessibility palette changes.
  useLevelPalette();

  const svg = useMemo(() => (phase ? renderCourtSvg({
    phase,
    orientation,
    names: analysis.names,
    players,
    labels: {
      net: t('matchupNet'),
      actions: { receiving: t('matchupCourtReceiving'), serving: t('matchupCourtServing') },
      roles: Object.fromEntries(ROLES.map((role) => [role, text.roleLabel(role)])),
      setterFront: t('matchupCourtSetterFront'),
      backRowAttack: t('matchupCourtBackRowAttack', { jerseys: '{{jerseys}}' }),
      description: title,
      ...courtRotationLabels(phase, analysis.names, text),
    },
  }) : ''), [phase, orientation, analysis.names, players, t, text, title]);

  if (!phase) return null;

  const turnCourt = () => {
    const next = orientation === 'horizontal' ? 'vertical' : 'horizontal';
    setOrientation(next);
    try {
      window.localStorage.setItem(ORIENTATION_KEY, next);
    } catch {
      // The choice is only a convenience.
    }
  };
  const go = (step: number) => onPhaseChange((index + step + count) % count);
  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const target = event.target as HTMLElement;
    if (target.tagName === 'SELECT' || target.tagName === 'INPUT' || target.tagName === 'TEXTAREA') return;
    if (event.key === 'ArrowLeft') { event.preventDefault(); go(-1); }
    if (event.key === 'ArrowRight') { event.preventDefault(); go(1); }
  };

  const reliabilityText = phaseReliabilityText(phase, text);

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
      <MatchupPhaseBar analysis={analysis} selectedPhase={index} onSelectPhase={onPhaseChange} text={text} />
      {/* The string comes from our own renderer, which escapes every text it is given. */}
      <div className={`matchup-court__frame matchup-court__frame--${orientation}`}>
        <div className="matchup-court__drawing matchup-drawing" dangerouslySetInnerHTML={{ __html: svg }} />
        <button type="button" className="btn-secondary btn-small matchup-court__turn" onClick={turnCourt} title={t('matchupCourtRotate')} aria-label={t('matchupCourtRotate')} data-court-turn="true">
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 12a9 9 0 1 1-3-6.7" /><path d="M21 3v6h-6" /></svg>
        </button>
      </div>
      <div role="group" className={`matchup-indicator matchup-indicator--${phase.outcome}`} style={levelStyleVars(phase.level)} data-indicator={phase.outcome} title={phaseTip(phase, text)} aria-label={phaseAria(phase, text)}>
        <p className="matchup-indicator__label" data-indicator-label="true">{t('matchupPhaseIndicatorLabel')}</p>
        <p className="matchup-indicator__value">
          <span className={`matchup-level-swatch${phase.level.lowReliability ? ' matchup-level-swatch--low' : ''}`} style={levelStyleVars(phase.level)} data-indicator-level={phase.level.level} aria-hidden="true" />
          <strong>{text.formatNumber(phase.successA, 1)}</strong> - {levelLabel(phase.level, text)}
        </p>
        <p className="matchup-indicator__caption" data-indicator-line="true">{phaseIndicatorLine(phase, text)}</p>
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
