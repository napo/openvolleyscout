// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Plain sentences for the requests of the coach (the "constraints" of the module): what a request
// asks for, and what a start gives for it.

import type { Constraint, ConstraintMeasure, ConstraintPriority, UnresolvedReason } from '../model/constraints';
import type { RotationIndex } from '../model/types';
import type { MatchupText } from './matchup-text';

const UNRESOLVED_KEYS = {
  unknownPlayer: 'matchupRequestUnresolved_unknownPlayer',
  playerNotInLineup: 'matchupRequestUnresolved_playerNotInLineup',
  netPlaceUnknown: 'matchupRequestUnresolved_netPlaceUnknown',
  unknownServer: 'matchupRequestUnresolved_unknownServer',
  noQualifiedServer: 'matchupRequestUnresolved_noQualifiedServer',
  noRotations: 'matchupRequestUnresolved_noRotations',
  noReceptionData: 'matchupRequestUnresolved_noReceptionData',
} as const satisfies Record<UnresolvedReason, string>;

export const PRIORITY_KEYS = {
  1: 'matchupPriority1',
  2: 'matchupPriority2',
  3: 'matchupPriority3',
} as const satisfies Record<ConstraintPriority, string>;

const rotationNames = (rotations: readonly RotationIndex[], text: MatchupText): string =>
  rotations.map((rotation) => text.rotationOf(rotation)).join(', ');

/** What the request asks for, in one sentence. */
export function describeConstraint(constraint: Constraint, text: MatchupText): string {
  const { t } = text;
  if (constraint.kind === 'attack') {
    return t(constraint.role === 'attacker' ? 'matchupRequestAttacker' : 'matchupRequestBlocker', {
      mine: text.playerLabel('A', constraint.myPlayerKey),
      theirs: text.playerLabel('B', constraint.theirPlayerKey),
    });
  }
  if (constraint.kind === 'avoidServer') {
    const server = text.playerLabel('B', constraint.theirServerKey);
    if ('rotations' in constraint.against) {
      return t('matchupRequestAvoidServer', { server, rotations: rotationNames(constraint.against.rotations, text) });
    }
    const count = constraint.against.weakestN;
    return t(count === 1 ? 'matchupRequestAvoidServerWeakest_one' : 'matchupRequestAvoidServerWeakest_other', { server, count });
  }
  if (constraint.myServerKey !== undefined) {
    const server = text.playerLabel('A', constraint.myServerKey);
    if ('rotations' in constraint.against) {
      return t('matchupRequestSeekServerOfRotations', { server, rotations: rotationNames(constraint.against.rotations, text) });
    }
    const count = constraint.against.weakestN;
    return t(count === 1 ? 'matchupRequestSeekServerOf_one' : 'matchupRequestSeekServerOf_other', { server, count });
  }
  if ('rotations' in constraint.against) {
    return t('matchupRequestSeekServerRotations', { rotations: rotationNames(constraint.against.rotations, text) });
  }
  const count = constraint.against.weakestN;
  return t(count === 1 ? 'matchupRequestSeekServer_one' : 'matchupRequestSeekServer_other', { count });
}

/** What a start gives for the request: in how many rallies of the set it happens, or why it cannot be counted. */
export function describeMeasure(measure: ConstraintMeasure, start: string, text: MatchupText): string {
  const { t } = text;
  if (!measure.resolved) {
    return t(UNRESOLVED_KEYS[measure.unresolvedReason ?? 'unknownPlayer']);
  }
  if (measure.n === 0) return t('matchupRequestMeasureNever', { start });
  return t('matchupRequestMeasure', { start, rallies: text.count('rallies', measure.n) });
}
