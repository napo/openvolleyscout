// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMemo, useState } from 'react';
import { Modal } from '@src/components/Modal';
import type { SkillEvaluation } from '@src/domain/common/enums';
import type { DataVolleyCodeTables } from '@src/domain/match/code-tables';
import type { Player } from '@src/domain/roster/types';
import type { BallTouch } from '@src/domain/touch/types';
import { useTranslation } from '@src/i18n';
import type { TranslationKey } from '@src/i18n/translations';
import { buildDataVolleyTouchCode } from '../model/datavolley-code';
import {
  GUIDED_EVALUATIONS,
  GUIDED_SUBZONES,
  GUIDED_ZONES,
  applyGuidedFields,
  guidedFieldsOfTouch,
  guidedOptions,
  type GuidedFields,
} from './guided-code';

interface GuidedCodeDialogProps {
  touch: BallTouch;
  /** The players of the team of the touch. */
  players: readonly Player[];
  codeTables?: Pick<DataVolleyCodeTables, 'attackCombinations'> & Partial<Pick<DataVolleyCodeTables, 'setterCalls'>>;
  onSave: (touch: BallTouch) => void;
  onClose: () => void;
}

const EVALUATION_KEY: Record<SkillEvaluation, string> = {
  '#': 'Hash', '+': 'Plus', '!': 'Excl', '-': 'Minus', '/': 'Slash', '=': 'Equal',
};
const EVALUATION_GROUPS = new Set(['serve', 'receive', 'attack', 'block']);

/**
 * DataVolley's guided "modify code" window: each box of the code is a row of the codes that can go
 * there, with what they mean, and the code is written above as it changes. Boxes that do not fit the
 * skill are not shown, so only a valid code can be built.
 */
export function GuidedCodeDialog({ touch, players, codeTables, onSave, onClose }: GuidedCodeDialogProps) {
  const { t } = useTranslation();
  const [fields, setFields] = useState<GuidedFields>(() => guidedFieldsOfTouch(touch));
  const options = guidedOptions(touch.skill);
  const next = useMemo(() => applyGuidedFields(touch, fields), [touch, fields]);
  const jersey = players.find((player) => player.id === next.playerId)?.jerseyNumber;
  const code = buildDataVolleyTouchCode({ touch: next, jerseyNumber: jersey });
  const evaluationGroup = EVALUATION_GROUPS.has(touch.skill) ? touch.skill.charAt(0).toUpperCase() + touch.skill.slice(1) : 'Generic';
  const actionCodes = options.action === 'combination'
    ? (codeTables?.attackCombinations ?? []).map((entry) => ({ code: entry.code, description: entry.description }))
    : options.action === 'setterCall'
      ? (codeTables?.setterCalls ?? []).map((entry) => ({ code: entry.code, description: entry.description }))
      : [];
  const set = (patch: Partial<GuidedFields>) => setFields((current) => ({ ...current, ...patch }));
  const toggle = <K extends keyof GuidedFields>(key: K, value: GuidedFields[K]) => (
    set({ [key]: fields[key] === value ? undefined : value } as Partial<GuidedFields>)
  );

  const row = (label: string, chips: Array<{ value: string; text: string; title?: string; pressed: boolean; onClick: () => void }>) => (
    <div className="guided-code__row" key={label}>
      <span className="guided-code__label">{label}</span>
      <div className="guided-code__chips">
        {chips.map((chip) => (
          <button
            key={chip.value}
            type="button"
            className="btn-secondary btn-small"
            aria-pressed={chip.pressed}
            title={chip.title}
            onClick={chip.onClick}
          >
            {chip.text}
          </button>
        ))}
      </div>
    </div>
  );

  return (
    <Modal className="match-code-list-panel__insert-backdrop" ariaLabel={t('codeListGuidedTitle')} onClose={onClose}>
      <div className="match-code-list-panel__insert-dialog guided-code">
        <h4>{t('codeListGuidedTitle')} <span className="guided-code__code">{code}</span></h4>
        <p className="match-code-list-panel__insert-hint">{t('codeListGuidedHint')}</p>
        <div className="guided-code__rows">
          <label className="guided-code__row">
            <span className="guided-code__label">{t('codeListGuidedPlayer')}</span>
            <select value={fields.playerId ?? ''} onChange={(event) => set({ playerId: event.target.value || undefined })}>
              {players.map((player) => (
                <option key={player.id} value={player.id}>{player.jerseyNumber} {player.lastName}</option>
              ))}
            </select>
          </label>
          {options.ballTypes.length > 0 ? row(t('codeListGuidedType'), options.ballTypes.map((value) => ({
            value, text: value, pressed: fields.skillTypeCode === value, onClick: () => toggle('skillTypeCode', value),
          }))) : null}
          {row(t('codeListGuidedEvaluation'), GUIDED_EVALUATIONS.map((value) => ({
            value,
            text: `${value} ${t(`evalShort${evaluationGroup}${EVALUATION_KEY[value]}` as TranslationKey)}`,
            pressed: fields.evaluation === value,
            onClick: () => set({ evaluation: value }),
          })))}
          {actionCodes.length > 0 ? row(t(options.action === 'setterCall' ? 'codeListGuidedSetterCall' : 'codeListGuidedCombination'), actionCodes.map((entry) => ({
            value: entry.code, text: entry.code, title: entry.description,
            pressed: fields.actionCode?.toUpperCase() === entry.code.toUpperCase(),
            onClick: () => toggle('actionCode', entry.code),
          }))) : null}
          {row(t('codeListGuidedStartZone'), GUIDED_ZONES.map((value) => ({
            value, text: value, pressed: fields.startZone === value, onClick: () => toggle('startZone', value),
          })))}
          {row(t('codeListGuidedEndZone'), GUIDED_ZONES.map((value) => ({
            value, text: value, pressed: fields.endZone === value,
            onClick: () => (fields.endZone === value ? set({ endZone: undefined, endSubzone: undefined }) : set({ endZone: value })),
          })))}
          {fields.endZone ? row(t('codeListGuidedSubzone'), GUIDED_SUBZONES.map((value) => ({
            value, text: value, pressed: fields.endSubzone === value, onClick: () => toggle('endSubzone', value),
          }))) : null}
          {options.subtypes.length > 0 ? row(t('codeListGuidedSubtype'), options.subtypes.map((value) => ({
            value,
            text: `${value} ${t((value === 'H' ? 'codeListGuidedSubtypeH' : value === 'P' ? 'codeListGuidedSubtypeP' : 'codeListGuidedSubtypeT') as TranslationKey)}`,
            pressed: fields.attackSubtype === value,
            onClick: () => toggle('attackSubtype', value),
          }))) : null}
          {options.blockers ? row(t('codeListGuidedBlockers'), ([0, 1, 2, 3, 4] as const).map((value) => ({
            value: String(value), text: String(value), pressed: fields.numBlockers === value, onClick: () => toggle('numBlockers', value),
          }))) : null}
        </div>
        <div className="match-code-list-panel__insert-actions">
          <button type="button" className="btn-secondary" onClick={onClose}>{t('cancel')}</button>
          <button type="button" className="btn-primary" onClick={() => onSave(next)}>{t('codeListDirectionSave')}</button>
        </div>
      </div>
    </Modal>
  );
}
