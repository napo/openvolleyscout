// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { en } from '@src/i18n/locales/en';
import { it as itLocale } from '@src/i18n/locales/it';
import { matchupUiEn } from '@src/i18n/locales/matchup-ui-en';
import { matchupUiIt } from '@src/i18n/locales/matchup-ui-it';
import { MATCHUP_START_MESSAGES } from '../model/constraints';
import { DIAGNOSIS_MESSAGE_KEYS } from '../model/diagnosis';
import { MATCHUP_ANALYSIS_MESSAGES } from '../model/messages';
import type { MatchupMessage, MatchupPlayers } from '../model/types';
import { createMatchupText, formatMatchupNumber, matchupMessageLocaleKey, type MatchupTranslate } from './matchup-text';

const CATALOGUE: Record<string, readonly string[]> = { ...MATCHUP_ANALYSIS_MESSAGES, ...MATCHUP_START_MESSAGES, ...DIAGNOSIS_MESSAGE_KEYS };
const LOCALES: Record<string, Record<string, string>> = { it: itLocale, en };
const FRAGMENTS: Record<string, Record<string, string>> = { it: matchupUiIt, en: matchupUiEn };
const EM_DASH = String.fromCharCode(0x2014);

const placeholders = (value: string): string[] => [...value.matchAll(/{{\s*(\w+)\s*}}/g)].map((match) => match[1]);

/** A translate function over a plain dictionary, with the same rules as the app's `t`. */
const translator = (dictionary: Record<string, string>): MatchupTranslate => (key, params) => {
  const template = dictionary[key] ?? key;
  return params
    ? template.replace(/{{\s*(\w+)\s*}}/g, (match, name: string) => (Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : match))
    : template;
};

/** The locale keys that are variants of a message ("<key>_zero", "<key>_<reason>") with the message they belong to. */
function variantsOf(dictionary: Record<string, string>): Array<{ localeKey: string; messageKey: string }> {
  const baseKeys = new Map(Object.keys(CATALOGUE).map((key) => [matchupMessageLocaleKey(key), key]));
  const result: Array<{ localeKey: string; messageKey: string }> = [];
  for (const localeKey of Object.keys(dictionary)) {
    if (!localeKey.startsWith('matchupMsg_') || baseKeys.has(localeKey)) continue;
    const base = [...baseKeys.keys()].filter((key) => localeKey.startsWith(`${key}_`)).sort((a, b) => b.length - a.length)[0];
    result.push({ localeKey, messageKey: base ? (baseKeys.get(base) as string) : '' });
  }
  return result;
}

describe('matchup message catalogue', () => {
  it('maps a module key to its locale key', () => {
    expect(matchupMessageLocaleKey('matchup.phase.cp.above')).toBe('matchupMsg_phase_cp_above');
    expect(matchupMessageLocaleKey('matchup.diagnosis.reason.constraint.avoidServer')).toBe('matchupMsg_diagnosis_reason_constraint_avoidServer');
  });

  it.each(Object.keys(LOCALES))('%s has a sentence for every message key of the module', (locale) => {
    const missing = Object.keys(CATALOGUE).filter((key) => !LOCALES[locale][matchupMessageLocaleKey(key)]?.trim());
    expect(missing).toEqual([]);
  });

  it.each(Object.keys(LOCALES))('%s uses only the params of the catalogue as placeholders', (locale) => {
    const wrong: string[] = [];
    for (const [key, params] of Object.entries(CATALOGUE)) {
      const sentence = LOCALES[locale][matchupMessageLocaleKey(key)] ?? '';
      for (const name of placeholders(sentence)) if (!params.includes(name)) wrong.push(`${key}: ${name}`);
    }
    expect(wrong).toEqual([]);
  });

  it.each(Object.keys(LOCALES))('%s variants belong to a message and use only its params', (locale) => {
    const wrong: string[] = [];
    for (const { localeKey, messageKey } of variantsOf(LOCALES[locale])) {
      if (!messageKey) { wrong.push(`${localeKey}: no message`); continue; }
      for (const name of placeholders(LOCALES[locale][localeKey])) if (!CATALOGUE[messageKey].includes(name)) wrong.push(`${localeKey}: ${name}`);
    }
    expect(wrong).toEqual([]);
  });

  it('has the same keys and the same placeholders in Italian and in English', () => {
    expect(Object.keys(matchupUiIt).sort()).toEqual(Object.keys(matchupUiEn).sort());
    const different = Object.keys(matchupUiEn).filter((key) =>
      placeholders(FRAGMENTS.en[key]).sort().join() !== placeholders(FRAGMENTS.it[key] ?? '').sort().join());
    expect(different).toEqual([]);
  });

  it.each(Object.keys(FRAGMENTS))('%s texts keep the plain-language rules', (locale) => {
    const banned = /\b(delta|pareto|shrinkage|baseline|campione|significativ\w*|dominat\w*|esito|vincol\w*|visite attese|punti di probabilit\w*|probability points?|significan\w*|constraints?|sample)\b/i;
    const abbreviations = /\b(CP|BP)\b/;
    // The names of the placeholders are code, not text the coach reads.
    const wrong = Object.entries(FRAGMENTS[locale])
      .map(([key, value]) => [key, value.replace(/{{[^}]*}}/g, '')])
      .filter(([, value]) => value.includes(EM_DASH) || banned.test(value) || abbreviations.test(value) || /\d[.,]\d{3}/.test(value))
      .map(([key]) => key);
    expect(wrong).toEqual([]);
  });

  it('writes a real sentence for every key, with every placeholder filled', () => {
    for (const locale of Object.keys(LOCALES)) {
      const text = createMatchupText(translator(LOCALES[locale]), locale, { names: { A: 'Alfa', B: 'Beta' } });
      for (const [key, names] of Object.entries(CATALOGUE)) {
        const params: MatchupMessage['params'] = {};
        for (const name of names) {
          params[name] = name.endsWith('Name') || name.endsWith('Key') || name.endsWith('Jersey') ? '7'
            : name === 'team' || name === 'firstServe' ? 'A'
            : name === 'side' ? 'cp'
            : name.endsWith('Role') ? 'setter'
            : name === 'setterPositions' || (name === 'rotations' && !key.includes('proposal')) ? '4,3'
            : name === 'reason' ? 'smallDifference'
            : 3;
        }
        const sentence = text.text({ key, params, tone: 'info' });
        expect(sentence, `${locale} ${key}`).not.toMatch(/{{|}}|matchupMsg_/);
        expect(sentence.length, `${locale} ${key}`).toBeGreaterThan(10);
      }
    }
  });
});

describe('matchup text helper', () => {
  const players: { A: MatchupPlayers; B: MatchupPlayers } = {
    A: { a9: { key: 'a9', jersey: '9', name: 'Rossi', role: 'outside' } },
    B: { b4: { key: 'b4', jersey: '4', name: 'Bianchi', role: 'setter' }, b9: { key: 'b9', jersey: '9', role: 'opposite' } },
  };
  const italian = createMatchupText(translator(itLocale), 'it', { names: { A: 'Alfa', B: 'Beta' }, players });
  const english = createMatchupText(translator(en), 'en', { names: { A: 'Alfa', B: 'Beta' }, players });

  it('writes numbers with the decimal separator of the language', () => {
    expect(italian.formatNumber(72.5, 1)).toBe('72,5');
    expect(english.formatNumber(72.5, 1)).toBe('72.5');
    expect(italian.formatNumber(72.46)).toBe('72,5');
    expect(italian.formatNumber(1234.5, 0)).toBe('1235');
    expect(formatMatchupNumber(-0.01, 0, 'it')).toBe('0');
    expect(formatMatchupNumber(Number.NaN, 1, 'it')).toBe('-');
  });

  it('labels rotations through the rotation label of the app', () => {
    expect(italian.rotationLabel(4)).toBe('P4');
    expect(italian.rotationOf(1)).toBe('P6');
    const custom = createMatchupText(translator({ ...en, teamRotationLabel: 'R{{n}}' }), 'en');
    expect(custom.rotationOf(0)).toBe('R1');
    expect(custom.text({ key: 'matchup.diagnosis.recommended', tone: 'pro', params: { start: 4, winProbability: 54.3, otherStart: 1, deltaPoints: 2.2 } }))
      .toBe('Start in R4: your team wins about 54 sets out of 100, 2 more than starting in R1.');
  });

  it('turns the params into words a coach reads: rotations, names, counts, whole numbers', () => {
    expect(italian.text({
      key: 'matchup.diagnosis.proposal.avoidServer',
      tone: 'info',
      params: {
        serverKey: 'b9', serverJersey: '9', serverSetterPosition: 1, serverEfficiency: 41.2, teamServeEfficiency: 20.1, serves: 30,
        rotations: 2, setterPositions: '3,6', weakestSetterPosition: 3, weakestCp: 44.4,
      },
    })).toBe('Il loro servizio più pericoloso è quello di #9. Conviene tenerlo lontano da P3, P6, dove la tua squadra riceve peggio.');

    expect(italian.text({
      key: 'matchup.encounter.serverVsRotation',
      tone: 'info',
      params: { aName: 'Alfa', bName: 'Beta', team: 'B', serverKey: 'b4', serverJersey: '4', ownSetterPosition: 1, againstSetterPosition: 4, n: 19 },
    })).toBe('#4 Bianchi di Beta batte contro la rotazione P4 per circa 19 scambi del set.');

    expect(english.text({
      key: 'matchup.encounter.serverVsRotation',
      tone: 'info',
      params: { aName: 'Alfa', bName: 'Beta', team: 'A', serverKey: 'a9', serverJersey: '9', ownSetterPosition: 1, againstSetterPosition: 4, n: 1 },
    })).toBe('#9 Rossi of Alfa serves against the rotation P4 for about 1 rally of the set.');
  });

  it('never gives the surname of the other team to a shirt number', () => {
    // Key b9 with shirt 9 exists in B without a name; a9 (Rossi) has the same shirt in A.
    expect(italian.text({
      key: 'matchup.phase.server.opponent',
      tone: 'info',
      params: { aName: 'Alfa', bName: 'Beta', serverKey: 'b9', serverJersey: '9', aSetterPosition: 4, bSetterPosition: 1 },
    })).toBe("Al servizio per Beta c'è #9, contro la rotazione P4 di Alfa.");
  });

  it('rounds to whole numbers inside sentences and says "less than 1" for a tiny difference', () => {
    const message = (deltaPoints: number): MatchupMessage => ({
      key: 'matchup.diagnosis.bestByAHair', tone: 'info', params: { start: 1, winProbability: 51.26, otherStart: 6, deltaPoints },
    });
    expect(italian.text(message(0.4))).toBe('P1 è la partenza migliore, ma di pochissimo: meno di 1 set su 100 in più rispetto a P6.');
    expect(italian.text(message(1.4))).toContain(': 1 set su 100');
    expect(italian.text({ key: 'matchup.phase.cp.above', tone: 'pro', params: { aName: 'Alfa', bName: 'Beta', aSetterPosition: 1, bSetterPosition: 1, success: 72.5, baseline: 60, delta: 12.5 } }))
      .toBe('Qui Alfa riceve e vince circa 73 scambi su 100: più del normale, che è 60.');
  });

  it('uses the variant of a message for its reason and for a count of zero', () => {
    const notSignificant = (reason: string): MatchupMessage => ({
      key: 'matchup.diagnosis.notSignificant', tone: 'info', params: { reason, deltaPoints: 0.3, thresholdPoints: 1.5, lowRalliesShare: 60, minRallies: 8 },
    });
    expect(italian.text(notSignificant('smallDifference'))).toBe('Le partenze si equivalgono: i dati non mostrano una scelta chiaramente migliore.');
    expect(italian.text(notSignificant('smallSample'))).toBe('Pochi dati: stima poco sicura. Molte fasi del set sono state rilevate per meno di 8 scambi.');
    expect(italian.text(notSignificant('both'))).toContain('i dati sono pochi');

    const avoid = (n: number): MatchupMessage => ({
      key: 'matchup.start.tradeoff.constraintBest.avoidServer',
      tone: 'info',
      params: {
        aName: 'Alfa', bName: 'Beta', constraintId: 'x', priority: 1, setterPosition: 5, n, winProbability: 50, bestWinProbability: 51.1,
        delta: -1.1, bestSetterPosition: 1, serverKey: 'b9', serverJersey: '9', rotations: '4',
      },
    });
    expect(italian.text(avoid(0))).toBe('Partendo in P5, #9 non batte mai contro P4. Però Alfa vince circa 1 set su 100 in meno che partendo in P1.');
    expect(italian.text(avoid(19))).toContain('solo per circa 19 scambi');

    // The same request as a reason of the recommended start: "never", not "about 0 rallies".
    const reason = (n: number): MatchupMessage => ({
      key: 'matchup.diagnosis.reason.constraint.avoidServer',
      tone: 'pro',
      params: { start: 1, otherStart: 3, constraintId: 'x', priority: 2, n, otherN: 6, serverKey: 'b9', serverJersey: '9', rotations: '3,2' },
    });
    expect(italian.text(reason(0))).toBe('#9 non batte mai contro P3, P2, mentre partendo in P3 lo fa per 6 scambi.');
    expect(english.text(reason(0))).toBe('#9 never serves against P3, P2; starting in P3 it happens for 6 rallies.');
    expect(italian.text(reason(4))).toBe('#9 batte contro P3, P2 solo per circa 4 scambi del set, contro 6 scambi partendo in P3.');
    for (const helper of [italian, english]) expect(helper.text(reason(0))).not.toMatch(/\b0\b/);
  });

  it('names the side, the team and the role in words', () => {
    expect(english.text({
      key: 'matchup.phase.ownRotation.weak', tone: 'con', params: { aName: 'Alfa', aSetterPosition: 4, side: 'cp', rate: 31.2, teamRate: 55, rallies: 20 },
    })).toBe('P4 is a weak rotation of Alfa when receiving: it wins 31 rallies out of 100, against 55 on average.');
    expect(english.text({
      key: 'matchup.encounter.attackerVsBlocker',
      tone: 'pro',
      params: {
        aName: 'Alfa', bName: 'Beta', team: 'A', attackerKey: 'a9', attackerJersey: '9', blockerKey: 'b4', blockerJersey: '4', blockerRole: 'setter',
        attackerNetPosition: 4, blockerNetPosition: 2, n: 12,
      },
    })).toBe('#9 Rossi of Alfa attacks in front of #4 Bianchi (Setter) for about 12 rallies of the set.');
    expect(english.count('sets', 1)).toBe('1 set');
    expect(italian.count('matches', 3)).toBe('3 partite');
    expect(italian.roleLabel('middle')).toBe('C');
    expect(italian.roleName(null)).toBe('');
  });
});
