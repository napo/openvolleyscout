// SPDX-License-Identifier: AGPL-3.0-or-later
import { DraftTextField } from '@src/components/DraftTextField';
import { useRef, useState } from 'react';
import { useTranslation } from '@src/i18n';
import { SplitToggle } from '@src/components/SplitToggle';
import { AttackBallTypeChips, BaseCodeTable, ChipSelect, EvaluationChips, FilterGroup, FilterGroups } from '@src/components/filter-chips/FilterChips';
import type {
  SetterDistributionReceptionEval,
  SetterDistributionServeType,
  SetterDistributionViewConfig,
} from '@src/domain/opponent-report/types';
import { rotationLabel } from '@src/i18n/rotation-label';
import type { ReportPlayer } from '../model/report-metrics';
import { SETTER_ROTATION_PRESETS, SETTER_VIEW_ROTATION_ORDER, chosenSetterRotations, setterRotationPresetOf, type SetterRotationPreset } from '../model/setter-rotations';

const SERVE_TYPES: ReadonlyArray<{ value: SetterDistributionServeType; labelKey: 'setterViewServeJumpSpin' | 'setterViewServeJumpFloat' | 'setterViewServeFloat' | 'setterViewServeOther' }> = [
  { value: 'jump_spin', labelKey: 'setterViewServeJumpSpin' },
  { value: 'jump_float', labelKey: 'setterViewServeJumpFloat' },
  { value: 'float', labelKey: 'setterViewServeFloat' },
  { value: 'other', labelKey: 'setterViewServeOther' },
];

/** DataVolley serve start zones behind the end line (manual 13.2: 1, 9, 6, 7, 5). */
const SERVE_START_ZONES = ['1', '9', '6', '7', '5'] as const;
/** DataVolley reception arrival zones (deep 1/6/5, intermediate 9/8/7, short 2/3/4). */
const RECEPTION_ZONES = ['1', '6', '5', '9', '8', '7', '2', '3', '4'] as const;

const RECEPTION_EVALS: readonly SetterDistributionReceptionEval[] = ['#', '+', '!', '-'];

const ROTATION_PRESETS: ReadonlyArray<{ preset: SetterRotationPreset; labelKey: 'setterViewRotationsBackRow' | 'setterViewRotationsFrontRow' }> = [
  { preset: 'backRow', labelKey: 'setterViewRotationsBackRow' },
  { preset: 'frontRow', labelKey: 'setterViewRotationsFrontRow' },
];

function getEffectiveReceptionEvals(view: SetterDistributionViewConfig): SetterDistributionReceptionEval[] {
  if (view.receptionEvaluations && view.receptionEvaluations.length > 0) {
    return [...view.receptionEvaluations];
  }
  if (view.receptionBand === 'positive') return ['#', '+'];
  if (view.receptionBand === 'negative') return ['!', '-'];
  return [...RECEPTION_EVALS];
}

interface SetterViewsEditorProps {
  views: readonly SetterDistributionViewConfig[] | undefined;
  receivers?: readonly ReportPlayer[];
  setterCallCodes?: readonly string[];
  onChange: (nextViews: SetterDistributionViewConfig[] | undefined) => void;
}

export function SetterViewsEditor({ views, receivers = [], setterCallCodes = [], onChange }: SetterViewsEditorProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const all = t('setterViewFilterAll');

  const defaultViews = (): SetterDistributionViewConfig[] => [
    { id: 'positive', label: t('opponentReportSetterPositiveBand'), receptionBand: 'positive' },
    { id: 'negative', label: t('opponentReportSetterNegativeBand'), receptionBand: 'negative' },
  ];

  const activeViews: SetterDistributionViewConfig[] = views && views.length > 0 ? [...views] : defaultViews();

  // The list as of the last render or the last change made here: a label handed over late (the
  // field going away) patches this list by id, so it can never bring back a deleted view.
  const latestViews = useRef(activeViews);
  latestViews.current = activeViews;
  const patchLabel = (id: string, label: string) => {
    const index = latestViews.current.findIndex((view) => view.id === id);
    if (index >= 0) patchView(index, { label });
  };

  // A filter put back to "all" leaves the view without that field, as before it was ever chosen.
  const patchView = (index: number, patch: Partial<SetterDistributionViewConfig>) => {
    const next = latestViews.current.map((v, i) => (i === index
      ? Object.fromEntries(Object.entries({ ...v, ...patch }).filter(([, value]) => value !== undefined)) as unknown as SetterDistributionViewConfig
      : v));
    latestViews.current = next;
    onChange(next);
  };

  // The symbols chosen, or none when the view keeps every reception (band "all").
  const selectedReceptionEvals = (view: SetterDistributionViewConfig): SetterDistributionReceptionEval[] => {
    const effective = getEffectiveReceptionEvals(view);
    return effective.length === RECEPTION_EVALS.length ? [] : effective;
  };

  // Saved as a band when it is one (positive, negative, all), so older reports keep reading it.
  const setReceptionEvals = (index: number, next: readonly SetterDistributionReceptionEval[]) => {
    const ordered = RECEPTION_EVALS.filter((code) => next.includes(code));
    if (ordered.length === 0 || ordered.length === RECEPTION_EVALS.length) {
      patchView(index, { receptionBand: 'all', receptionEvaluations: undefined });
    } else if (ordered.length === 2 && ordered[0] === '#' && ordered[1] === '+') {
      patchView(index, { receptionBand: 'positive', receptionEvaluations: undefined });
    } else if (ordered.length === 2 && ordered[0] === '!' && ordered[1] === '-') {
      patchView(index, { receptionBand: 'negative', receptionEvaluations: undefined });
    } else {
      patchView(index, { receptionBand: 'all', receptionEvaluations: ordered });
    }
  };

  // Saved in reading order (P1, P6, P5, P4, P3, P2); none or all six chosen = no field.
  const setRotations = (index: number, next: readonly number[]) => {
    const rotations = chosenSetterRotations({ rotations: [...next] });
    patchView(index, { rotations: rotations.length > 0 ? rotations : undefined });
  };

  const addView = (base?: SetterDistributionViewConfig) => {
    const id = `view-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
    const entry: SetterDistributionViewConfig = base
      ? {
          ...base,
          id,
          label: `${base.label} (${activeViews.length + 1})`,
          receptionEvaluations: base.receptionEvaluations ? [...base.receptionEvaluations] : undefined,
          serveTypes: base.serveTypes ? [...base.serveTypes] : undefined,
          serveStartZones: base.serveStartZones ? [...base.serveStartZones] : undefined,
          receptionZones: base.receptionZones ? [...base.receptionZones] : undefined,
          receiverKeys: base.receiverKeys ? [...base.receiverKeys] : undefined,
          setterCalls: base.setterCalls ? [...base.setterCalls] : undefined,
          attackBallTypes: base.attackBallTypes ? [...base.attackBallTypes] : undefined,
          ...(base.rotations ? { rotations: [...base.rotations] } : {}),
        }
      : {
          id,
          label: t('setterViewNewLabel', { n: activeViews.length + 1 }),
          receptionBand: 'all',
        };
    onChange([...activeViews, entry]);
  };

  const removeView = (index: number) => {
    if (activeViews.length <= 1) return;
    onChange(activeViews.filter((_, i) => i !== index));
  };

  const moveView = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= activeViews.length) return;
    const next = [...activeViews];
    const [item] = next.splice(index, 1);
    next.splice(target, 0, item);
    onChange(next);
  };

  return (
    <div className="setter-views-editor">
      <div className="setter-views-editor__header">
        <button
          type="button"
          className="btn-secondary btn-small"
          aria-expanded={open}
          onClick={() => setOpen((prev) => !prev)}
        >
          {t('setterViewsConfigure')} ({activeViews.length})
        </button>
        {views && views.length > 0 ? (
          <button
            type="button"
            className="btn-secondary btn-small"
            onClick={() => onChange(undefined)}
          >
            {t('setterViewsResetDefault')}
          </button>
        ) : null}
      </div>

      {open ? (
        <div className="setter-views-editor__body">
          <p className="opponent-report__hint">{t('setterViewsHint')}</p>
          <div className="setter-views-editor__list">
            {activeViews.map((view, index) => (
              <div key={view.id} className="setter-views-editor__card">
                <div className="setter-views-editor__row">
                  <label className="setter-views-editor__label-field">
                    <span>{t('setterViewLabel')}</span>
                    <DraftTextField
                      type="text"
                      value={view.label}
                      onCommit={(label) => patchLabel(view.id, label)}
                    />
                  </label>
                  <div className="setter-views-editor__actions">
                    <button
                      type="button"
                      className="btn-secondary btn-small"
                      disabled={index === 0}
                      onClick={() => moveView(index, -1)}
                      title={t('setterViewMoveUp')}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      className="btn-secondary btn-small"
                      disabled={index === activeViews.length - 1}
                      onClick={() => moveView(index, 1)}
                      title={t('setterViewMoveDown')}
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      className="btn-secondary btn-small"
                      onClick={() => addView(view)}
                    >
                      {t('setterViewDuplicate')}
                    </button>
                    <button
                      type="button"
                      className="btn-secondary btn-small"
                      disabled={activeViews.length <= 1}
                      onClick={() => removeView(index)}
                    >
                      {t('setterViewDelete')}
                    </button>
                  </div>
                </div>

                <FilterGroups>
                  <FilterGroup title={t('setterViewReceptionLabel')} active={selectedReceptionEvals(view).length > 0}>
                    <EvaluationChips
                      skill="receive"
                      allLabel={t('setterViewReceptionAll')}
                      evaluations={RECEPTION_EVALS}
                      presets={[
                        { label: t('setterViewReceptionPositive'), value: ['#', '+'], tone: 'positive' },
                        { label: t('setterViewReceptionNegative'), value: ['!', '-'], tone: 'negative' },
                      ]}
                      selected={selectedReceptionEvals(view)}
                      onChange={(next) => setReceptionEvals(index, next as SetterDistributionReceptionEval[])}
                    />
                  </FilterGroup>

                  <FilterGroup title={t('setterViewServeTypeLabel')} active={Boolean(view.serveTypes?.length)}>
                    <SplitToggle separate={view.splitBy === 'serveTypes'} onChange={(separate) => patchView(index, { splitBy: separate ? 'serveTypes' : undefined })} />
                    <ChipSelect
                      allLabel={all}
                      options={SERVE_TYPES.map((st) => ({ value: st.value, label: t(st.labelKey) }))}
                      selected={view.serveTypes ?? []}
                      onChange={(next) => patchView(index, { serveTypes: next.length > 0 ? next : undefined })}
                    />
                  </FilterGroup>

                  <FilterGroup title={t('setterViewServeStartLabel')} active={Boolean(view.serveStartZones?.length)}>
                    <SplitToggle separate={view.splitBy === 'serveStartZones'} onChange={(separate) => patchView(index, { splitBy: separate ? 'serveStartZones' : undefined })} />
                    <ChipSelect
                      allLabel={all}
                      layout="baseline"
            options={SERVE_START_ZONES.map((zone) => ({ value: zone, label: `Z${zone}` }))}
                      selected={view.serveStartZones ?? []}
                      onChange={(next) => patchView(index, { serveStartZones: next.length > 0 ? next : undefined })}
                    />
                  </FilterGroup>

                  <FilterGroup title={t('setterViewReceptionZonesLabel')} active={Boolean(view.receptionZones?.length)}>
                    <SplitToggle separate={view.splitBy === 'receptionZones'} onChange={(separate) => patchView(index, { splitBy: separate ? 'receptionZones' : undefined })} />
                    <ChipSelect
                      allLabel={all}
                      layout="court"
            options={RECEPTION_ZONES.map((zone) => ({ value: zone, label: `Z${zone}` }))}
                      selected={view.receptionZones ?? []}
                      onChange={(next) => patchView(index, { receptionZones: next.length > 0 ? next : undefined })}
                    />
                  </FilterGroup>

                  {/* Rotation: one court per rotation, or the chosen rotations summed in one court. */}
                  <FilterGroup title={t('opponentReportColRotation')} active={chosenSetterRotations(view).length > 0 || view.rotationsTogether === true}>
                    <SplitToggle separate={view.rotationsTogether !== true} onChange={(separate) => patchView(index, { rotationsTogether: separate ? undefined : true })} />
                    <ChipSelect
                      allLabel={all}
                      options={SETTER_VIEW_ROTATION_ORDER.map((rotation) => ({ value: rotation, label: rotationLabel(t, rotation) }))}
                      selected={chosenSetterRotations(view)}
                      onChange={(next) => setRotations(index, next)}
                    />
                    <div className="filter-chips__row">
                      {ROTATION_PRESETS.map(({ preset, labelKey }) => {
                        const active = setterRotationPresetOf(view.rotations) === preset;
                        return (
                          <button
                            key={preset}
                            type="button"
                            className={`filter-chips__chip${active ? ' is-active' : ''}`}
                            aria-pressed={active}
                            onClick={() => setRotations(index, SETTER_ROTATION_PRESETS[preset])}
                          >
                            {t(labelKey)}
                          </button>
                        );
                      })}
                    </div>
                  </FilterGroup>

                  {/* Set type: the type of the attack that follows the set. */}
                  <FilterGroup title={t('attackerViewAttackBallTypeLabel')} active={Boolean(view.attackBallTypes?.length)}>
                    <SplitToggle separate={view.splitBy === 'attackBallTypes'} onChange={(separate) => patchView(index, { splitBy: separate ? 'attackBallTypes' : undefined })} />
                    <AttackBallTypeChips
                      allLabel={all}
                      selected={view.attackBallTypes ?? []}
                      onChange={(next) => patchView(index, { attackBallTypes: next.length > 0 ? next : undefined })}
                    />
                  </FilterGroup>

                  {/* Base: the setter call of the set. Visible while it has a choice, even with no codes in the matches. */}
                  {setterCallCodes.length > 0 || view.setterCalls?.length ? (
                    <FilterGroup title={t('baseFilterLabel')} active={Boolean(view.setterCalls?.length)} wide>
                      <SplitToggle separate={view.splitBy === 'setterCalls'} onChange={(separate) => patchView(index, { splitBy: separate ? 'setterCalls' : undefined })} />
                      <BaseCodeTable
                        allLabel={all}
                        codes={setterCallCodes}
                        selected={view.setterCalls ?? []}
                        onChange={(next) => patchView(index, { setterCalls: next.length > 0 ? next : undefined })}
                      />
                    </FilterGroup>
                  ) : null}

                  {receivers.length > 0 ? (
                    <FilterGroup title={t('setterViewReceiversLabel')} active={Boolean(view.receiverKeys?.length)} wide>
                      <ChipSelect
                        allLabel={all}
                        options={receivers.map((player) => ({ value: player.key, label: `#${player.jersey} ${player.name}`.trim() }))}
                        selected={view.receiverKeys ?? []}
                        onChange={(next) => patchView(index, { receiverKeys: next.length > 0 ? next : undefined })}
                      />
                    </FilterGroup>
                  ) : null}
                </FilterGroups>
              </div>
            ))}
          </div>
          <div className="setter-views-editor__footer">
            <button
              type="button"
              className="btn-primary btn-small"
              onClick={() => addView()}
            >
              + {t('setterViewsAdd')}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
