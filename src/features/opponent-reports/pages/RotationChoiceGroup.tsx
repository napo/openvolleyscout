// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from '@src/i18n';
import { rotationLabel } from '@src/i18n/rotation-label';
import { SplitToggle } from '@src/components/SplitToggle';
import { ChipSelect, FilterGroup } from '@src/components/filter-chips/FilterChips';
import { SETTER_ROTATION_PRESETS, SETTER_VIEW_ROTATION_ORDER, chosenSetterRotations, setterRotationPresetOf, type SetterRotationPreset } from '../model/setter-rotations';

const ROTATION_PRESETS: ReadonlyArray<{ preset: SetterRotationPreset; labelKey: 'setterViewRotationsBackRow' | 'setterViewRotationsFrontRow' }> = [
  { preset: 'backRow', labelKey: 'setterViewRotationsBackRow' },
  { preset: 'frontRow', labelKey: 'setterViewRotationsFrontRow' },
];

/**
 * The Rotation filter of a report view: one court per rotation or the chosen rotations summed in
 * one court, the chips in the order P1, P6, P5, P4, P3, P2, and the two one-tap choices (setter in
 * the back row, setter in the front row). Shared by the setter and the zone analysis view editors.
 */
export function RotationChoiceGroup({ rotations, together, allLabel, onRotations, onTogether }: {
  rotations: readonly number[] | undefined;
  together: boolean;
  allLabel: string;
  /** The chosen rotations in reading order; empty when none or all six are chosen. */
  onRotations: (rotations: number[]) => void;
  onTogether: (together: boolean) => void;
}) {
  const { t } = useTranslation();
  const chosen = chosenSetterRotations({ rotations: rotations ? [...rotations] : undefined });
  const setRotations = (next: readonly number[]) => onRotations(chosenSetterRotations({ rotations: [...next] }));
  return (
    <FilterGroup title={t('opponentReportColRotation')} active={chosen.length > 0 || together}>
      <SplitToggle separate={!together} onChange={(separate) => onTogether(!separate)} />
      <ChipSelect
        allLabel={allLabel}
        options={SETTER_VIEW_ROTATION_ORDER.map((rotation) => ({ value: rotation, label: rotationLabel(t, rotation) }))}
        selected={chosen}
        onChange={setRotations}
      />
      <div className="filter-chips__row">
        {ROTATION_PRESETS.map(({ preset, labelKey }) => {
          const active = setterRotationPresetOf(chosen) === preset;
          return (
            <button
              key={preset}
              type="button"
              className={`filter-chips__chip${active ? ' is-active' : ''}`}
              aria-pressed={active}
              onClick={() => setRotations(SETTER_ROTATION_PRESETS[preset])}
            >
              {t(labelKey)}
            </button>
          );
        })}
      </div>
    </FilterGroup>
  );
}
