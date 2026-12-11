// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SkillEvaluation } from '../../../domain/common/enums';
import type { MatchEvent } from '../../../domain/events/types';
import type { DataVolleyCodeTables } from '../../../domain/match/code-tables';
import type { BallTouch } from '../../../domain/touch/types';
import {
  ATTACK_TO_DIG_EVALUATION,
  BLOCK_TO_ATTACK_EVALUATION,
  RECEIVE_TO_SERVE_EVALUATION,
  SERVE_TO_RECEIVE_EVALUATION,
} from '../model/datavolley-flow';

/**
 * DataVolley "Modifica codici composti" (manual, Modifica codice): after a code of the list is
 * edited, the code tied to it by the compound table follows - serve with the opponent reception,
 * attack with the opponent block or dig. The scout can still change any field of either code.
 */

type TouchEvent = Extract<MatchEvent, { type: 'touch_recorded' }>;
type EvaluationMap = Partial<Record<SkillEvaluation, SkillEvaluation>>;

/** Attack effect -> the block effect that goes with it (inverse of the block table; A+ pairs with B-). */
const ATTACK_TO_BLOCK_EVALUATION: EvaluationMap = { '#': '=', '+': '-', '!': '!', '-': '+', '/': '#' };
/** Dig effect -> the attack effect that goes with it (inverse of the attack-dig table). */
const DIG_TO_ATTACK_EVALUATION: EvaluationMap = { '#': '-', '-': '+', '=': '#' };

function isTouchEvent(event: MatchEvent | undefined): event is TouchEvent {
  return event?.type === 'touch_recorded';
}

function sameRally(a: BallTouch, b: BallTouch): boolean {
  return a.setNumber === b.setNumber && a.rallyNumber === b.rallyNumber;
}

/** The touch event next to `index` in the same rally, or -1. */
function adjacentTouchIndex(eventLog: readonly MatchEvent[], index: number, step: 1 | -1): number {
  const base = eventLog[index];
  if (!isTouchEvent(base)) return -1;
  for (let i = index + step; i >= 0 && i < eventLog.length; i += step) {
    const event = eventLog[i];
    if (!isTouchEvent(event)) continue;
    return sameRally(event.touch, base.touch) ? i : -1;
  }
  return -1;
}

interface Pairing {
  relatedIndex: number;
  evaluationMap: EvaluationMap;
  sharesBallTypeAndZones: boolean;
}

function findPairing(eventLog: readonly MatchEvent[], index: number, touch: BallTouch): Pairing | null {
  const look = (step: 1 | -1, skills: readonly BallTouch['skill'][]) => {
    const relatedIndex = adjacentTouchIndex(eventLog, index, step);
    const related = relatedIndex >= 0 ? (eventLog[relatedIndex] as TouchEvent).touch : null;
    if (!related || related.teamSide === touch.teamSide || !skills.includes(related.skill)) return null;
    return { relatedIndex, related };
  };
  switch (touch.skill) {
    case 'serve': {
      const found = look(1, ['receive']);
      return found ? { relatedIndex: found.relatedIndex, evaluationMap: SERVE_TO_RECEIVE_EVALUATION, sharesBallTypeAndZones: true } : null;
    }
    case 'receive': {
      const found = look(-1, ['serve']);
      return found ? { relatedIndex: found.relatedIndex, evaluationMap: RECEIVE_TO_SERVE_EVALUATION, sharesBallTypeAndZones: true } : null;
    }
    case 'attack': {
      const found = look(1, ['block', 'dig']);
      if (!found) return null;
      return {
        relatedIndex: found.relatedIndex,
        evaluationMap: found.related.skill === 'block' ? ATTACK_TO_BLOCK_EVALUATION : ATTACK_TO_DIG_EVALUATION,
        sharesBallTypeAndZones: false,
      };
    }
    case 'block': {
      const found = look(-1, ['attack']);
      return found ? { relatedIndex: found.relatedIndex, evaluationMap: BLOCK_TO_ATTACK_EVALUATION, sharesBallTypeAndZones: false } : null;
    }
    case 'dig': {
      const found = look(-1, ['attack']);
      return found ? { relatedIndex: found.relatedIndex, evaluationMap: DIG_TO_ATTACK_EVALUATION, sharesBallTypeAndZones: false } : null;
    }
    default:
      return null;
  }
}

/**
 * The event log after the touch at `index` was edited from `before` to `after`: the tied touch
 * takes the same ball type and zones (serve and reception) and the effect the compound table
 * gives. An effect with no entry in the table (a serve error, an attack with no block pair) leaves
 * the tied touch as it was. The log is returned unchanged when nothing follows.
 */
export function propagateCompoundEdit(
  eventLog: readonly MatchEvent[],
  index: number,
  before: BallTouch,
  after: BallTouch,
  codeTables?: Pick<DataVolleyCodeTables, 'attackCombinations'>,
): MatchEvent[] {
  const withSet = propagateCombinationToSet(eventLog, index, before, after, codeTables);
  const pairing = findPairing(withSet, index, after);
  if (!pairing) return withSet;
  eventLog = withSet;
  const related = (eventLog[pairing.relatedIndex] as TouchEvent).touch;
  const patch: Partial<BallTouch> = {};

  if (after.evaluation && after.evaluation !== before.evaluation) {
    const mapped = pairing.evaluationMap[after.evaluation];
    if (mapped) patch.evaluation = mapped;
  }
  if (pairing.sharesBallTypeAndZones) {
    if (after.skillTypeCode && after.skillTypeCode !== before.skillTypeCode) patch.skillTypeCode = after.skillTypeCode;
    if (after.startZoneCode && after.startZoneCode !== before.startZoneCode) patch.startZoneCode = after.startZoneCode;
    if (after.endZoneCode && after.endZoneCode !== before.endZoneCode) patch.endZoneCode = after.endZoneCode;
  }

  const changed = (Object.keys(patch) as (keyof BallTouch)[]).some((key) => patch[key] !== related[key]);
  if (!changed) return [...eventLog];
  return eventLog.map((event, i) => (i === pairing.relatedIndex ? { ...(event as TouchEvent), touch: { ...related, ...patch } } : event));
}

/**
 * "Combinazione attacco": a new attack combination gives the set before it the ball type the
 * combination implies (X5 to X6: the set ET becomes EQ). The side served (F / B) is not kept on
 * the set, so it is not touched.
 */
function propagateCombinationToSet(
  eventLog: readonly MatchEvent[],
  index: number,
  before: BallTouch,
  after: BallTouch,
  codeTables?: Pick<DataVolleyCodeTables, 'attackCombinations'>,
): MatchEvent[] {
  if (after.skill !== 'attack' || !after.combinationCode || after.combinationCode === before.combinationCode) return [...eventLog];
  const ballType = codeTables?.attackCombinations.find((entry) => entry.code === after.combinationCode)?.ballType;
  if (!ballType) return [...eventLog];
  const previousIndex = adjacentTouchIndex(eventLog, index, -1);
  const previous = previousIndex >= 0 ? (eventLog[previousIndex] as TouchEvent).touch : null;
  if (!previous || previous.skill !== 'set' || previous.teamSide !== after.teamSide || previous.skillTypeCode === ballType) return [...eventLog];
  return eventLog.map((event, i) => (i === previousIndex ? { ...(event as TouchEvent), touch: { ...previous, skillTypeCode: ballType, setType: ballType } } : event));
}
