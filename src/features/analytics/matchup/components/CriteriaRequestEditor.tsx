// SPDX-License-Identifier: AGPL-3.0-or-later
import { useId } from 'react';
import type { Constraint, ConstraintPriority, ConstraintRotations } from '../model/constraints';
import { attackerChoicesOf, blockerChoicesOf, serverChoicesOf } from '../model/criteria-requests';
import type { PlayerChoice } from '../model/criteria-requests';
import { defaultServerKey } from '../model/player-stats';
import type { TeamProfile } from '../model/profile';
import { ROTATION_INDEXES, type TeamId } from '../model/types';
import { PRIORITY_KEYS } from './constraint-text';
import type { MatchupText } from './matchup-text';

const PRIORITIES: readonly ConstraintPriority[] = [1, 2, 3];

interface CriteriaRequestEditorProps {
  constraint: Constraint;
  onChange: (constraint: Constraint) => void;
  onRemove: () => void;
  number: number;
  profiles: { A: TeamProfile; B: TeamProfile };
  text: MatchupText;
  /** What the shown start gives for this request, already written. */
  measure?: { text: string; resolved: boolean } | null;
}

/** The parameters of one request of the criteria: server against rotations, server to avoid, or one athlete against another. */
export function CriteriaRequestEditor({ constraint, onChange, onRemove, number, profiles, text, measure }: CriteriaRequestEditorProps) {
  const { t } = text;
  const uid = useId();
  const choiceLabel = (team: TeamId, choice: PlayerChoice, kind: 'serve' | 'attack' | 'plain'): string => {
    const name = text.playerLabel(team, choice.playerKey);
    const stats = choice.stats;
    if (kind === 'plain') {
      const role = profiles[team].players[choice.playerKey]?.role;
      return role ? `${name} (${text.roleLabel(role)})` : name;
    }
    if (!stats || stats.efficiency === null) return t('matchupCriteriaOptionNoData', { player: name });
    return t(kind === 'serve' ? 'matchupCriteriaOptionServe' : 'matchupCriteriaOptionAttack', {
      player: name, eff: `${text.formatNumber(stats.efficiency * 100, 0)}%`, n: stats.n,
    });
  };
  const playerSelect = (team: TeamId, value: string, choices: PlayerChoice[], kind: 'serve' | 'attack' | 'plain', label: string, field: string, onPick: (key: string) => void) => {
    const list = choices.some((choice) => choice.playerKey === value) || value === '' ? choices : [...choices, { playerKey: value, stats: null }];
    return (
      <label className="matchup-field">
        <span>{label}</span>
        <select value={value} onChange={(event) => onPick(event.target.value)} data-request-field={field}>
          {list.map((choice) => <option key={choice.playerKey} value={choice.playerKey}>{choiceLabel(team, choice, kind)}</option>)}
        </select>
      </label>
    );
  };

  const rotationsField = (against: ConstraintRotations, who: TeamId, countKey: 'matchupRequestWeakestCountTheirs' | 'matchupRequestWeakestCountMine', onPick: (next: ConstraintRotations) => void) => {
    const useWeakest = 'weakestN' in against;
    const name = `${uid}-against`;
    return (
      <fieldset className="matchup-fieldset">
        <legend>{t('matchupCriteriaServeAgainstLabel', { team: text.teamName(who) })}</legend>
        <label className="matchup-check">
          <input type="radio" name={name} checked={useWeakest} onChange={() => onPick({ weakestN: 2 })} data-request-field="weakest-mode" />
          <span>{t('matchupRequestAgainstWeakest')}</span>
        </label>
        <label className="matchup-check">
          <input type="radio" name={name} checked={!useWeakest} onChange={() => onPick({ rotations: [] })} data-request-field="chosen-mode" />
          <span>{t('matchupRequestAgainstChosen')}</span>
        </label>
        {'weakestN' in against ? (
          <label className="matchup-field">
            <span>{t(countKey)}</span>
            <select value={against.weakestN} onChange={(event) => onPick({ weakestN: Number(event.target.value) })} data-request-field="weakest">
              {[1, 2, 3].map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          </label>
        ) : (
          <div className="matchup-request-form__rotations" role="group" aria-label={t('matchupRequestAgainstChosen')}>
            {ROTATION_INDEXES.map((rotation) => (
              <label key={rotation} className="matchup-check">
                <input
                  type="checkbox"
                  checked={against.rotations.includes(rotation)}
                  onChange={(event) => onPick({
                    rotations: ROTATION_INDEXES.filter((entry) => (entry === rotation ? event.target.checked : against.rotations.includes(entry))),
                  })}
                />
                <span>{text.rotationOf(rotation)}</span>
              </label>
            ))}
          </div>
        )}
      </fieldset>
    );
  };

  let fields;
  if (constraint.kind === 'seekServer') {
    const value = constraint.myServerKey ?? defaultServerKey(profiles.A) ?? '';
    fields = (
      <>
        {playerSelect('A', value, serverChoicesOf(profiles.A), 'serve', t('matchupCriteriaMyServer'), 'mine', (key) => onChange({ ...constraint, myServerKey: key }))}
        {rotationsField(constraint.against, 'B', 'matchupRequestWeakestCountTheirs', (against) => onChange({ ...constraint, against }))}
      </>
    );
  } else if (constraint.kind === 'avoidServer') {
    fields = (
      <>
        {playerSelect('B', constraint.theirServerKey, serverChoicesOf(profiles.B), 'serve', t('matchupRequestTheirServer', { team: text.teamName('B') }), 'server', (key) => onChange({ ...constraint, theirServerKey: key }))}
        {rotationsField(constraint.against, 'A', 'matchupRequestWeakestCountMine', (against) => onChange({ ...constraint, against }))}
      </>
    );
  } else {
    const attacker = constraint.role === 'attacker';
    fields = (
      <>
        <label className="matchup-field">
          <span>{t('matchupRequestKindLabel')}</span>
          <select value={constraint.role} onChange={(event) => onChange({ ...constraint, role: event.target.value as 'attacker' | 'blocker' })} data-request-field="kind">
            <option value="attacker">{t('matchupRequestKindAttacker')}</option>
            <option value="blocker">{t('matchupRequestKindBlocker')}</option>
          </select>
        </label>
        {playerSelect('A', constraint.myPlayerKey, attacker ? attackerChoicesOf(profiles.A) : blockerChoicesOf(profiles.A), attacker ? 'attack' : 'plain',
          t(attacker ? 'matchupRequestMyAttacker' : 'matchupRequestMyBlocker', { team: text.teamName('A') }), 'mine', (key) => onChange({ ...constraint, myPlayerKey: key }))}
        {playerSelect('B', constraint.theirPlayerKey, attacker ? blockerChoicesOf(profiles.B) : attackerChoicesOf(profiles.B), attacker ? 'plain' : 'attack',
          t(attacker ? 'matchupRequestTheirBlocker' : 'matchupRequestTheirAttacker', { team: text.teamName('B') }), 'theirs', (key) => onChange({ ...constraint, theirPlayerKey: key }))}
      </>
    );
  }

  return (
    <div className="matchup-criteria__request" data-request-id={constraint.id} data-request-kind={constraint.kind}>
      {fields}
      <label className="matchup-field">
        <span>{t('matchupPriorityLabel')}</span>
        <select value={constraint.priority} onChange={(event) => onChange({ ...constraint, priority: Number(event.target.value) as ConstraintPriority })} data-request-field="priority">
          {PRIORITIES.map((priority) => <option key={priority} value={priority}>{t(PRIORITY_KEYS[priority])}</option>)}
        </select>
      </label>
      {measure && <p className={measure.resolved ? 'matchup-requests__measure' : 'matchup-notice'}>{measure.text}</p>}
      <div className="matchup-actions">
        <button type="button" className="btn-secondary btn-small" onClick={onRemove} aria-label={t('matchupRequestRemoveAria', { number })}>{t('matchupRequestRemove')}</button>
      </div>
    </div>
  );
}
