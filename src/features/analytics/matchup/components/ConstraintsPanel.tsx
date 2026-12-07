// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Constraint, ConstraintPriority, StartEvaluation } from '../model/constraints';
import type { TeamProfile } from '../model/profile';
import { ROTATION_INDEXES, type MatchupPlayer, type RotationIndex } from '../model/types';
import { MatchupMessageList } from './MatchupMessageList';
import { PRIORITY_KEYS, describeConstraint, describeMeasure } from './constraint-text';
import type { MatchupText } from './matchup-text';

type RequestKind = 'attacker' | 'blocker' | 'avoidServer' | 'seekServer';

interface RequestDraft {
  id: string | null;
  kind: RequestKind;
  myPlayerKey: string;
  theirPlayerKey: string;
  theirServerKey: string;
  /** True: the weakest reception rotations, as many as `weakestN`; false: the rotations ticked. */
  useWeakest: boolean;
  rotations: RotationIndex[];
  weakestN: number;
  priority: ConstraintPriority;
}

export interface ConstraintEditRequest {
  /** The request to open in the form. Its id is kept when it is saved. */
  constraint: Constraint;
  /** Changes at every new request to edit, also for the same constraint. */
  token: number;
}

interface ConstraintsPanelProps {
  constraints: readonly Constraint[];
  onChange: (constraints: Constraint[]) => void;
  /** The six starts of the team (evaluateStarts) against the current start of the other team. */
  evaluations: readonly StartEvaluation[];
  profiles: { A: TeamProfile; B: TeamProfile };
  selectedStart: RotationIndex;
  onSelectStart: (start: RotationIndex) => void;
  text: MatchupText;
  /** Opens the form on this request (a proposal of the diagnosis the coach wants to change). */
  editRequest?: ConstraintEditRequest | null;
}

const KIND_KEYS = {
  attacker: 'matchupRequestKindAttacker',
  blocker: 'matchupRequestKindBlocker',
  avoidServer: 'matchupRequestKindAvoidServer',
  seekServer: 'matchupRequestKindSeekServer',
} as const;

const KINDS: readonly RequestKind[] = ['avoidServer', 'seekServer', 'attacker', 'blocker'];
const PRIORITIES: readonly ConstraintPriority[] = [1, 2, 3];

const byJersey = (a: MatchupPlayer, b: MatchupPlayer): number =>
  (Number(a.jersey) || 0) - (Number(b.jersey) || 0) || a.jersey.localeCompare(b.jersey) || a.key.localeCompare(b.key);

const courtPlayers = (profile: TeamProfile): MatchupPlayer[] =>
  Object.values(profile.players).filter((player) => player.role !== 'libero').sort(byJersey);

const serversOf = (profile: TeamProfile): MatchupPlayer[] => {
  const keys = new Set(profile.rotations.map((rotation) => rotation.server?.playerKey).filter((key): key is string => Boolean(key)));
  return [...keys].map((key) => profile.players[key] ?? { key, jersey: key, role: null }).sort(byJersey);
};

function draftOf(constraint: Constraint): RequestDraft {
  const base: RequestDraft = {
    id: constraint.id, kind: 'avoidServer', myPlayerKey: '', theirPlayerKey: '', theirServerKey: '',
    useWeakest: true, rotations: [], weakestN: 2, priority: constraint.priority,
  };
  if (constraint.kind === 'attack') {
    return { ...base, kind: constraint.role, myPlayerKey: constraint.myPlayerKey, theirPlayerKey: constraint.theirPlayerKey };
  }
  if (constraint.kind === 'seekServer') return { ...base, kind: 'seekServer', weakestN: constraint.against.weakestN };
  return 'rotations' in constraint.against
    ? { ...base, theirServerKey: constraint.theirServerKey, useWeakest: false, rotations: [...constraint.against.rotations] }
    : { ...base, theirServerKey: constraint.theirServerKey, weakestN: constraint.against.weakestN };
}

function constraintOf(draft: RequestDraft, id: string): Constraint | null {
  const base = { id, priority: draft.priority };
  if (draft.kind === 'attacker' || draft.kind === 'blocker') {
    if (!draft.myPlayerKey || !draft.theirPlayerKey) return null;
    return { ...base, kind: 'attack', role: draft.kind, myPlayerKey: draft.myPlayerKey, theirPlayerKey: draft.theirPlayerKey };
  }
  if (draft.kind === 'seekServer') return { ...base, kind: 'seekServer', against: { weakestN: draft.weakestN } };
  if (!draft.theirServerKey) return null;
  if (draft.useWeakest) return { ...base, kind: 'avoidServer', theirServerKey: draft.theirServerKey, against: { weakestN: draft.weakestN } };
  if (draft.rotations.length === 0) return null;
  return { ...base, kind: 'avoidServer', theirServerKey: draft.theirServerKey, against: { rotations: ROTATION_INDEXES.filter((rotation) => draft.rotations.includes(rotation)) } };
}

function nextId(constraints: readonly Constraint[]): string {
  let index = constraints.length + 1;
  while (constraints.some((constraint) => constraint.id === `request-${index}`)) index += 1;
  return `request-${index}`;
}

/**
 * The requests of the coach and what each start gives for them. A request is something to get or
 * to avoid with the start; every request is counted on its own, in rallies of the set, and is
 * never mixed with the chance of winning the set: the table shows them side by side.
 */
export function ConstraintsPanel({ constraints, onChange, evaluations, profiles, selectedStart, onSelectStart, text, editRequest }: ConstraintsPanelProps) {
  const { t } = text;
  const [openDraft, setDraft] = useState<RequestDraft | null>(null);
  const myPlayers = useMemo(() => courtPlayers(profiles.A), [profiles.A]);
  const theirPlayers = useMemo(() => courtPlayers(profiles.B), [profiles.B]);
  const theirServers = useMemo(() => serversOf(profiles.B), [profiles.B]);
  // A select shows its first option when the draft holds no value for it: the draft takes that
  // option, so that what the form shows is what is saved. A request opened to change its kind has
  // no athlete or server of the other kinds yet.
  const draft = useMemo<RequestDraft | null>(() => (openDraft ? {
    ...openDraft,
    myPlayerKey: openDraft.myPlayerKey || myPlayers[0]?.key || '',
    theirPlayerKey: openDraft.theirPlayerKey || theirPlayers[0]?.key || '',
    theirServerKey: openDraft.theirServerKey || theirServers[0]?.key || '',
  } : null), [openDraft, myPlayers, theirPlayers, theirServers]);
  const playerOption = (team: 'A' | 'B', player: MatchupPlayer) => (
    <option key={player.key} value={player.key}>{text.playerLabel(team, player.key)}{player.role ? ` (${text.roleLabel(player.role)})` : ''}</option>
  );

  const formRef = useRef<HTMLFormElement>(null);
  const editToken = editRequest?.token;
  const editRequestRef = useRef(editRequest);
  editRequestRef.current = editRequest;
  // Only a new request to edit opens the form, not a new render with the same one.
  useEffect(() => {
    const request = editRequestRef.current;
    if (!request) return;
    setDraft(draftOf(request.constraint));
    // The form is far below the diagnosis: bring it into view (after it is drawn).
    const timer = window.setTimeout(() => formRef.current?.scrollIntoView?.({ block: 'center', behavior: 'smooth' }), 0);
    return () => window.clearTimeout(timer);
  }, [editToken]);

  const newDraft = (): RequestDraft => ({
    id: null,
    kind: theirServers.length > 0 ? 'avoidServer' : 'seekServer',
    myPlayerKey: myPlayers[0]?.key ?? '',
    theirPlayerKey: theirPlayers[0]?.key ?? '',
    theirServerKey: theirServers[0]?.key ?? '',
    useWeakest: true,
    rotations: [],
    weakestN: 2,
    priority: 2,
  });

  const kindAvailable = (kind: RequestKind): boolean => {
    if (kind === 'avoidServer') return theirServers.length > 0;
    if (kind === 'seekServer') return true;
    return myPlayers.length > 0 && theirPlayers.length > 0;
  };

  const built = draft ? constraintOf(draft, draft.id ?? nextId(constraints)) : null;

  const save = () => {
    if (!draft || !built) return;
    const exists = constraints.some((constraint) => constraint.id === built.id);
    onChange(exists ? constraints.map((constraint) => (constraint.id === built.id ? built : constraint)) : [...constraints, built]);
    setDraft(null);
  };

  const remove = (id: string) => {
    onChange(constraints.filter((constraint) => constraint.id !== id));
    if (draft?.id === id) setDraft(null);
  };

  const current = evaluations.find((evaluation) => evaluation.ra0 === selectedStart) ?? null;
  const startLabel = text.rotationOf(selectedStart);
  const tradeoffs = evaluations.flatMap((evaluation) => evaluation.tradeoffs);
  const setsOf = (evaluation: StartEvaluation): string => text.formatNumber(evaluation.winProbA * 100, 0);
  const lossOf = (evaluation: StartEvaluation): string => {
    if (evaluation.bestForWinProb) return t('matchupStartsBest');
    const size = Math.abs(evaluation.deltaVsBest);
    return t('matchupStartsFewer', { sets: size < 1 ? t('matchupTextLessThanOne') : text.formatNumber(size, 0) });
  };

  const form = draft && (
    <form
      ref={formRef}
      className="matchup-request-form"
      aria-label={draft.id ? t('matchupRequestEditTitle') : t('matchupRequestAddTitle')}
      onSubmit={(event) => { event.preventDefault(); save(); }}
    >
      <h4 className="matchup-card__subtitle">{draft.id ? t('matchupRequestEditTitle') : t('matchupRequestAddTitle')}</h4>
      <label className="matchup-field">
        <span>{t('matchupRequestKindLabel')}</span>
        <select value={draft.kind} onChange={(event) => setDraft({ ...draft, kind: event.target.value as RequestKind })} data-request-field="kind">
          {KINDS.map((kind) => <option key={kind} value={kind} disabled={!kindAvailable(kind)}>{t(KIND_KEYS[kind])}</option>)}
        </select>
      </label>
      {(draft.kind === 'attacker' || draft.kind === 'blocker') && (
        <>
          <label className="matchup-field">
            <span>{t(draft.kind === 'attacker' ? 'matchupRequestMyAttacker' : 'matchupRequestMyBlocker', { team: text.teamName('A') })}</span>
            <select value={draft.myPlayerKey} onChange={(event) => setDraft({ ...draft, myPlayerKey: event.target.value })} data-request-field="mine">
              {myPlayers.map((player) => playerOption('A', player))}
            </select>
          </label>
          <label className="matchup-field">
            <span>{t(draft.kind === 'attacker' ? 'matchupRequestTheirBlocker' : 'matchupRequestTheirAttacker', { team: text.teamName('B') })}</span>
            <select value={draft.theirPlayerKey} onChange={(event) => setDraft({ ...draft, theirPlayerKey: event.target.value })} data-request-field="theirs">
              {theirPlayers.map((player) => playerOption('B', player))}
            </select>
          </label>
        </>
      )}
      {draft.kind === 'avoidServer' && (
        <>
          <label className="matchup-field">
            <span>{t('matchupRequestTheirServer', { team: text.teamName('B') })}</span>
            <select value={draft.theirServerKey} onChange={(event) => setDraft({ ...draft, theirServerKey: event.target.value })} data-request-field="server">
              {theirServers.map((player) => playerOption('B', player))}
            </select>
          </label>
          <fieldset className="matchup-fieldset">
            <legend>{t('matchupRequestAgainstLabel', { team: text.teamName('A') })}</legend>
            <label className="matchup-check">
              <input type="radio" name="matchup-request-against" checked={draft.useWeakest} onChange={() => setDraft({ ...draft, useWeakest: true })} />
              <span>{t('matchupRequestAgainstWeakest')}</span>
            </label>
            <label className="matchup-check">
              <input type="radio" name="matchup-request-against" checked={!draft.useWeakest} onChange={() => setDraft({ ...draft, useWeakest: false })} />
              <span>{t('matchupRequestAgainstChosen')}</span>
            </label>
            {!draft.useWeakest && (
              <div className="matchup-request-form__rotations" role="group" aria-label={t('matchupRequestAgainstChosen')}>
                {ROTATION_INDEXES.map((rotation) => (
                  <label key={rotation} className="matchup-check">
                    <input
                      type="checkbox"
                      checked={draft.rotations.includes(rotation)}
                      onChange={(event) => setDraft({
                        ...draft,
                        rotations: event.target.checked ? [...draft.rotations, rotation] : draft.rotations.filter((entry) => entry !== rotation),
                      })}
                    />
                    <span>{text.rotationOf(rotation)}</span>
                  </label>
                ))}
              </div>
            )}
          </fieldset>
        </>
      )}
      {(draft.kind === 'seekServer' || (draft.kind === 'avoidServer' && draft.useWeakest)) && (
        <label className="matchup-field">
          <span>{t(draft.kind === 'seekServer' ? 'matchupRequestWeakestCountTheirs' : 'matchupRequestWeakestCountMine')}</span>
          <select value={draft.weakestN} onChange={(event) => setDraft({ ...draft, weakestN: Number(event.target.value) })} data-request-field="weakest">
            {[1, 2, 3].map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
        </label>
      )}
      <label className="matchup-field">
        <span>{t('matchupPriorityLabel')}</span>
        <select value={draft.priority} onChange={(event) => setDraft({ ...draft, priority: Number(event.target.value) as ConstraintPriority })} data-request-field="priority">
          {PRIORITIES.map((priority) => <option key={priority} value={priority}>{t(PRIORITY_KEYS[priority])}</option>)}
        </select>
      </label>
      {!built && <p className="matchup-notice">{t('matchupRequestIncomplete')}</p>}
      <div className="matchup-actions">
        <button type="submit" className="btn-primary btn-small" disabled={!built}>{t('matchupRequestSave')}</button>
        <button type="button" className="btn-secondary btn-small" onClick={() => setDraft(null)}>{t('cancel')}</button>
      </div>
    </form>
  );

  return (
    <section className="matchup-card matchup-requests" aria-label={t('matchupRequestsTitle')}>
      <h3 className="matchup-card__title">{t('matchupRequestsTitle')}</h3>
      <p className="matchup-card__help">{t('matchupRequestsHelp')}</p>

      {constraints.length === 0 ? (
        <p className="matchup-muted">{t('matchupRequestsEmpty')}</p>
      ) : (
        <ol className="matchup-requests__list">
          {constraints.map((constraint, index) => {
            const result = current?.constraints.find((entry) => entry.constraint.id === constraint.id);
            return (
              <li key={constraint.id} className="matchup-requests__item" data-request-id={constraint.id}>
                <div className="matchup-requests__text">
                  <p className="matchup-requests__what">
                    <span className="matchup-requests__number">{index + 1}.</span> {describeConstraint(constraint, text)}
                    <span className={`matchup-badge matchup-badge--priority-${constraint.priority}`}>{t(PRIORITY_KEYS[constraint.priority])}</span>
                  </p>
                  {result && (
                    <p className={result.measure.resolved ? 'matchup-requests__measure' : 'matchup-notice'} data-request-measure={result.measure.resolved ? result.measure.n : 'unresolved'}>
                      {describeMeasure(result.measure, startLabel, text)}
                    </p>
                  )}
                </div>
                <div className="matchup-actions">
                  <button type="button" className="btn-secondary btn-small" onClick={() => setDraft(draftOf(constraint))} aria-label={t('matchupRequestEditAria', { number: index + 1 })}>{t('edit')}</button>
                  <button type="button" className="btn-secondary btn-small" onClick={() => remove(constraint.id)} aria-label={t('matchupRequestRemoveAria', { number: index + 1 })}>{t('matchupRequestRemove')}</button>
                </div>
              </li>
            );
          })}
        </ol>
      )}

      {form ?? (
        <button type="button" className="btn-secondary btn-small" onClick={() => setDraft(newDraft())} data-request-add="true">
          {t('matchupRequestAdd')}
        </button>
      )}

      <h4 className="matchup-card__subtitle">{t('matchupStartsTitle')}</h4>
      <p className="matchup-card__help">{t('matchupStartsHelp', { bStart: evaluations[0] ? text.rotationOf(evaluations[0].analysis.rb0) : '', bName: text.teamName('B') })}</p>
      <div className="matchup-table-scroll">
        <table className="matchup-table matchup-starts" data-starts-table="true">
          <thead>
            <tr>
              <th scope="col">{t('matchupColStart')}</th>
              <th scope="col" title={t('matchupStartsColSetsHelp', { team: text.teamName('A') })}>{t('matchupStartsColSets')}</th>
              <th scope="col" title={t('matchupStartsColLossHelp')}>{t('matchupStartsColLoss')}</th>
              {constraints.map((constraint, index) => (
                <th key={constraint.id} scope="col" title={`${describeConstraint(constraint, text)} - ${t('matchupStartsColRequestHelp')}`}>
                  {t('matchupStartsColRequest', { number: index + 1 })}
                </th>
              ))}
              <th scope="col" title={t('matchupStartsColVerdictHelp')}>{t('matchupStartsColVerdict')}</th>
            </tr>
          </thead>
          <tbody>
            {evaluations.map((evaluation) => {
              const label = text.rotationOf(evaluation.ra0);
              const selected = evaluation.ra0 === selectedStart;
              return (
                <tr
                  key={evaluation.ra0}
                  data-start={evaluation.ra0}
                  className={`matchup-starts__row${selected ? ' is-selected' : ''}`}
                  aria-current={selected ? 'true' : undefined}
                  onClick={() => onSelectStart(evaluation.ra0)}
                >
                  <th scope="row">
                    <button type="button" className="matchup-link-button" aria-pressed={selected} title={t('matchupShowStart', { start: label })}>{label}</button>
                  </th>
                  <td>{setsOf(evaluation)}</td>
                  <td>{lossOf(evaluation)}</td>
                  {constraints.map((constraint) => {
                    const result = evaluation.constraints.find((entry) => entry.constraint.id === constraint.id);
                    if (!result || !result.measure.resolved) return <td key={constraint.id} title={result ? describeMeasure(result.measure, label, text) : undefined}>-</td>;
                    const best = result.isBest && result.differs;
                    return (
                      <td key={constraint.id} className={best ? 'matchup-starts__best' : undefined} title={describeMeasure(result.measure, label, text)}>
                        {text.formatNumber(result.measure.n, 0)}
                        {best && <><span aria-hidden="true"> {'★'}</span><span className="visually-hidden"> {t('matchupStartsBestForRequest')}</span></>}
                      </td>
                    );
                  })}
                  <td>
                    <span className={`matchup-badge ${evaluation.paretoOptimal ? 'matchup-badge--good' : 'matchup-badge--muted'}`} title={t(evaluation.paretoOptimal ? 'matchupStartsVerdictKeepHelp' : 'matchupStartsVerdictDropHelp')}>
                      {t(evaluation.paretoOptimal ? 'matchupStartsVerdictKeep' : 'matchupStartsVerdictDrop')}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="matchup-muted">{t('matchupStartsLegend')}</p>
      {tradeoffs.length > 0 && (
        <>
          <h4 className="matchup-card__subtitle">{t('matchupTradeoffsTitle')}</h4>
          <MatchupMessageList messages={tradeoffs} text={text} />
        </>
      )}
    </section>
  );
}
