// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SkillEvaluation } from '../../../domain/common/enums';
import type { MatchEvent } from '../../../domain/events/types';
import type { BallTouch } from '../../../domain/touch/types';
import {
  BLOCK_TO_ATTACK_EVALUATION,
  RECEIVE_TO_SERVE_EVALUATION,
  SERVE_TO_RECEIVE_EVALUATION,
} from '../model/datavolley-flow';

/**
 * DataVolley "Verifica" of the code list (manual 4.5.3): reports the codes that do not follow from
 * each other - a compound code that does not match its pair, a point given to the wrong team,
 * a serve by the team that lost the point. It only reads the event log.
 */

export type CodeListIssueKind =
  | 'serve_receive_effect'
  | 'serve_receive_ball_type'
  | 'serve_receive_zone'
  | 'attack_block_effect'
  | 'point_wrong_team'
  | 'server_not_winner';

export interface CodeListIssue {
  kind: CodeListIssueKind;
  /** The event the message is about: the row to look at. */
  eventIndex: number;
  /** DataVolley-style pieces for the message: `found`, `expected` and the other code. */
  found: string;
  expected: string;
  other: string;
}

type TouchEvent = Extract<MatchEvent, { type: 'touch_recorded' }>;

const SKILL_LETTER: Partial<Record<BallTouch['skill'], string>> = {
  serve: 'S', receive: 'R', attack: 'A', block: 'B', dig: 'D', set: 'E', freeball: 'F', cover: 'D',
};
const ATTACK_TO_BLOCK_EVALUATION: Partial<Record<SkillEvaluation, SkillEvaluation>> = { '#': '=', '+': '-', '!': '!', '-': '+', '/': '#' };

const team = (side: BallTouch['teamSide']) => (side === 'home' ? '*' : 'a');
const label = (touch: BallTouch) => `${SKILL_LETTER[touch.skill] ?? '?'}${touch.evaluation ?? ''}`;
const zones = (touch: BallTouch) => `${touch.startZoneCode ?? ''}${touch.endZoneCode ?? ''}`;

interface RallyTouches {
  indices: number[];
  pointIndex: number | null;
}

function groupRallies(eventLog: readonly MatchEvent[]): Map<string, RallyTouches> {
  const rallies = new Map<string, RallyTouches>();
  const get = (setNumber: number, rallyNumber: number) => {
    const key = `${setNumber}-${rallyNumber}`;
    let rally = rallies.get(key);
    if (!rally) rallies.set(key, rally = { indices: [], pointIndex: null });
    return rally;
  };
  eventLog.forEach((event, index) => {
    if (event.type === 'touch_recorded') get(event.touch.setNumber, event.touch.rallyNumber).indices.push(index);
    else if (event.type === 'point_awarded') get(event.setNumber, event.rallyNumber).pointIndex = index;
  });
  return rallies;
}

export function verifyCodeList(eventLog: readonly MatchEvent[]): CodeListIssue[] {
  const issues: CodeListIssue[] = [];
  const touchAt = (index: number) => (eventLog[index] as TouchEvent).touch;
  const rallies = groupRallies(eventLog);

  rallies.forEach((rally) => {
    // Pairs of touches next to each other.
    for (let i = 0; i + 1 < rally.indices.length; i += 1) {
      const first = touchAt(rally.indices[i]);
      const secondIndex = rally.indices[i + 1];
      const second = touchAt(secondIndex);
      if (first.teamSide === second.teamSide) continue;

      if (first.skill === 'serve' && second.skill === 'receive') {
        if (first.evaluation && second.evaluation && first.evaluation !== '=' && RECEIVE_TO_SERVE_EVALUATION[second.evaluation] !== first.evaluation) {
          issues.push({ kind: 'serve_receive_effect', eventIndex: secondIndex, found: label(second), expected: `R${SERVE_TO_RECEIVE_EVALUATION[first.evaluation] ?? ''}`, other: label(first) });
        }
        if (first.skillTypeCode && second.skillTypeCode && first.skillTypeCode !== second.skillTypeCode) {
          issues.push({ kind: 'serve_receive_ball_type', eventIndex: secondIndex, found: second.skillTypeCode, expected: first.skillTypeCode, other: label(first) });
        }
        if (zones(first) && zones(second) && zones(first) !== zones(second)) {
          issues.push({ kind: 'serve_receive_zone', eventIndex: secondIndex, found: zones(second), expected: zones(first), other: label(first) });
        }
      } else if (first.skill === 'attack' && second.skill === 'block' && first.evaluation && second.evaluation) {
        const expected = ATTACK_TO_BLOCK_EVALUATION[first.evaluation];
        const fits = expected === second.evaluation || BLOCK_TO_ATTACK_EVALUATION[second.evaluation] === first.evaluation;
        // B/ (net invasion) has no attack pair: the point goes to the attacker.
        if (expected && !fits && second.evaluation !== '/') {
          issues.push({ kind: 'attack_block_effect', eventIndex: secondIndex, found: label(second), expected: `B${expected}`, other: label(first) });
        }
      }
    }

    // The point against the last code of the rally.
    if (rally.pointIndex !== null && rally.indices.length > 0) {
      const point = eventLog[rally.pointIndex];
      const last = touchAt(rally.indices[rally.indices.length - 1]);
      if (point.type === 'point_awarded' && last.evaluation) {
        const expectedTeam = last.evaluation === '#' && last.skill !== 'receive' && last.skill !== 'set' && last.skill !== 'dig' && last.skill !== 'freeball' && last.skill !== 'cover'
          ? last.teamSide
          : last.evaluation === '=' && last.skill !== 'receive' && last.skill !== 'set' && last.skill !== 'dig' && last.skill !== 'freeball' && last.skill !== 'cover'
            ? (last.teamSide === 'home' ? 'away' : 'home')
            : last.skill === 'receive' && last.evaluation === '=' ? (last.teamSide === 'home' ? 'away' : 'home') : null;
        if (expectedTeam && expectedTeam !== point.teamSide) {
          issues.push({ kind: 'point_wrong_team', eventIndex: rally.pointIndex, found: `${team(point.teamSide)}p`, expected: `${team(expectedTeam)}p`, other: label(last) });
        }
      }
    }
  });

  // The team that won the point serves next.
  const ordered = [...rallies.entries()].map(([key, rally]) => ({ key, rally }));
  ordered.forEach(({ rally }, i) => {
    const next = ordered[i + 1]?.rally;
    if (!next || rally.pointIndex === null || next.indices.length === 0) return;
    const point = eventLog[rally.pointIndex];
    const nextFirst = touchAt(next.indices[0]);
    const firstOfRally = touchAt(rally.indices[0] ?? next.indices[0]);
    if (point.type !== 'point_awarded' || nextFirst.skill !== 'serve' || firstOfRally.setNumber !== nextFirst.setNumber) return;
    if (nextFirst.teamSide !== point.teamSide) {
      issues.push({ kind: 'server_not_winner', eventIndex: next.indices[0], found: team(nextFirst.teamSide), expected: team(point.teamSide), other: `${team(point.teamSide)}p` });
    }
  });

  return issues.sort((a, b) => a.eventIndex - b.eventIndex);
}
