// SPDX-License-Identifier: AGPL-3.0-or-later
import { useRef, useState } from 'react';
import { DraftTextField } from '@src/components/DraftTextField';
import { useTranslation, type TranslationKey } from '@src/i18n';
import { ChipSelect, EvaluationChips, FilterGroup, FilterGroups } from '@src/components/filter-chips/FilterChips';
import { ROLE_GROUPS, ROLE_GROUP_NAME_KEYS, ROLE_GROUP_SHORT_KEYS } from '@src/components/player-role/player-role';
import type { ReportZoneViewConfig, ReportZoneViewPhase, ReportZoneViewValue } from '@src/domain/opponent-report/types';
import { ZONE_ANALYSIS_VALUES } from '@src/features/analytics/zone-analysis/zone-analysis';
import { ZONE_ANALYSIS_EVALUATIONS } from '@src/features/analytics/zone-analysis/zone-analysis-choices';
import {
  REPORT_ZONE_VALUES,
  REPORT_ZONE_VIEW_LABEL_MAX,
  ZONE_VALUE_KEYS,
  defaultReportZoneViews,
  readReportZoneViews,
  reportZoneViewAutoLabel,
  reportZoneViewValues,
  type ReportZoneOptions,
} from '../model/report-zones';
import type { ViewT } from '../model/report-view';
import { RotationChoiceGroup } from './RotationChoiceGroup';

const NO_OPTIONS: ReportZoneOptions = { attackers: [], roles: [], setNumbers: [] };
const VALUE_CLASSES = ['is-v1', 'is-v2', 'is-v3', 'is-v4'] as const;

interface ZoneViewsEditorProps {
  /** The stored views; absent or empty = the two default pages, listed as two views. */
  views: readonly ReportZoneViewConfig[] | undefined;
  /** Attackers, roles and sets found in the matches of the report. */
  options?: ReportZoneOptions;
  onChange: (nextViews: ReportZoneViewConfig[] | undefined) => void;
}

/**
 * "Configure zone analysis views": one card per page of the Zone analysis sheet, with the choices
 * of the Zone analysis tab. Built as the setter and attacker view editors.
 */
export function ZoneViewsEditor({ views, options = NO_OPTIONS, onChange }: ZoneViewsEditorProps) {
  const { t } = useTranslation();
  const viewT = t as unknown as ViewT;
  const [open, setOpen] = useState(false);
  const all = t('setterViewFilterAll');

  // Only what can be read is listed (a synced report may hold anything); nothing readable = the defaults.
  const stored = readReportZoneViews(views);
  const custom = stored.length > 0;
  const activeViews: ReportZoneViewConfig[] = custom ? stored : defaultReportZoneViews();

  // The list as of the last render or the last change made here: a label handed over late (the
  // field going away) patches this list by id, so it can never bring back a deleted view.
  const latestViews = useRef(activeViews);
  latestViews.current = activeViews;
  const commit = (next: ReportZoneViewConfig[]) => {
    latestViews.current = next;
    onChange(next);
  };

  // A choice put back to "all" leaves the view without that field, as before it was ever made.
  const patchView = (index: number, patch: Partial<ReportZoneViewConfig>) => {
    commit(latestViews.current.map((view, i) => (i === index
      ? Object.fromEntries(Object.entries({ ...view, ...patch }).filter(([, value]) => value !== undefined)) as unknown as ReportZoneViewConfig
      : view)));
  };
  const patchLabel = (id: string, label: string) => {
    const index = latestViews.current.findIndex((view) => view.id === id);
    if (index >= 0) patchView(index, { label });
  };
  const setList = <K extends 'setNumbers' | 'roles' | 'playerKeys' | 'evaluations'>(index: number, field: K, next: NonNullable<ReportZoneViewConfig[K]>) => {
    patchView(index, { [field]: next.length > 0 ? next : undefined } as Partial<ReportZoneViewConfig>);
  };
  // The four values of the boxes; the report's own four are stored as no choice.
  const setValue = (index: number, position: number, value: ReportZoneViewValue) => {
    const next = [...reportZoneViewValues(latestViews.current[index])] as ReportZoneViewValue[];
    next[position] = value;
    patchView(index, { values: next.every((entry, i) => entry === REPORT_ZONE_VALUES[i]) ? undefined : next });
  };

  const newId = () => `zone-view-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
  const addView = (base?: ReportZoneViewConfig) => {
    const entry: ReportZoneViewConfig = base
      // A named view keeps its name with a number; a view named after its choices goes on following them.
      ? { ...structuredClone(base), id: newId(), label: base.label ? `${base.label} (${latestViews.current.length + 1})` : '' }
      : { id: newId(), label: '', phase: 'all', mode: 'served', grid: 6 };
    commit([...latestViews.current, entry]);
  };
  const removeView = (index: number) => {
    if (latestViews.current.length <= 1) return;
    commit(latestViews.current.filter((_, i) => i !== index));
  };
  const moveView = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= latestViews.current.length) return;
    const next = [...latestViews.current];
    const [item] = next.splice(index, 1);
    next.splice(target, 0, item);
    commit(next);
  };

  const attackerLabels = new Map(options.attackers.map((attacker) => [attacker.key, attacker.label]));
  const playerLabel = (key: string) => attackerLabels.get(key) ?? '?';

  return (
    <div className="setter-views-editor zone-views-editor">
      <div className="setter-views-editor__header">
        <button type="button" className="btn-secondary btn-small" aria-expanded={open} onClick={() => setOpen((prev) => !prev)}>
          {t('zoneViewsConfigure')} ({activeViews.length})
        </button>
        {custom ? (
          <button type="button" className="btn-secondary btn-small" onClick={() => onChange(undefined)}>
            {t('setterViewsResetDefault')}
          </button>
        ) : null}
      </div>

      {open ? (
        <div className="setter-views-editor__body">
          <p className="opponent-report__hint">{t('zoneViewsHint')}</p>
          <div className="setter-views-editor__list">
            {activeViews.map((view, index) => {
              const values = reportZoneViewValues(view);
              // Chosen athletes, roles and sets that the matches no longer hold keep their chip, so they can be taken off.
              const attackers = [...options.attackers, ...(view.playerKeys ?? []).filter((key) => !attackerLabels.has(key)).map((key) => ({ key, label: '?', role: null }))];
              const roles = ROLE_GROUPS.filter((role) => options.roles.includes(role) || view.roles?.includes(role));
              const setNumbers = [...new Set([...options.setNumbers, ...(view.setNumbers ?? [])])].sort((a, b) => a - b);
              return (
                <div key={view.id} className="setter-views-editor__card">
                  <div className="setter-views-editor__row">
                    <label className="setter-views-editor__label-field">
                      <span>{t('setterViewLabel')}</span>
                      <DraftTextField
                        type="text"
                        maxLength={REPORT_ZONE_VIEW_LABEL_MAX}
                        value={view.label}
                        // An empty name: the title follows the choices of the view.
                        placeholder={reportZoneViewAutoLabel(view, playerLabel, viewT)}
                        onCommit={(label) => patchLabel(view.id, label)}
                      />
                    </label>
                    <div className="setter-views-editor__actions">
                      <button type="button" className="btn-secondary btn-small" disabled={index === 0} onClick={() => moveView(index, -1)} title={t('setterViewMoveUp')} aria-label={t('setterViewMoveUp')}>↑</button>
                      <button type="button" className="btn-secondary btn-small" disabled={index === activeViews.length - 1} onClick={() => moveView(index, 1)} title={t('setterViewMoveDown')} aria-label={t('setterViewMoveDown')}>↓</button>
                      <button type="button" className="btn-secondary btn-small" onClick={() => addView(view)}>{t('setterViewDuplicate')}</button>
                      <button type="button" className="btn-secondary btn-small" disabled={activeViews.length <= 1} onClick={() => removeView(index)}>{t('setterViewDelete')}</button>
                    </div>
                  </div>

                  <FilterGroups>
                    <FilterGroup title={t('zoneAnalysisPhase')} active={view.phase !== 'all'}>
                      <ChipSelect
                        allLabel={all}
                        options={[
                          { value: 'reception', label: t('zoneAnalysisPhaseReception') },
                          { value: 'transition', label: t('zoneAnalysisPhaseTransition') },
                        ]}
                        selected={view.phase === 'all' ? [] : [view.phase]}
                        onChange={(next) => patchView(index, { phase: (next.length === 1 ? next[0] : 'all') as ReportZoneViewPhase })}
                      />
                    </FilterGroup>

                    <RotationChoiceGroup
                      rotations={view.rotations}
                      together={view.rotationsTogether === true}
                      allLabel={all}
                      onRotations={(rotations) => patchView(index, { rotations: rotations.length > 0 ? rotations : undefined })}
                      onTogether={(together) => patchView(index, { rotationsTogether: together ? true : undefined })}
                    />

                    {roles.length > 0 ? (
                      <FilterGroup title={t('roleFilterLabel')} active={Boolean(view.roles?.length)}>
                        <ChipSelect
                          allLabel={all}
                          options={roles.map((role) => ({ value: role, label: t(ROLE_GROUP_SHORT_KEYS[role]), title: t(ROLE_GROUP_NAME_KEYS[role]) }))}
                          selected={view.roles ?? []}
                          onChange={(next) => setList(index, 'roles', ROLE_GROUPS.filter((role) => next.includes(role)))}
                        />
                      </FilterGroup>
                    ) : null}

                    <FilterGroup title={t('zoneAnalysisResult')} active={Boolean(view.evaluations?.length)}>
                      <EvaluationChips
                        skill="attack"
                        allLabel={all}
                        evaluations={ZONE_ANALYSIS_EVALUATIONS}
                        selected={view.evaluations ?? []}
                        onChange={(next) => setList(index, 'evaluations', ZONE_ANALYSIS_EVALUATIONS.filter((evaluation) => next.includes(evaluation)) as NonNullable<ReportZoneViewConfig['evaluations']>)}
                      />
                    </FilterGroup>

                    {setNumbers.length > 1 || view.setNumbers?.length ? (
                      <FilterGroup title={t('filterSet')} active={Boolean(view.setNumbers?.length)}>
                        <ChipSelect
                          allLabel={all}
                          options={setNumbers.map((value) => ({ value, label: String(value) }))}
                          selected={view.setNumbers ?? []}
                          onChange={(next) => setList(index, 'setNumbers', [...next].sort((a, b) => a - b))}
                        />
                      </FilterGroup>
                    ) : null}

                    <FilterGroup title={t('zoneAnalysisMode')}>
                      <ChipSelect
                        single
                        options={[
                          { value: 'classic', label: t('zoneAnalysisModeClassic'), title: t('zoneAnalysisModeClassicHint') },
                          { value: 'served', label: t('zoneAnalysisModeServed'), title: t('zoneAnalysisModeServedHint') },
                        ]}
                        selected={[view.mode]}
                        onChange={(next) => patchView(index, { mode: next[0] ?? view.mode })}
                      />
                    </FilterGroup>

                    <FilterGroup title={t('zoneAnalysisGrid')}>
                      <ChipSelect
                        single
                        options={[
                          { value: 6, label: t('zoneAnalysisGrid6'), title: t('zoneAnalysisGrid6Hint') },
                          { value: 9, label: t('zoneAnalysisGrid9'), title: t('zoneAnalysisGrid9Hint') },
                        ]}
                        selected={[view.grid]}
                        onChange={(next) => patchView(index, { grid: (next[0] ?? view.grid) as 6 | 9 })}
                      />
                    </FilterGroup>

                    {attackers.length > 0 ? (
                      <FilterGroup title={t('zoneAnalysisPlayer')} active={Boolean(view.playerKeys?.length)} wide>
                        <ChipSelect
                          allLabel={all}
                          options={attackers.map((attacker) => ({ value: attacker.key, label: `#${attacker.label}` }))}
                          selected={view.playerKeys ?? []}
                          onChange={(next) => setList(index, 'playerKeys', attackers.map((attacker) => attacker.key).filter((key) => next.includes(key)))}
                        />
                      </FilterGroup>
                    ) : null}

                    {/* The four values of every box, in their order and colours; as in the Zone analysis tab. */}
                    <FilterGroup title={t('zoneAnalysisValues')} active={view.values !== undefined} wide>
                      <div className="zone-views-editor__values">
                        {values.map((value, position) => (
                          <label key={position} className={`zone-views-editor__value ${VALUE_CLASSES[position]}`}>
                            <span className="zone-views-editor__swatch" aria-hidden="true" />
                            <select value={value} onChange={(event) => setValue(index, position, event.target.value as ReportZoneViewValue)}>
                              {ZONE_ANALYSIS_VALUES.map((option) => <option key={option} value={option}>{t(ZONE_VALUE_KEYS[option] as TranslationKey)}</option>)}
                            </select>
                          </label>
                        ))}
                        {view.values !== undefined ? (
                          <button type="button" className="btn-secondary btn-small" onClick={() => patchView(index, { values: undefined })}>
                            {t('zoneAnalysisDefaults')}
                          </button>
                        ) : null}
                      </div>
                    </FilterGroup>
                  </FilterGroups>
                </div>
              );
            })}
          </div>
          <div className="setter-views-editor__footer">
            <button type="button" className="btn-secondary btn-small" onClick={() => addView()}>
              + {t('zoneViewsAdd')}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
