// SPDX-License-Identifier: AGPL-3.0-or-later

/** Anything that translates the rotation label: the `t` of useTranslation, a model-level ViewT, a PDF translate callback. */
export type RotationLabelT = (key: 'teamRotationLabel', params: { n: number }) => string;

/**
 * Label of a rotation (1-6) shown to the user: "P1" in Italian, "Z1" in English
 * (the letter follows the language, see `teamRotationLabel`). Never use it for
 * internal keys or stored values.
 */
export function rotationLabel(t: RotationLabelT, rotation: number): string {
  return t('teamRotationLabel', { n: rotation });
}

/** Just the letter of the rotation label ("P" in Italian, "Z" in English): for column headers and legends. */
export function rotationLetter(t: RotationLabelT): string {
  return rotationLabel(t, 1).replace(/\d+/g, '');
}
