// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The words that go with the colour of a phase (the wheel, the phase bar, the indicator under the
// court): the colour alone carries the level, so every coloured element says in words what it
// means, in hover (title) and in its accessible name. One helper, so the three say the same thing.
// Pure: it only needs the text helpers.

import type { MatchupAnalysis, MatchupPhase } from '../model/incastro';
import type { MatchupText } from './matchup-text';
import { levelLabel } from './level-style';

type TitleParams = MatchupAnalysis['phases'][number]['titleParams'];

/** "P4 Team A serves - P1 Team B receives": the title of a phase, in plain words. */
export function phaseTitle(params: TitleParams, text: MatchupText): string {
  return text.t(params.aPhase === 'BP' ? 'matchupPhaseTitleAServes' : 'matchupPhaseTitleAReceives', {
    aName: params.aName,
    bName: params.bName,
    aRotation: text.rotationLabel(params.aSetterPosition),
    bRotation: text.rotationLabel(params.bSetterPosition),
  });
}

const RELIABILITY_KEYS = { low: 'matchupReliabilityLow', medium: 'matchupReliabilityMedium', high: 'matchupReliabilityHigh' } as const;

/** The reliability sentence of a phase: "A safe estimate (based on 20 rallies)." */
export function phaseReliabilityText(phase: MatchupPhase, text: MatchupText): string {
  return text.t(RELIABILITY_KEYS[phase.reliability.level], { rallies: text.count('rallies', phase.reliability.rallies) });
}

/** "Out of 100 rallies of this phase, Team A wins about 52." */
export function phaseValueText(phase: MatchupPhase, text: MatchupText): string {
  return text.t('matchupIndicatorCaption', { team: phase.titleParams.aName, wins: text.formatNumber(phase.successA, 0) });
}

/**
 * The tooltip of a coloured phase, three lines: the phase in words, the level with the value, and how
 * far the value can be trusted. Lines are separated by a line feed (the title of an SVG element and
 * the title attribute of a button both show it).
 */
export function phaseTip(phase: MatchupPhase, text: MatchupText): string {
  return [
    phaseTitle(phase.titleParams, text),
    `${levelLabel(phase.level, text)} - ${phaseValueText(phase, text)}`,
    phaseReliabilityText(phase, text),
  ].join('\n');
}

/** The same text for an accessible name: one line. */
export function phaseAria(phase: MatchupPhase, text: MatchupText): string {
  return phaseTip(phase, text).replace(/\.?\n/g, '. ');
}

/** The rotation tags of the two teams on the court drawing ("P5") and their words, for the court labels. */
export function courtRotationLabels(phase: MatchupPhase, names: { A: string; B: string }, text: MatchupText): { rotations: { A: string; B: string }; rotationTips: { A: string; B: string } } {
  const tag = (team: 'A' | 'B') => text.rotationLabel(phase.sides[team].setterPosition);
  const tip = (team: 'A' | 'B') => text.t('matchupTipRotation', { team: names[team], rotation: tag(team), position: phase.sides[team].setterPosition });
  return { rotations: { A: tag('A'), B: tag('B') }, rotationTips: { A: tip('A'), B: tip('B') } };
}
