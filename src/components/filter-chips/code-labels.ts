// SPDX-License-Identifier: AGPL-3.0-or-later
import type { CodeTableEntry } from '@src/domain/code-tables';
import { isSetterCallCode } from '@src/domain/match/code-tables';

type Translate = (key: 'codeTipZone' | 'codeTipBallType' | 'codeTipAttacker', values: Record<string, string | number>) => string;

/**
 * The explanation of a Base or Combination code, taken only from the team's table: the code and
 * its description, then the start zone, ball type and served attacker when the table has them
 * ("K1 - 1 TEMPO", "X5 - Fast in 4 · Zone 4 · Ball type Q · Attacker F"). A code the table does
 * not have is the code alone: no name is ever made up.
 */
export function describeCode(code: string, entry: CodeTableEntry | null | undefined, t: Translate): string {
  if (!entry) return code;
  const description = entry.description?.trim();
  const parts = [description ? `${code} - ${description}` : code];
  if (entry.startZone !== undefined) parts.push(t('codeTipZone', { zone: entry.startZone }));
  if (entry.ballType) parts.push(t('codeTipBallType', { type: entry.ballType }));
  if (entry.targetAttacker && entry.targetAttacker !== '-') parts.push(t('codeTipAttacker', { attacker: entry.targetAttacker }));
  return parts.join(' · ');
}

/** Whether the letter row is the setter calls one (K). */
export function isSetterCallLetter(letter: string): boolean {
  return isSetterCallCode(`${letter}1`);
}
