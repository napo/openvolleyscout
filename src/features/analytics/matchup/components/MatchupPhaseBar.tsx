// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMemo } from 'react';
import type { MatchupAnalysis } from '../model/incastro';
import { buildPhaseBar, phaseBarColumnOf } from '../model/phase-bar';
import { LEVEL_SIGNS, levelLabel, levelStyleVars } from './level-style';
import { phaseTitle } from './MatchupWheel';
import type { MatchupText } from './matchup-text';

interface MatchupPhaseBarProps {
  analysis: MatchupAnalysis;
  /** Index of the phase shown on the court. */
  selectedPhase: number;
  onSelectPhase: (phaseIndex: number) => void;
  text: MatchupText;
}

/**
 * The 12 phases of the set by rotation of the team that chooses: six columns (the first one is its
 * start, then the rotation order), each with two buttons, S where the team serves and R where it
 * receives. The order of the two letters is the one the set starts with. Every button has the
 * colour and the sign of its phase; a click shows that phase on the court and on the wheel.
 */
export function MatchupPhaseBar({ analysis, selectedPhase, onSelectPhase, text }: MatchupPhaseBarProps) {
  const { t } = text;
  const first = analysis.phases[0];
  const columns = useMemo(
    () => (first ? buildPhaseBar(first.ra, first.rb, analysis.aServesFirst) : []),
    [first, analysis.aServesFirst],
  );
  if (!first) return null;
  const selectedColumn = phaseBarColumnOf(columns, selectedPhase);
  const aName = text.teamName('A');

  return (
    <div className="matchup-phasebar" role="group" aria-label={t('matchupPhaseStepsLabel')} data-phase-bar={analysis.aServesFirst ? 'serve' : 'receive'}>
      {columns.map((column, position) => {
        const rotation = text.rotationOf(column.rotation);
        return (
          <div
            key={column.rotation}
            className={`matchup-phasebar__column${position === selectedColumn ? ' is-selected' : ''}`}
            data-phase-column={column.rotation}
            data-start-column={position === 0 ? 'true' : undefined}
          >
            <span className="matchup-phasebar__rotation" aria-hidden="true">{rotation}</span>
            <div className="matchup-phasebar__buttons">
              {column.buttons.map((button) => {
                const phase = analysis.phases[button.phaseIndex];
                if (!phase) return null;
                const selected = button.phaseIndex === selectedPhase;
                const level = levelLabel(phase.level, text, true);
                return (
                  <button
                    key={button.phaseIndex}
                    type="button"
                    className={`matchup-phasebar__button${phase.level.lowReliability ? ' matchup-phasebar__button--low' : ''}${selected ? ' is-selected' : ''}`}
                    style={levelStyleVars(phase.level)}
                    data-phase-button={button.phaseIndex}
                    data-a-serves={button.aServes}
                    data-level={phase.level.level}
                    data-outcome={phase.outcome}
                    aria-pressed={selected}
                    aria-label={`${t(button.aServes ? 'matchupPhaseBarServe' : 'matchupPhaseBarReceive', { rotation, aName })} - ${level}`}
                    title={`${phaseTitle(phase.titleParams, text)} - ${level}`}
                    onClick={() => onSelectPhase(button.phaseIndex)}
                  >
                    <span className="matchup-phasebar__letter">{t(button.aServes ? 'matchupTagServeLetter' : 'matchupTagReceiveLetter')}</span>
                    <span className="matchup-phasebar__sign" aria-hidden="true">{LEVEL_SIGNS[phase.outcome]}</span>
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}
