// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { I18nProvider } from '@src/i18n';
import type { Recommendation, TeamDiagnosis } from '../model/diagnosis';
import type { MatchupMessage } from '../model/types';
import { MatchupDiagnosis } from './MatchupDiagnosis';
import { useMatchupText } from './useMatchupText';

const topAttacker = (setterPosition: number, jersey: string, efficiency: number): MatchupMessage => ({
  key: 'matchup.diagnosis.topAttacker',
  tone: 'pro',
  params: { team: 'A', setterPosition, attackerKey: `a${jersey}`, attackerJersey: jersey, efficiency, share: 57, attacks: 14 },
});

const teamDiagnosis = (team: 'A' | 'B', strengths: MatchupMessage[]): TeamDiagnosis => ({
  team, strengths, weaknesses: [], dangerousServers: [], weakReception: [], reliableEnough: true,
} as unknown as TeamDiagnosis);

const recommendation: Recommendation = { kind: 'not_significant', recommended: null, alternative: null, messages: [] };

function Diagnosis({ strengths }: { strengths: MatchupMessage[] }) {
  const text = useMatchupText({ names: { A: 'Alfa', B: 'Beta' } });
  return <MatchupDiagnosis diagnosis={{ A: teamDiagnosis('A', strengths), B: teamDiagnosis('B', []) }} recommendation={recommendation} proposals={[]} text={text} />;
}

describe('MatchupDiagnosis: strong points', () => {
  afterEach(() => cleanup());

  it('does not list as a strong point an attacker with an efficiency of zero or below', () => {
    render(<I18nProvider><Diagnosis strengths={[topAttacker(4, '1', 0), topAttacker(3, '9', 38), topAttacker(2, '7', -12)]} /></I18nProvider>);
    const block = document.querySelector('[data-diagnosis-team="A"]') as HTMLElement;
    const items = Array.from(block.querySelectorAll('li')).map((item) => item.textContent ?? '');
    expect(items).toHaveLength(1);
    expect(items[0]).toContain('In P3 the strong point of Alfa is #9');
    expect(items[0]).toContain('38%');
    expect(block.textContent).not.toContain('0%');
  });

  it('says there is nothing to note when that was the only remark', () => {
    render(<I18nProvider><Diagnosis strengths={[topAttacker(4, '1', 0)]} /></I18nProvider>);
    const block = document.querySelector('[data-diagnosis-team="A"]') as HTMLElement;
    expect(block.querySelectorAll('li')).toHaveLength(0);
    expect(block.querySelector('.matchup-diagnosis__group')).toBeNull();
  });
});
