// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SkillEvaluation, SkillType } from '@src/domain/common/enums';
import { isSetterCallCode } from '@src/domain/match/code-tables';
import {
  ATTACK_SUBTYPES,
  type AttackSubtype,
  type BallTouch,
  type NumBlockers,
} from '@src/domain/touch/types';

/** The boxes of DataVolley's guided "modify code" window, in the order of the code. */
export interface GuidedFields {
  playerId?: string;
  /** Ball type: H, M, Q... */
  skillTypeCode?: string;
  evaluation?: SkillEvaluation;
  /** Attack combination (attack) or setter call (set). */
  actionCode?: string;
  startZone?: string;
  endZone?: string;
  endSubzone?: string;
  attackSubtype?: AttackSubtype;
  numBlockers?: NumBlockers;
}

export interface GuidedOptions {
  ballTypes: readonly string[];
  /** Which table the combination box takes its codes from. */
  action: 'combination' | 'setterCall' | null;
  subtypes: readonly AttackSubtype[];
  blockers: boolean;
}

export const GUIDED_EVALUATIONS: readonly SkillEvaluation[] = ['#', '+', '!', '-', '/', '='];
export const GUIDED_ZONES = ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const;
export const GUIDED_SUBZONES = ['A', 'B', 'C', 'D'] as const;

/** The boxes that make sense for a skill: DataVolley shows only the codes that can go in each position. */
export function guidedOptions(skill: SkillType): GuidedOptions {
  return {
    ballTypes: skill === 'attack'
      ? ['H', 'M', 'Q', 'T', 'U', 'N', 'O']
      : skill === 'serve' || skill === 'receive'
        ? ['H', 'M', 'Q']
        : [],
    action: skill === 'attack' ? 'combination' : skill === 'set' ? 'setterCall' : null,
    subtypes: skill === 'attack' ? ATTACK_SUBTYPES : [],
    blockers: skill === 'attack' || skill === 'block',
  };
}

export function guidedFieldsOfTouch(touch: BallTouch): GuidedFields {
  const end = (touch.endZoneCode ?? '').trim().toUpperCase();
  return {
    playerId: touch.playerId,
    skillTypeCode: touch.skillTypeCode?.toUpperCase(),
    evaluation: touch.evaluation,
    actionCode: touch.skill === 'set' ? touch.setterCallCode : touch.combinationCode,
    startZone: (touch.startZoneCode ?? '').trim().charAt(0) || undefined,
    endZone: end.charAt(0) || undefined,
    endSubzone: /^[1-9][A-D]$/.test(end) ? end.charAt(1) : undefined,
    attackSubtype: touch.attackSubtype,
    numBlockers: touch.numBlockers,
  };
}

/** The touch with the boxes of the window; a box left empty clears that field. */
export function applyGuidedFields(touch: BallTouch, fields: GuidedFields): BallTouch {
  const options = guidedOptions(touch.skill);
  const next: BallTouch = { ...touch };
  if (fields.playerId) next.playerId = fields.playerId;
  if (fields.evaluation) next.evaluation = fields.evaluation;
  if (options.ballTypes.length > 0) next.skillTypeCode = fields.skillTypeCode || undefined;
  if (options.action === 'combination') {
    const code = fields.actionCode?.trim().toUpperCase();
    next.combinationCode = code && !isSetterCallCode(code) ? code : undefined;
  } else if (options.action === 'setterCall') {
    next.setterCallCode = fields.actionCode?.trim().toUpperCase() || undefined;
  }
  next.startZoneCode = fields.startZone || undefined;
  next.endZoneCode = fields.endZone ? `${fields.endZone}${fields.endSubzone ?? ''}` : undefined;
  if (options.subtypes.length > 0) next.attackSubtype = fields.attackSubtype;
  if (options.blockers) next.numBlockers = fields.numBlockers;
  return next;
}
