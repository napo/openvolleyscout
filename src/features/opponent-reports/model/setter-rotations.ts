// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SetterDistributionViewConfig } from '@src/domain/opponent-report/types';

/** Rotations as they are read and written everywhere: P1, P6, P5, P4, P3, P2. */
export const SETTER_VIEW_ROTATION_ORDER: readonly number[] = [1, 6, 5, 4, 3, 2];

/** One-tap choices: the setter in the back row (three attackers at the net) or in the front row (two). */
export const SETTER_ROTATION_PRESETS = {
  backRow: [1, 6, 5],
  frontRow: [4, 3, 2],
} as const satisfies Record<string, readonly number[]>;
export type SetterRotationPreset = keyof typeof SETTER_ROTATION_PRESETS;

/**
 * Key of the one court that sums several rotations. It does not depend on the rotations chosen,
 * so what the coach edits on that court stays when the choice changes. The courts of a single
 * rotation keep their `P1`..`P6` keys.
 */
export const SETTER_POOLED_COURT_KEY = 'pool';

type RotationChoice = Pick<SetterDistributionViewConfig, 'rotations'>;

/** The rotations the coach chose, valid and in reading order; empty when the view keeps all six. */
export function chosenSetterRotations(view: RotationChoice): number[] {
  const chosen = new Set(view.rotations ?? []);
  const valid = SETTER_VIEW_ROTATION_ORDER.filter((rotation) => chosen.has(rotation));
  return valid.length === SETTER_VIEW_ROTATION_ORDER.length ? [] : valid;
}

/** The rotations a view counts, in reading order: the chosen ones, or all six. */
export function countedSetterRotations(view: RotationChoice): number[] {
  const chosen = chosenSetterRotations(view);
  return chosen.length > 0 ? chosen : [...SETTER_VIEW_ROTATION_ORDER];
}

/** The preset a choice of rotations is equal to, if any. */
export function setterRotationPresetOf(rotations: readonly number[] | undefined): SetterRotationPreset | null {
  const chosen = chosenSetterRotations({ rotations: rotations ? [...rotations] : undefined });
  const match = (Object.keys(SETTER_ROTATION_PRESETS) as SetterRotationPreset[]).find((preset) => {
    const values: readonly number[] = SETTER_ROTATION_PRESETS[preset];
    return values.length === chosen.length && values.every((rotation) => chosen.includes(rotation));
  });
  return match ?? null;
}
