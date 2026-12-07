// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useMemo, useRef, useState } from 'react';
import { evaluateStarts, normalizeRbDistribution } from '../model/constraints';
import type { Constraint, RbWeight, StartEvaluation } from '../model/constraints';
import { MIN_ATTACKS_FOR_DEFAULT } from '../model/player-stats';
import { defaultRequestFor } from '../model/criteria-requests';
import type { MatchupDataset } from '../model/dataset';
import {
  CRITERION_REQUEST_KIND, CRITERION_UNIT, EMPTY_CHOICE, START_CRITERIA, START_STRATEGIES, SUGGESTED_CHOICE,
  criteriaColumns, measureStartCriteria, parseStartCriteriaChoice, suggestFixedStart, suggestStart,
} from '../model/start-criteria';
import type { CriterionColumn, StartCriteriaChoice, StartCriteriaRow, StartCriterionId, StartStrategy, StartSuggestion } from '../model/start-criteria';
import type { RotationIndex, TeamId } from '../model/types';
import { MatchupMessageList } from './MatchupMessageList';
import { CriteriaRequestEditor } from './CriteriaRequestEditor';
import { describeConstraint, describeMeasure } from './constraint-text';
import type { MatchupText } from './matchup-text';

const NAME_KEYS = {
  server: 'matchupCriteriaName_server', receive: 'matchupCriteriaName_receive', attack: 'matchupCriteriaName_attack',
  pairings: 'matchupCriteriaName_pairings', weakRotation: 'matchupCriteriaName_weakRotation', opponent: 'matchupCriteriaName_opponent',
} as const;
const HELP_KEYS = {
  server: 'matchupCriteriaHelp_server', receive: 'matchupCriteriaHelp_receive', attack: 'matchupCriteriaHelp_attack',
  pairings: 'matchupCriteriaHelp_pairings', weakRotation: 'matchupCriteriaHelp_weakRotation', opponent: 'matchupCriteriaHelp_opponent',
} as const;
const STRATEGY_KEYS = {
  fixed: 'matchupCriteriaStrategy_fixed', serveDependent: 'matchupCriteriaStrategy_serveDependent',
  adaptive: 'matchupCriteriaStrategy_adaptive', statistical: 'matchupCriteriaStrategy_statistical',
} as const;
const STRATEGY_HELP_KEYS = {
  fixed: 'matchupCriteriaStrategyHelp_fixed', serveDependent: 'matchupCriteriaStrategyHelp_serveDependent',
  adaptive: 'matchupCriteriaStrategyHelp_adaptive', statistical: 'matchupCriteriaStrategyHelp_statistical',
} as const;

export const startCriteriaStorageKey = (screen: string): string => `openvolleyscout.matchup.criteria.${screen}`;

function readChoice(storageKey: string | undefined): StartCriteriaChoice {
  if (!storageKey) return EMPTY_CHOICE;
  try {
    return parseStartCriteriaChoice(JSON.parse(window.localStorage.getItem(storageKey) ?? 'null'));
  } catch {
    return EMPTY_CHOICE;
  }
}

interface StartCriteriaPanelProps {
  dataset: MatchupDataset;
  /** The six starts against the start of the other team shown now (evaluateStarts). */
  evaluations: readonly StartEvaluation[];
  aServesFirst: boolean;
  bStart: RotationIndex;
  target: number;
  opponentStartDistribution?: ReadonlyArray<RbWeight>;
  names: { A: string; B: string };
  selectedStart: RotationIndex;
  onSelectStart: (start: RotationIndex) => void;
  text: MatchupText;
  /** The requests of the coach (server, pairings, server to avoid): they are the parameters of the criteria. */
  constraints: readonly Constraint[];
  onConstraintsChange: (constraints: Constraint[]) => void;
  /** What the coach chose (useStartCriteriaChoice). */
  choice: StartCriteriaChoice;
  onChoiceChange: (choice: StartCriteriaChoice | ((current: StartCriteriaChoice) => StartCriteriaChoice)) => void;
}

/** The choice of the coach, remembered by screen in localStorage (nothing is remembered without a screen). */
export function useStartCriteriaChoice(screen: string | undefined): [StartCriteriaChoice, StartCriteriaPanelProps['onChoiceChange']] {
  const storageKey = screen ? startCriteriaStorageKey(screen) : undefined;
  const [choice, setChoice] = useState<StartCriteriaChoice>(() => readChoice(storageKey));
  useEffect(() => {
    if (!storageKey) return;
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(choice));
    } catch {
      // A full or blocked storage only means the choice is not remembered.
    }
  }, [storageKey, choice]);
  return [choice, setChoice];
}

/**
 * "How to choose the starting lineup": the coach ticks the criteria that matter and picks a
 * strategy; each of the six starts is shown on every ticked criterion, kept separate, and the
 * suggested start comes with one sentence of reason and its compromises.
 */
export function StartCriteriaPanel({
  dataset, evaluations, aServesFirst, bStart, target, opponentStartDistribution, names, selectedStart, onSelectStart, text, choice, onChoiceChange: setChoice,
  constraints, onConstraintsChange,
}: StartCriteriaPanelProps) {
  const { t } = text;
  const { profiles, params } = dataset;
  const { criteria, strategy } = choice;
  const schemes = useMemo(() => ({ ...(dataset.schemes.A ? { A: dataset.schemes.A } : {}), ...(dataset.schemes.B ? { B: dataset.schemes.B } : {}) }), [dataset.schemes]);

  const columns = useMemo(() => criteriaColumns(criteria, constraints), [criteria, constraints]);
  const rowsFor = (list: readonly StartEvaluation[], servesFirst: boolean): StartCriteriaRow[] => measureStartCriteria({
    evaluations: list, A: profiles.A, B: profiles.B, params, aServesFirst: servesFirst, criteria, constraints,
  });
  const rows = useMemo(() => rowsFor(evaluations, aServesFirst), [evaluations, aServesFirst, criteria, constraints, profiles, params]); // eslint-disable-line react-hooks/exhaustive-deps
  const evaluationsAt = (rb0: RotationIndex, servesFirst: boolean): StartEvaluation[] => evaluateStarts({
    A: profiles.A, B: profiles.B, rb0, aServesFirst: servesFirst, constraints, params, schemes, target, names,
  });

  // The other first serve, for the strategies that look at both.
  const otherRows = useMemo(
    () => (criteria.length > 0 && (strategy === 'fixed' || strategy === 'serveDependent') ? rowsFor(evaluationsAt(bStart, !aServesFirst), !aServesFirst) : []),
    [criteria, constraints, strategy, bStart, aServesFirst, profiles, params, schemes, target], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const adaptive = useMemo(() => {
    if (criteria.length === 0 || strategy !== 'adaptive') return [];
    return normalizeRbDistribution(opponentStartDistribution ?? [])
      .sort((a, b) => b.probability - a.probability).slice(0, 3)
      .map((entry) => ({ rb0: entry.rb0, suggestion: suggestStart(rowsFor(evaluationsAt(entry.rb0, aServesFirst), aServesFirst), strategy) }));
  }, [criteria, constraints, strategy, opponentStartDistribution, aServesFirst, profiles, params, schemes, target]); // eslint-disable-line react-hooks/exhaustive-deps

  const suggestion: StartSuggestion | null = useMemo(() => {
    if (criteria.length === 0) return null;
    if (strategy === 'fixed' && otherRows.length > 0) return suggestFixedStart(rows, otherRows);
    return suggestStart(rows, strategy);
  }, [criteria, strategy, rows, otherRows]);

  // The start of the wheel follows the suggestion whenever the choices of the coach change it, and only then:
  // a start picked afterwards on the wheel or in the table stays until the coach changes the choices again.
  const signature = JSON.stringify([criteria, strategy, constraints]);
  const appliedSignature = useRef(signature);
  useEffect(() => {
    if (appliedSignature.current === signature) return;
    appliedSignature.current = signature;
    if (suggestion && suggestion.ra0 !== selectedStart) onSelectStart(suggestion.ra0);
  }, [signature, suggestion, selectedStart, onSelectStart]);

  // The criteria and their requests agree: a request that is there (read from a saved report, or accepted from the
  // suggestions) ticks its criterion, and a ticked criterion with no request starts one with the best athlete picked.
  // This is not a choice of the coach: the wheel is not moved for it.
  useEffect(() => {
    let nextCriteria = criteria;
    let nextConstraints: Constraint[] = [...constraints];
    for (const id of START_CRITERIA) {
      const kind = (CRITERION_REQUEST_KIND as Partial<Record<StartCriterionId, Constraint['kind']>>)[id];
      if (kind === undefined) continue;
      const has = nextConstraints.some((constraint) => constraint.kind === kind);
      if (has && !nextCriteria.includes(id)) nextCriteria = START_CRITERIA.filter((entry) => entry === id || nextCriteria.includes(entry));
      if (!has && nextCriteria.includes(id)) {
        const first = defaultRequestFor(id, profiles, nextConstraints, choice.minAttacks);
        if (first) nextConstraints = [...nextConstraints, first];
      }
    }
    if (nextCriteria === criteria && nextConstraints.length === constraints.length) return;
    if (appliedSignature.current === signature) appliedSignature.current = JSON.stringify([nextCriteria, strategy, nextConstraints]);
    if (nextCriteria !== criteria) setChoice((current) => ({ ...current, criteria: nextCriteria }));
    if (nextConstraints.length !== constraints.length) onConstraintsChange(nextConstraints);
  }, [constraints, criteria, strategy, signature, profiles, setChoice, onConstraintsChange]);

  const toggle = (id: StartCriterionId) => {
    const on = !criteria.includes(id);
    const kind = (CRITERION_REQUEST_KIND as Partial<Record<StartCriterionId, Constraint['kind']>>)[id];
    if (kind !== undefined) {
      if (on && !constraints.some((constraint) => constraint.kind === kind)) {
        const first = defaultRequestFor(id, profiles, constraints, choice.minAttacks);
        if (first) onConstraintsChange([...constraints, first]);
      }
      if (!on) onConstraintsChange(constraints.filter((constraint) => constraint.kind !== kind));
    }
    setChoice((current) => ({
      ...current,
      criteria: START_CRITERIA.filter((entry) => (entry === id ? on : current.criteria.includes(entry))),
    }));
  };
  const setStrategy = (next: StartStrategy) => setChoice((current) => ({ ...current, strategy: next }));
  const addRequest = (id: StartCriterionId) => {
    const next = defaultRequestFor(id, profiles, constraints, choice.minAttacks);
    if (next) onConstraintsChange([...constraints, next]);
  };
  const changeRequest = (next: Constraint) => onConstraintsChange(constraints.map((constraint) => (constraint.id === next.id ? next : constraint)));
  const removeRequest = (id: string) => {
    const removed = constraints.find((constraint) => constraint.id === id);
    const rest = constraints.filter((constraint) => constraint.id !== id);
    onConstraintsChange(rest);
    // The last request of a criterion goes with its tick: the criterion would have nothing to measure.
    const criterion = START_CRITERIA.find((entry) => (CRITERION_REQUEST_KIND as Partial<Record<StartCriterionId, string>>)[entry] === removed?.kind);
    if (criterion && !rest.some((constraint) => constraint.kind === removed?.kind)) {
      setChoice((current) => ({ ...current, criteria: current.criteria.filter((entry) => entry !== criterion) }));
    }
  };

  const columnName = (column: CriterionColumn): string => (column.constraint ? describeConstraint(column.constraint, text) : t(NAME_KEYS[column.criterion]));
  const columnById = (id: string): CriterionColumn | undefined => columns.find((column) => column.id === id);
  const namesOf = (ids: readonly string[]): string => ids.map((id) => { const column = columnById(id); return column ? columnName(column) : id; }).join('; ');
  const start = (ra0: RotationIndex): string => text.rotationOf(ra0);
  const cellText = (column: CriterionColumn, value: number): string => {
    const unit = CRITERION_UNIT[column.criterion];
    return unit === 'rallies' ? t('matchupCriteriaCellRallies', { value }) : unit === 'percent' ? t('matchupCriteriaCellPercent', { value }) : t('matchupCriteriaCellCount', { value });
  };
  const whole = (probability: number): string => text.formatNumber(probability * 100, 0);
  const notCompared = columns.filter((column) => rows.some((row) => !row.cells[column.id]?.compared));
  const team = (id: TeamId): string => text.teamName(id);
  const current = evaluations.find((evaluation) => evaluation.ra0 === selectedStart) ?? null;
  const tradeoffs = evaluations.flatMap((evaluation) => evaluation.tradeoffs);
  const lossOf = (evaluation: StartEvaluation): string => {
    if (evaluation.bestForWinProb) return t('matchupStartsBest');
    const size = Math.abs(evaluation.deltaVsBest);
    return t('matchupStartsFewer', { sets: size < 1 ? t('matchupTextLessThanOne') : text.formatNumber(size, 0) });
  };

  const winFirst = strategy === 'statistical' && rows.some((row) => row.bestFor.length > 0);
  const reason = suggestion && (suggestion.bestFor.length > 0
    ? t('matchupCriteriaSuggested', { start: start(suggestion.ra0), criteria: namesOf(suggestion.bestFor) })
    : t(winFirst ? 'matchupCriteriaSuggestedWinFirst' : 'matchupCriteriaSuggestedNoDecider', { start: start(suggestion.ra0) }));
  const compromise = suggestion && suggestion.bestFor.length > 0 && suggestion.compromises.length > 0
    ? t('matchupCriteriaCompromise', { criteria: namesOf(suggestion.compromises.map((entry) => entry.id)) })
    : null;
  const other = suggestStart(otherRows, strategy);

  const requestsOf = (id: StartCriterionId): Constraint[] => {
    const kind = (CRITERION_REQUEST_KIND as Partial<Record<StartCriterionId, Constraint['kind']>>)[id];
    return constraints.filter((constraint) => constraint.kind === kind);
  };
  const ADD_KEYS = { server: 'matchupCriteriaAddServer', opponent: 'matchupCriteriaAddAvoid', pairings: 'matchupCriteriaAddPairing' } as const;

  return (
    <div className="matchup-criteria" data-start-criteria="true">
      <p className="matchup-muted">{t('matchupCriteriaHelp')}</p>
      <fieldset className="matchup-criteria__group">
        <legend>{t('matchupCriteriaPickLegend')}</legend>
        {START_CRITERIA.map((id) => {
          const ticked = criteria.includes(id);
          const asked = requestsOf(id);
          const addKey = (ADD_KEYS as Partial<Record<StartCriterionId, 'matchupCriteriaAddServer' | 'matchupCriteriaAddAvoid' | 'matchupCriteriaAddPairing'>>)[id];
          return (
            <div key={id} className="matchup-criteria__item" data-criterion-item={id}>
              <label className="matchup-criteria__option" title={t(HELP_KEYS[id])}>
                <input type="checkbox" checked={ticked} onChange={() => toggle(id)} data-criterion={id} />
                <span>{t(NAME_KEYS[id])}</span>
              </label>
              {ticked && addKey && (
                <div className="matchup-criteria__params" data-criterion-params={id}>
                  <p className="matchup-muted">{t(HELP_KEYS[id])}</p>
                  {id !== 'opponent' && <p className="matchup-muted">{t('matchupCriteriaPickHint')}</p>}
                  {id === 'pairings' && (
                    <label className="matchup-field">
                      <span>{t('matchupCriteriaMinAttacks')}</span>
                      <input
                        type="number"
                        min={1}
                        max={100}
                        value={choice.minAttacks ?? MIN_ATTACKS_FOR_DEFAULT}
                        onChange={(event) => {
                          const value = Math.round(Number(event.target.value));
                          if (Number.isFinite(value) && value >= 1 && value <= 100) setChoice((current) => ({ ...current, minAttacks: value }));
                        }}
                        data-criteria-field="min-attacks"
                      />
                    </label>
                  )}
                  {asked.map((constraint, index) => {
                    const result = current?.constraints.find((entry) => entry.constraint.id === constraint.id);
                    return (
                      <CriteriaRequestEditor
                        key={constraint.id}
                        constraint={constraint}
                        onChange={changeRequest}
                        onRemove={() => removeRequest(constraint.id)}
                        number={index + 1}
                        profiles={profiles}
                        text={text}
                        measure={result ? { text: describeMeasure(result.measure, start(selectedStart), text), resolved: result.measure.resolved } : null}
                      />
                    );
                  })}
                  <button type="button" className="btn-secondary btn-small" onClick={() => addRequest(id)} data-request-add={id}>{t(addKey)}</button>
                </div>
              )}
            </div>
          );
        })}
      </fieldset>
      <fieldset className="matchup-criteria__group">
        <legend>{t('matchupCriteriaStrategyLegend')}</legend>
        {START_STRATEGIES.map((id) => (
          <label key={id} className="matchup-criteria__option" title={t(STRATEGY_HELP_KEYS[id])}>
            <input type="radio" name="matchup-criteria-strategy" checked={strategy === id} onChange={() => setStrategy(id)} data-strategy={id} />
            <span><strong>{t(STRATEGY_KEYS[id])}</strong>{' - '}{t(STRATEGY_HELP_KEYS[id])}</span>
          </label>
        ))}
      </fieldset>
      <div className="matchup-criteria__actions">
        <button
          type="button"
          className="btn-secondary btn-small"
          onClick={() => {
            // The suggested choice ticks the server: it starts with its best server picked. Requests of the other criteria go.
            const kept = constraints.filter((constraint) => SUGGESTED_CHOICE.criteria.some((id) => (CRITERION_REQUEST_KIND as Partial<Record<StartCriterionId, string>>)[id] === constraint.kind));
            const added: Constraint[] = [];
            for (const id of SUGGESTED_CHOICE.criteria) {
              if ((CRITERION_REQUEST_KIND as Partial<Record<StartCriterionId, string>>)[id] === undefined || requestsOf(id).length > 0) continue;
              const first = defaultRequestFor(id, profiles, [...kept, ...added], choice.minAttacks);
              if (first) added.push(first);
            }
            onConstraintsChange([...kept, ...added]);
            setChoice(SUGGESTED_CHOICE);
          }}
          data-criteria-suggest="true"
        >{t('matchupCriteriaSuggestForMe')}</button>
        {criteria.length > 0 && <button type="button" className="btn-secondary btn-small" onClick={() => setChoice(EMPTY_CHOICE)}>{t('matchupCriteriaClear')}</button>}
      </div>

      {criteria.length === 0 ? <p className="matchup-notice">{t('matchupCriteriaNoneTicked')}</p> : (
        <>
          {suggestion && (
            <div className="matchup-criteria__suggestion" data-criteria-suggestion={suggestion.ra0}>
              <p className="matchup-ranking__note">{reason}</p>
              {compromise && <p className="matchup-muted">{compromise}</p>}
              {strategy === 'fixed' && <p className="matchup-ranking__note">{t('matchupCriteriaFixed', { start: start(suggestion.ra0) })}</p>}
              {strategy === 'serveDependent' && other && (
                <p className="matchup-ranking__note">
                  {t('matchupCriteriaServeDependent', {
                    team: team(aServesFirst ? 'A' : 'B'), other: team(aServesFirst ? 'B' : 'A'),
                    start: start(suggestion.ra0), otherStart: start(other.ra0),
                  })}
                </p>
              )}
              {strategy === 'adaptive' && (adaptive.length === 0
                ? <p className="matchup-notice">{t('matchupCriteriaAdaptiveNone')}</p>
                : (
                  <ul className="matchup-criteria__adaptive">
                    {adaptive.map((entry) => entry.suggestion && (
                      <li key={entry.rb0}>{t('matchupCriteriaAdaptiveLine', { team: team('A'), bStart: start(entry.rb0), start: start(entry.suggestion.ra0) })}</li>
                    ))}
                  </ul>
                ))}
            </div>
          )}
          <div className="matchup-table-scroll">
            <table className="matchup-table matchup-criteria__table">
              <caption>{t('matchupCriteriaCaption')}</caption>
              <thead>
                <tr>
                  <th scope="col">{t('matchupCriteriaColStart')}</th>
                  <th scope="col">{t('matchupCriteriaColWin')}</th>
                  <th scope="col" title={t('matchupStartsColLossHelp')}>{t('matchupStartsColLoss')}</th>
                  {strategy === 'statistical' && <th scope="col">{t('matchupCriteriaColSideOut')}</th>}
                  {strategy === 'statistical' && <th scope="col">{t('matchupCriteriaColBreak')}</th>}
                  {columns.map((column) => <th key={column.id} scope="col" title={column.constraint ? undefined : t(HELP_KEYS[column.criterion])}>{columnName(column)}</th>)}
                  <th scope="col" title={t('matchupStartsColVerdictHelp')}>{t('matchupStartsColVerdict')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const selected = selectedStart === row.ra0;
                  const rotation = profiles.A.rot[row.ra0];
                  const evaluation = evaluations.find((entry) => entry.ra0 === row.ra0);
                  return (
                    <tr
                      key={row.ra0}
                      data-start={row.ra0}
                      data-suggested={suggestion?.ra0 === row.ra0 ? 'true' : undefined}
                      className={['matchup-table__row--tap', selected ? 'is-selected' : ''].filter(Boolean).join(' ')}
                      aria-current={selected ? 'true' : undefined}
                      onClick={() => onSelectStart(row.ra0)}
                    >
                      <th scope="row">
                        <button type="button" className="matchup-link-button" aria-pressed={selected} title={t('matchupShowStart', { start: start(row.ra0) })}>{start(row.ra0)}</button>
                        {suggestion?.ra0 === row.ra0 && <span className="matchup-badge matchup-badge--good">{t('matchupCriteriaBest')}</span>}
                      </th>
                      <td data-label={t('matchupCriteriaColWin')}>{whole(row.winProbA)}</td>
                      <td data-label={t('matchupStartsColLoss')}>{evaluation ? lossOf(evaluation) : '-'}</td>
                      {strategy === 'statistical' && <td data-label={t('matchupCriteriaColSideOut')}>{whole(rotation.cp)}</td>}
                      {strategy === 'statistical' && <td data-label={t('matchupCriteriaColBreak')}>{whole(rotation.bp)}</td>}
                      {columns.map((column) => {
                        const cell = row.cells[column.id];
                        const best = cell?.compared && cell.isBest && row.bestFor.includes(column.id);
                        return (
                          <td key={column.id} data-label={columnName(column)} data-best={best ? 'true' : undefined}>
                            {cell?.resolved ? (best ? <strong>{cellText(column, cell.value)}</strong> : cellText(column, cell.value)) : '-'}
                          </td>
                        );
                      })}
                      <td data-label={t('matchupStartsColVerdict')}>
                        {evaluation && (
                          <span className={`matchup-badge ${evaluation.paretoOptimal ? 'matchup-badge--good' : 'matchup-badge--muted'}`} title={t(evaluation.paretoOptimal ? 'matchupStartsVerdictKeepHelp' : 'matchupStartsVerdictDropHelp')}>
                            {t(evaluation.paretoOptimal ? 'matchupStartsVerdictKeep' : 'matchupStartsVerdictDrop')}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="matchup-muted">{t('matchupCriteriaLegend')}</p>
          {notCompared.length > 0 && <p className="matchup-notice">{t('matchupCriteriaNotCompared', { criteria: namesOf(notCompared.map((column) => column.id)) })}</p>}
          {tradeoffs.length > 0 && (
            <>
              <h4 className="matchup-card__subtitle">{t('matchupTradeoffsTitle')}</h4>
              <MatchupMessageList messages={tradeoffs} text={text} />
            </>
          )}
        </>
      )}
    </div>
  );
}
