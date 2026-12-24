// SPDX-License-Identifier: AGPL-3.0-or-later
import { useId, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import type { SkillEvaluation, SkillType } from '@src/domain/common/enums';
import {
  getEvaluationColor,
  getEvaluationInk,
  getEvaluationScale,
  getEvaluationTint,
} from '@src/domain/touch/evaluation-scale';
import { ATTACK_BALL_TYPES, isSetterCallCode } from '@src/domain/match/code-tables';
import type { CodeTableEntry } from '@src/domain/code-tables';
import { describeCode, isSetterCallLetter } from './code-labels';
import { useTranslation } from '@src/i18n';
import type { TranslationKey } from '@src/i18n';
import { useStatsCapture } from '@src/features/analytics/export/stats-capture-context';
import '@src/features/analytics/export/export-choices.css';
import { PhoneFold } from '@src/components/PhoneFold';
import './filter-chips.css';

/**
 * Building blocks of the filters (tactical report look): a group per category,
 * chips to pick several values with an "All" chip that clears the group, and
 * evaluation chips in each skill's order and colours. Each screen composes only
 * the groups that make sense in its context.
 */

/**
 * While a tab is drawn for a file (PDF, PPTX, ODS, SVG) the chips are left out of it: the groups
 * become one line of text, "Title: chosen values", with only the groups where something is chosen
 * (a group that always holds a choice, such as the team studied, says so by leaving out `active`).
 */
function chosenText(labels: readonly string[], allLabel?: string): string {
  return labels.length > 0 ? labels.join(', ') : allLabel ?? '';
}

/** "Reset filters (n)": shown by every analysis tab with filters, only while some filter is set. */
export function ResetFiltersButton({ count, onReset }: { count: number; onReset: () => void }) {
  const { t } = useTranslation();
  const capturing = useStatsCapture();
  if (count <= 0 || capturing) return null;
  return (
    <button type="button" className="filter-chips__reset" onClick={onReset} aria-label={t('resetFilters')}>
      {t('resetFilters')} ({count})
    </button>
  );
}

export function FilterGroups({ children, foldOnPhone = false }: {
  children: ReactNode;
  /** On a phone the groups close into one "Filters" row; the team and the filters in use stay visible. */
  foldOnPhone?: boolean;
}) {
  const { t } = useTranslation();
  const capturing = useStatsCapture();
  if (capturing) return <div className="export-choices export-choices--groups filter-chips__summary" data-export-choices="true">{children}</div>;
  const groups = <div className="filter-chips__groups">{children}</div>;
  return foldOnPhone ? <PhoneFold label={t('dashboardFilters')} className="phone-fold--filters">{groups}</PhoneFold> : groups;
}

export function FilterGroup({ title, active, wide = false, team = false, children }: {
  title: string;
  /**
   * Highlights the group when something in it is chosen. In an exported file a group with
   * `active={false}` is left out; a group without it (a choice always made) is always written.
   */
  active?: boolean;
  wide?: boolean;
  /** The choice of the team: drawn as the highlighted team box used across the app (compact). */
  team?: boolean;
  children: ReactNode;
}) {
  const capturing = useStatsCapture();
  if (capturing) {
    return active === false ? null : <span className="filter-chips__summary-item">{title}: {children}</span>;
  }
  return (
    <div className={`filter-chips__group${active ? ' is-filtered' : ''}${wide ? ' filter-chips__group--wide' : ''}${team ? ' filter-chips__group--team' : ''}`}>
      <span className="filter-chips__group-title">{title}</span>
      {children}
    </div>
  );
}

export interface ChipOption<T> {
  value: T;
  label: string;
  /** Shown on hover, for short labels such as DataVolley letters. */
  title?: string;
  /** A small pictogram before the label (for example a skill icon). */
  icon?: ReactNode;
  /** Shows only the icon; the label is read on hover and by screen readers. */
  iconOnly?: boolean;
  /** Marks the chip in yellow (for example the athletes whose role is setter). */
  highlight?: boolean;
  /** A small number after the label (for example how many receptions the athlete made). */
  count?: number;
}

/** Zones as they sit on a half court, net at the top: front row 4 3 2, then 7 8 9, back row 5 6 1. */
const COURT_ZONE_ORDER = ['4', '3', '2', '7', '8', '9', '5', '6', '1'] as const;
/** Serve start zones along the end line, left to right as seen from behind the server. */
const BASELINE_ZONE_ORDER = ['5', '7', '6', '9', '1'] as const;

/**
 * Several values at once; none chosen means all. With `single`, one value at a time.
 * Without `allLabel` there is no "All" chip and, with `single`, a value always stays chosen.
 * The "All" chip sits on its own row, above the values. With `layout="court"` the values are
 * DataVolley zones drawn as a 3x3 half court (net at the top); with `layout="baseline"` they are
 * serve start zones along the end line.
 */
export function ChipSelect<T extends string | number>({ options, selected, onChange, allLabel, label, single = false, layout = 'row' }: {
  options: readonly ChipOption<T>[];
  selected: readonly T[];
  onChange: (next: T[]) => void;
  allLabel?: string;
  /** A small label before the chips, when a group holds several rows. */
  label?: string;
  single?: boolean;
  layout?: 'row' | 'court' | 'baseline';
}) {
  const capturing = useStatsCapture();
  if (capturing) {
    const labels = options.filter((option) => selected.includes(option.value)).map((option) => option.label);
    return <>{label ? `${label} ` : ''}{chosenText(labels, allLabel)}</>;
  }
  const toggle = (value: T) => {
    if (single) {
      if (selected.includes(value)) {
        if (allLabel !== undefined) onChange([]);
      } else {
        onChange([value]);
      }
      return;
    }
    const next = selected.includes(value) ? selected.filter((item) => item !== value) : [...selected, value];
    // Every value chosen is the same as none: back to "All".
    onChange(next.length === options.length ? [] : next);
  };
  const chip = (option: ChipOption<T>) => {
    const active = selected.includes(option.value);
    return (
      <button
        key={String(option.value)}
        type="button"
        className={`filter-chips__chip${option.iconOnly && option.icon ? ' filter-chips__chip--icon' : ''}${option.highlight ? ' filter-chips__chip--highlight' : ''}${active ? ' is-active' : ''}`}
        aria-pressed={active}
        aria-label={option.iconOnly && option.icon ? option.label : undefined}
        title={option.title ?? (option.icon ? option.label : undefined)}
        onClick={() => toggle(option.value)}
      >
        {option.icon ? <span className="filter-chips__icon" aria-hidden="true">{option.icon}</span> : null}
        {option.iconOnly && option.icon ? null : option.label}
        {option.count !== undefined ? <small className="filter-chips__count">{option.count}</small> : null}
      </button>
    );
  };
  const zoneOrder = layout === 'court' ? COURT_ZONE_ORDER : layout === 'baseline' ? BASELINE_ZONE_ORDER : null;
  const values = zoneOrder ? (
    <div className={`filter-chips__zones filter-chips__zones--${layout}`}>
      {zoneOrder.map((zone) => {
        const option = options.find((item) => String(item.value) === zone);
        return option ? chip(option) : <span key={zone} className="filter-chips__zone-empty" aria-hidden="true" />;
      })}
    </div>
  ) : (
    <div className="filter-chips__row">{options.map(chip)}</div>
  );
  if (!label && allLabel === undefined) return values;
  return (
    <div className="filter-chips__select">
      <div className="filter-chips__row">
        {label ? <span className="filter-chips__row-label">{label}</span> : null}
        {allLabel !== undefined ? (
          <button
            type="button"
            className={`filter-chips__chip${selected.length === 0 ? ' is-active' : ''}`}
            aria-pressed={selected.length === 0}
            onClick={() => onChange([])}
          >
            {allLabel}
          </button>
        ) : null}
      </div>
      {values}
    </div>
  );
}

/**
 * Base or combination codes as a table: the letter in the first cell of a row and the codes that
 * start with it in the cells after it (C: 5 6 D F; K: 1 2 C E). Each filter gives it one kind of
 * code: the Base filter the setter calls (K..), the Combination filter the attack combinations,
 * so no heading is drawn. Only a mixed list shows the bases first under their own heading, then
 * the combinations. Several codes can be chosen, and a click on the letter takes or leaves the
 * whole row. None chosen means all.
 */
/** Above this many codes, with more than one first letter, the letters fold into menus. */
export const BASE_CODE_MENU_THRESHOLD = 8;
/** Columns of the code grid: at most 4 rows, never fewer than 6 columns (5 codes = 1 row, 32 = 4 rows of 8). */
export function codeGridColumns(count: number): number {
  return Math.max(6, Math.ceil(count / 4));
}

export function BaseCodeTable({ codes: offered, selected, onChange, allLabel, label, definitions }: {
  codes: readonly string[];
  /**
   * What each code means, from the team tables only (see describeCode). Shown on hover and focus
   * and read by screen readers; a code without an entry is explained by its code alone.
   */
  definitions?: ReadonlyMap<string, CodeTableEntry | null>;
  selected: readonly string[];
  onChange: (next: string[]) => void;
  allLabel: string;
  /** A small label before "All", when the table is not in a group of its own. */
  label?: string;
}) {
  const { t } = useTranslation();
  const capturing = useStatsCapture();
  // A chosen code missing from the offered ones (an old saved choice, or data that changed) still
  // gets its chip, so a choice that keeps filtering is never hidden and can be taken off.
  const missing = selected.filter((code) => !offered.includes(code));
  const codes = missing.length === 0 ? offered
    : [...new Set([...offered, ...missing])].sort((left, right) => left.localeCompare(right, undefined, { numeric: true }));
  const rows = new Map<string, string[]>();
  codes.forEach((code) => {
    const letter = code.charAt(0);
    rows.set(letter, [...(rows.get(letter) ?? []), code]);
  });
  const groups = [
    { key: 'bases', title: t('baseCodesBases'), rows: [...rows.entries()].filter(([, rowCodes]) => isSetterCallCode(rowCodes[0])) },
    { key: 'combinations', title: t('baseCodesCombinations'), rows: [...rows.entries()].filter(([, rowCodes]) => !isSetterCallCode(rowCodes[0])) },
  ].filter((group) => group.rows.length > 0);
  // Every code of the table chosen (and nothing else) is the same as none: back to "All".
  const emit = (next: string[]) => onChange(
    codes.length > 0 && codes.every((code) => next.includes(code)) && next.every((code) => codes.includes(code)) ? [] : next,
  );
  const toggle = (code: string) => emit(selected.includes(code) ? selected.filter((item) => item !== code) : [...selected, code]);
  const toggleRow = (rowCodes: readonly string[]) => {
    const whole = rowCodes.every((code) => selected.includes(code));
    emit(whole ? selected.filter((code) => !rowCodes.includes(code)) : [...new Set([...selected, ...rowCodes])]);
  };
  const letterRows = groups.flatMap((group) => group.rows);
  // Menus only when there is a real choice of letters and enough codes to need folding.
  const useMenus = letterRows.length > 1 && codes.length > BASE_CODE_MENU_THRESHOLD;
  const [openLetter, setOpenLetter] = useState<string | null>(null);
  const openRow = useMenus ? letterRows.find(([letter]) => letter === openLetter) : undefined;
  const idBase = useId();
  const tip = (code: string) => describeCode(code, definitions?.get(code), t);
  // The K row is named by its meaning; the other letters stay as they are (a letter can mean
  // different things in different tables). The tooltip says which code letter it is.
  const letterText = (letter: string) => (isSetterCallLetter(letter) ? t('codeLetterSetterCall') : letter);
  const letterTip = (letter: string) => t('codeLetterTooltip', { letter });
  // Read aloud: the K row by its meaning, another row as "Combination X".
  const letterName = (letter: string) => (isSetterCallLetter(letter) ? t('codeLetterSetterCall') : t('codeLetterCombination', { letter }));
  const describedBy = (key: string) => `${idBase}-tip-${key}`;
  const hiddenTip = (key: string, text: string) => (
    <span id={describedBy(key)} className="visually-hidden">{text}</span>
  );

  const grid = (rowCodes: readonly string[]) => (
    <div
      className="filter-chips__code-grid"
      style={{ '--code-grid-columns': codeGridColumns(rowCodes.length) } as CSSProperties}
    >
      {rowCodes.map((code) => (
        <button
          key={code}
          type="button"
          className={`filter-chips__chip filter-chips__chip--code${selected.includes(code) ? ' is-active' : ''}`}
          aria-pressed={selected.includes(code)}
          aria-label={code}
          aria-describedby={tip(code) !== code ? describedBy(code) : undefined}
          title={tip(code)}
          onClick={() => toggle(code)}
        >
          {code.slice(1)}
          {tip(code) !== code ? hiddenTip(code, tip(code)) : null}
        </button>
      ))}
    </div>
  );
  const wholeLetter = (rowCodes: readonly string[]) => rowCodes.every((code) => selected.includes(code));
  if (capturing) return <>{label ? `${label} ` : ''}{chosenText(selected.map(tip), allLabel)}</>;

  return (
    <div className="filter-chips__select">
      <div className="filter-chips__row">
        {label ? <span className="filter-chips__row-label">{label}</span> : null}
        <button
          type="button"
          className={`filter-chips__chip${selected.length === 0 ? ' is-active' : ''}`}
          aria-pressed={selected.length === 0}
          onClick={() => onChange([])}
        >
          {allLabel}
        </button>
        {useMenus ? letterRows.map(([letter, rowCodes]) => {
          const chosen = rowCodes.filter((code) => selected.includes(code)).length;
          const open = openLetter === letter;
          return (
            <button
              key={letter}
              type="button"
              className={`filter-chips__chip filter-chips__chip--letter filter-chips__chip--menu${chosen > 0 ? ' is-active' : ''}${open ? ' is-open' : ''}`}
              aria-expanded={open}
              aria-controls={`${idBase}-${letter}`}
              aria-label={letterName(letter)}
              aria-describedby={describedBy(`letter-${letter}`)}
              title={letterTip(letter)}
              onClick={() => setOpenLetter(open ? null : letter)}
            >
              {letterText(letter)}
              {hiddenTip(`letter-${letter}`, letterTip(letter))}
              {chosen > 0 ? <small className="filter-chips__count">{chosen}</small> : null}
            </button>
          );
        }) : null}
      </div>
      {useMenus ? (
        openRow ? (
          <div className="filter-chips__code-row filter-chips__code-panel" id={`${idBase}-${openRow[0]}`}>
            <button
              type="button"
              className={`filter-chips__chip filter-chips__chip--letter${wholeLetter(openRow[1]) ? ' is-active' : ''}`}
              aria-pressed={wholeLetter(openRow[1])}
              onClick={() => toggleRow(openRow[1])}
            >
              {`${allLabel} ${openRow[0]}`}
            </button>
            {grid(openRow[1])}
          </div>
        ) : null
      ) : (
        groups.flatMap((group) => [
          ...(groups.length > 1 ? [<span key={`${group.key}-heading`} className="filter-chips__base-heading">{group.title}</span>] : []),
          ...group.rows.map(([letter, rowCodes]) => (
            <div key={letter} className="filter-chips__code-row">
              <button
                type="button"
                className={`filter-chips__chip filter-chips__chip--letter${wholeLetter(rowCodes) ? ' is-active' : ''}`}
                aria-pressed={wholeLetter(rowCodes)}
                aria-label={letterName(letter)}
                aria-describedby={describedBy(`letter-${letter}`)}
                title={letterTip(letter)}
                onClick={() => toggleRow(rowCodes)}
              >
                {letterText(letter)}
                {hiddenTip(`letter-${letter}`, letterTip(letter))}
              </button>
              {grid(rowCodes)}
            </div>
          )),
        ])
      )}
    </div>
  );
}

/**
 * The seven attack ball type letters (Set type filter: H M Q T U N O), always all shown, with the
 * letter's name on hover. None chosen means all.
 */
export function AttackBallTypeChips({ selected, onChange, allLabel, label }: {
  selected: readonly string[];
  onChange: (next: string[]) => void;
  allLabel: string;
  /** A small label before "All", when the chips are not in a group of their own. */
  label?: string;
}) {
  const { t } = useTranslation();
  const options = ATTACK_BALL_TYPES.map((type) => ({
    value: type as string,
    label: type,
    title: t(`ballType${type}` as TranslationKey).split(' / ')[0],
  }));
  return <ChipSelect allLabel={allLabel} label={label} options={options} selected={selected} onChange={onChange} />;
}

/** Style of an evaluation chip: the skill's colour, full when chosen, tinted otherwise. */
export function evaluationChipStyle(skill: SkillType | null | undefined, evaluation: SkillEvaluation, active: boolean): CSSProperties {
  const color = getEvaluationColor(skill, evaluation);
  if (active) {
    return { background: color, borderColor: color, color: getEvaluationInk(skill, evaluation) };
  }
  return { background: getEvaluationTint(skill, evaluation, 0.24), borderColor: color, color: '#1e293b' };
}

export interface EvaluationPreset {
  label: string;
  value: readonly SkillEvaluation[];
  /** Colours the chip: intense green for the positive group, intense red for the negative one. */
  tone?: 'positive' | 'negative';
}

/**
 * Evaluation chips in the order of the skill's scale (the serve's differs), in its colours.
 * Optional presets (for example positive and negative reception) pick several symbols at once.
 */
export function EvaluationChips({ skill, selected, onChange, allLabel, label, evaluations, presets = [] }: {
  skill: SkillType | null;
  selected: readonly SkillEvaluation[];
  onChange: (next: SkillEvaluation[]) => void;
  allLabel: string;
  label?: string;
  /** Restricts the symbols shown (still in the skill's order). */
  evaluations?: readonly SkillEvaluation[];
  presets?: readonly EvaluationPreset[];
}) {
  const capturing = useStatsCapture();
  const scale = getEvaluationScale(skill).filter((evaluation) => !evaluations || evaluations.includes(evaluation));
  const isPreset = (value: readonly SkillEvaluation[]) => (
    value.length === selected.length && value.every((evaluation) => selected.includes(evaluation))
  );
  const toggle = (evaluation: SkillEvaluation) => {
    const next = selected.includes(evaluation) ? selected.filter((item) => item !== evaluation) : [...selected, evaluation];
    onChange(next.length === scale.length ? [] : next);
  };
  if (capturing) {
    const preset = selected.length > 0 ? presets.find((item) => isPreset(item.value)) : undefined;
    const symbols = scale.filter((evaluation) => selected.includes(evaluation));
    return <>{label ? `${label} ` : ''}{preset ? preset.label : chosenText(symbols, allLabel)}</>;
  }
  // "All" and the groups of symbols (positive, negative) on the first row, the symbols on the second.
  return (
    <div className="filter-chips__select">
      <div className="filter-chips__row">
        {label ? <span className="filter-chips__row-label">{label}</span> : null}
        <button
          type="button"
          className={`filter-chips__chip${selected.length === 0 ? ' is-active' : ''}`}
          aria-pressed={selected.length === 0}
          onClick={() => onChange([])}
        >
          {allLabel}
        </button>
        {presets.map((preset) => {
          const active = isPreset(preset.value);
          return (
            <button
              key={preset.label}
              type="button"
              className={`filter-chips__chip${preset.tone ? ` filter-chips__chip--${preset.tone}` : ''}${active ? ' is-active' : ''}`}
              aria-pressed={active}
              onClick={() => onChange(scale.filter((evaluation) => preset.value.includes(evaluation)))}
            >
              {preset.label}
            </button>
          );
        })}
      </div>
      <div className="filter-chips__row">
        {scale.map((evaluation) => {
          const active = selected.includes(evaluation);
          return (
            <button
              key={evaluation}
              type="button"
              className={`filter-chips__chip filter-chips__chip--eval${active ? ' is-active' : ''}`}
              style={evaluationChipStyle(skill, evaluation, active)}
              aria-pressed={active}
              onClick={() => toggle(evaluation)}
            >
              {evaluation}
            </button>
          );
        })}
      </div>
    </div>
  );
}
