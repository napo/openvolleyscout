// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { MATCHUP_START_MESSAGES } from './constraints';
import { DIAGNOSIS_MESSAGE_KEYS } from './diagnosis';
import {
  CURRENT_MATCH_MESSAGE_KEYS,
  currentMatchMessage,
  currentMatchMessageParamNames,
  MATCHUP_CURRENT_MATCH_MESSAGES,
  MATCHUP_HISTORY_MESSAGE_KEYS,
  MATCHUP_NEXT_SET_MESSAGE_KEYS,
  MATCHUP_RETRO_MESSAGE_KEYS,
  MATCHUP_STREAK_MESSAGE_KEYS,
} from './history-messages';
import { historyOf, loadProject, messagesIn, playSet, setRecord, STUTTGART_FILE, withCompletedSets } from './history-test-utils';
import { buildCurrentMatchDataset } from './match-history';
import { MATCHUP_ANALYSIS_MESSAGES } from './messages';
import { nextSetPlan } from './next-set';
import { referenceIncastro } from './reference-incastro';
import { perSetRetrospective } from './retrospective';
import { ownStreakMessage, proposeAvoidFromStreaks, servingStreaks, streakMessage } from './serving-streaks';
import type { MatchupMessage } from './types';

const PREFIXES = ['matchup.history.', 'matchup.nextSet.', 'matchup.streak.', 'matchup.retro.'] as const;
const isOurs = (key: string): boolean => PREFIXES.some((prefix) => key.startsWith(prefix));

describe('catalogue of the current-match messages', () => {
  it('has one list of keys for each prefix, and their union', () => {
    const lists: Array<[string, readonly string[]]> = [
      ['matchup.history.', MATCHUP_HISTORY_MESSAGE_KEYS],
      ['matchup.nextSet.', MATCHUP_NEXT_SET_MESSAGE_KEYS],
      ['matchup.streak.', MATCHUP_STREAK_MESSAGE_KEYS],
      ['matchup.retro.', MATCHUP_RETRO_MESSAGE_KEYS],
    ];
    for (const [prefix, keys] of lists) {
      expect(keys.length).toBeGreaterThan(0);
      for (const key of keys) expect(key.startsWith(prefix), key).toBe(true);
    }
    expect([...CURRENT_MATCH_MESSAGE_KEYS].sort()).toEqual(lists.flatMap(([, keys]) => keys).sort());
    expect(new Set(CURRENT_MATCH_MESSAGE_KEYS).size).toBe(CURRENT_MATCH_MESSAGE_KEYS.length);
    expect(Object.keys(MATCHUP_CURRENT_MATCH_MESSAGES)).toEqual(CURRENT_MATCH_MESSAGE_KEYS);
  });

  it('lists distinct param names, and no key is the parent of another', () => {
    for (const key of CURRENT_MATCH_MESSAGE_KEYS) {
      const names = currentMatchMessageParamNames(key);
      expect(names, key).not.toBeNull();
      expect(new Set(names).size, key).toBe(names!.length);
      // A translation file nests the keys: a key cannot also be the parent of another one.
      expect(CURRENT_MATCH_MESSAGE_KEYS.some((other) => other.startsWith(`${key}.`)), key).toBe(false);
    }
  });

  it('shares no key, and no translation key, with the other catalogues of the module', () => {
    const others = [...Object.keys(MATCHUP_ANALYSIS_MESSAGES), ...Object.keys(MATCHUP_START_MESSAGES), ...Object.keys(DIAGNOSIS_MESSAGE_KEYS)];
    const flat = (key: string) => key.replace(/\./g, '_');
    const taken = new Set(others.map(flat));
    for (const key of CURRENT_MATCH_MESSAGE_KEYS) expect(taken.has(flat(key)), key).toBe(false);
    expect(new Set(CURRENT_MATCH_MESSAGE_KEYS.map(flat)).size).toBe(CURRENT_MATCH_MESSAGE_KEYS.length);
    expect(others.some(isOurs)).toBe(false);
  });

  it('knows only its own keys', () => {
    expect(currentMatchMessageParamNames('matchup.retro.noSets')).toEqual([]);
    expect(currentMatchMessageParamNames('matchup.streak.runUnknownServer')).toEqual(['setNumber', 'setterPosition', 'points']);
    expect(currentMatchMessageParamNames('matchup.diagnosis.notSignificant')).toBeNull();
    expect(currentMatchMessageParamNames('toString')).toBeNull();
  });

  it('builds a message as key, params and tone', () => {
    expect(currentMatchMessage('matchup.history.lowData', 'info', { rallies: 5 })).toEqual({ key: 'matchup.history.lowData', params: { rallies: 5 }, tone: 'info' });
  });

  it('uses no name of the statistics in its params: the reader is a coach', () => {
    const names = new Set(CURRENT_MATCH_MESSAGE_KEYS.flatMap((key) => [...(currentMatchMessageParamNames(key) ?? [])]));
    for (const forbidden of ['k', 'm', 'n', 'cp', 'bp', 'shrinkage', 'baseline', 'pareto', 'sample']) expect(names.has(forbidden), forbidden).toBe(false);
  });
});

describe('every sentence the current-match files write is in the catalogue', () => {
  const project = loadProject(STUTTGART_FILE);
  const emitted: MatchupMessage[] = [];
  const collect = (value: unknown): void => { emitted.push(...messagesIn(value).filter((message) => isOurs(message.key))); };

  for (const completed of [0, 1, 2, 4, 5]) {
    for (const side of ['home', 'away'] as const) {
      const current = buildCurrentMatchDataset({ project: completed === 5 ? project : withCompletedSets(project, completed), side });
      const { dataset, history } = current;
      collect(current.messages);
      for (const firstServe of [undefined, 'A', 'B'] as const) {
        collect(nextSetPlan(history, { dataset, firstServe }));
        collect(nextSetPlan(history, { dataset, firstServe, minDeltaPoints: 0 }));
      }
      collect(nextSetPlan(history));
      for (const minDeltaPoints of [undefined, 0, 100]) {
        collect(referenceIncastro(history, dataset, { minDeltaPoints }).messages);
        collect(referenceIncastro(history, dataset, { minDeltaPoints }).variations.map((variation) => variation.message));
        collect(perSetRetrospective(history, dataset, { minDeltaPoints, minStreakLength: 3 }));
        collect(perSetRetrospective(history, dataset, { minDeltaPoints, minRallies: 0 }));
      }
      const streaks = servingStreaks(dataset.rallies.A, dataset.rallies.B, { minLength: 3 });
      collect(streaks.map((streak) => streakMessage(streak, dataset.players.B)));
      collect(proposeAvoidFromStreaks(streaks, { A: dataset.profiles.A, B: dataset.profiles.B, params: dataset.params, maxProposals: 9 }));
    }
  }
  // What the real match never shows: unknown starts, a score that is not recorded, a server with no name.
  const unknown = historyOf(setRecord(1, null, null, null), setRecord(2, 2, 0, null));
  const full = buildCurrentMatchDataset({ project, side: 'home' });
  collect(nextSetPlan(unknown, { dataset: full.dataset }));
  collect(nextSetPlan(historyOf(setRecord(1, 0, 3, 'A'), setRecord(2, 0, 3, 'B')), { dataset: full.dataset }));
  // A finished match whose last first serve is not known: the try-out asks who serves.
  collect(nextSetPlan(historyOf(setRecord(1, 0, 3, 'A'), setRecord(2, 0, 3, 'B'), setRecord(3, 0, 3, null)), { dataset: full.dataset }));
  collect(referenceIncastro(unknown, full.dataset));
  collect(perSetRetrospective(unknown, full.dataset));
  const hand = playSet('bbbbbaAAAAB');
  const [run] = servingStreaks(hand.A, hand.B);
  collect([streakMessage(run), streakMessage({ ...run, from: null }), streakMessage({ ...run, serverKey: null }), ownStreakMessage({ ...run, serverRotation: 2 })]);

  it('with exactly the params the catalogue lists, as text or finite numbers', () => {
    expect(emitted.length).toBeGreaterThan(200);
    for (const message of emitted) {
      const names = currentMatchMessageParamNames(message.key);
      expect(names, message.key).not.toBeNull();
      expect(Object.keys(message.params).sort(), message.key).toEqual([...(names ?? [])].sort());
      expect(['pro', 'con', 'info']).toContain(message.tone);
      for (const [name, value] of Object.entries(message.params)) {
        expect(['string', 'number'], `${message.key}.${name}`).toContain(typeof value);
        if (typeof value === 'number') {
          expect(Number.isFinite(value), `${message.key}.${name}`).toBe(true);
          expect(Object.is(value, -0), `${message.key}.${name}`).toBe(false);
        }
      }
    }
  });

  it('with positions 1..6, teams A or B, differences that are never negative and numbers with one decimal at most', () => {
    for (const message of emitted) {
      for (const [name, value] of Object.entries(message.params)) {
        const where = `${message.key}.${name}`;
        if (['start', 'otherStart', 'bestStart', 'setterPosition', 'bSetterPosition'].includes(name)) expect([1, 2, 3, 4, 5, 6], where).toContain(value);
        if (['team', 'firstServe', 'previousFirstServe'].includes(name)) expect(['A', 'B'], where).toContain(value);
        if (name === 'setterPositions') expect(String(value), where).toMatch(/^[1-6](,[1-6])*$/);
        if (name === 'deltaPoints') expect(value as number, where).toBeGreaterThanOrEqual(0);
        if (['winProbability', 'bestWinProbability', 'rate', 'teamRate'].includes(name)) {
          expect(value as number, where).toBeGreaterThanOrEqual(0);
          expect(value as number, where).toBeLessThanOrEqual(100);
        }
        if (typeof value === 'number') expect(Math.abs(value * 10 - Math.round(value * 10)), where).toBeLessThan(1e-6);
      }
    }
  });

  it('and every key of the catalogue is written by some case of this test', () => {
    const seen = new Set(emitted.map((message) => message.key));
    expect(CURRENT_MATCH_MESSAGE_KEYS.filter((key) => !seen.has(key))).toEqual([]);
  });
});
