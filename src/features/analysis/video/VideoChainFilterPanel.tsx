// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState } from 'react';
import type { SkillEvaluation, SkillType } from '@src/domain/common/enums';
import type { AttackerDirectionPhase, SetterDistributionServeType } from '@src/domain/opponent-report/types';
import { CodeFilterGroup } from '@src/features/code-tables/CodeFilterGroup';
import { AttackBallTypeChips, ChipSelect, EvaluationChips, FilterGroup, FilterGroups, ResetFiltersButton } from '@src/components/filter-chips/FilterChips';
import { countChangedFilters } from '@src/lib/utils/stats-scope';
import { TOUCH_PHASES, type TouchPhase } from '@src/features/analytics/rally-phase/rally-phase-classifier';
import type { ScoreSituation } from '@src/features/analytics/dashboard/selectors/rally-context-filters';
import { useTranslation, type TranslationKey } from '@src/i18n';
import { isSkillIconName, SkillIcon } from '@src/components/skill-icons/SkillIcon';
import {
  VIDEO_CHAIN_SKILL_ORDER,
  orderVideoChain,
  pruneVideoChainPlayers,
  shownVideoSkill,
  createDefaultVideoChainFilters,
  isDefaultVideoChainFilters,
  type VideoChainFilters,
  type VideoFilterAvailability,
  type VideoSkillAttributes,
  type VideoTeamScope,
} from './video-chain-filters';
import { VideoPlayerPicker, type VideoPlayerPickOption } from './VideoPlayerPicker';
import { VIDEO_FILTER_RECEPTION_ZONES, VIDEO_FILTER_SERVE_START_ZONES, VIDEO_FILTER_SERVE_TYPES } from './video-filters';
import { rotationLabel } from '@src/i18n/rotation-label';

/** No code chosen (a stable empty list, so the code filters do not recompute on every render). */
const NO_CODES: readonly string[] = [];

const skillIcon = (skill: string) => (isSkillIconName(skill) ? <SkillIcon skill={skill} size={22} /> : undefined);

export const SKILL_LABELS: Partial<Record<SkillType, TranslationKey>> = {
  serve: 'skillServe',
  receive: 'skillReceive',
  set: 'skillSet',
  attack: 'skillAttack',
  block: 'skillBlock',
  dig: 'skillDig',
  freeball: 'skillFreeball',
  cover: 'skillCover',
};

export const PHASE_LABELS: Record<TouchPhase, TranslationKey> = {
  break_point: 'rallyPhaseBreakPoint',
  point: 'rallyPhasePoint',
  transition_break_point: 'rallyPhaseTransitionBreakPoint',
  transition_point: 'rallyPhaseTransitionPoint',
};

export const SERVE_TYPE_LABELS: Record<SetterDistributionServeType, TranslationKey> = {
  jump_spin: 'setterViewServeJumpSpin',
  jump_float: 'setterViewServeJumpFloat',
  float: 'setterViewServeFloat',
  other: 'setterViewServeOther',
};

const ATTACK_SITUATIONS: ReadonlyArray<{ value: AttackerDirectionPhase; labelKey: TranslationKey }> = [
  { value: 'after_receive', labelKey: 'opponentReportAttackAfterReceive' },
  { value: 'after_dig', labelKey: 'opponentReportAttackAfterDig' },
  { value: 'high_ball', labelKey: 'opponentReportAttackHighBall' },
  { value: 'late_set', labelKey: 'opponentReportAttackLateSet' },
];

const SCORE_SITUATIONS: ReadonlyArray<{ value: ScoreSituation; labelKey: TranslationKey }> = [
  { value: 'tied', labelKey: 'scoreRangeTied' },
  { value: 'leading', labelKey: 'scoreRangeLeading' },
  { value: 'trailing', labelKey: 'scoreRangeTrailing' },
  { value: 'clutch', labelKey: 'scoreRangeClutch' },
];

const ATTACK_ZONES = ['4', '3', '2', '5', '6', '1'] as const;
const BLOCKERS = [0, 1, 2, 3, 4] as const; // 4 = open block (DataVolley players-at-net value)
const ROTATIONS = [1, 2, 3, 4, 5, 6] as const;

export interface VideoChainFilterPanelProps {
  filters: VideoChainFilters;
  onChange: (next: VideoChainFilters) => void;
  /** Team choices: the two teams of one match, or the team studied and its opponents over several. */
  teamOptions: ReadonlyArray<{ value: Exclude<VideoTeamScope, 'all'>; label: string }>;
  /** Players to offer, for the actions shown (team scope) or for a previous link of the chain. */
  playerOptions: (scope: VideoTeamScope) => VideoPlayerPickOption[];
  setNumbers: readonly number[];
  /** Base codes found in the matches: setter calls K1...Kn of the sets and attacks. */
  setterCalls?: readonly string[];
  /** Combination codes found in the attacks of the matches (X5, V6, ...). */
  combinationCodes?: readonly string[];
  /** What the matches hold: a filter with nothing to choose from (and no choice active) is hidden. */
  available?: VideoFilterAvailability;
}

/**
 * The contextual video filters: team, phase, a chain of skills with each skill's
 * attributes, then the rally context. Built from the shared filter chips.
 */
export function VideoChainFilterPanel({ filters, onChange, teamOptions, playerOptions, setNumbers, setterCalls = [], combinationCodes = [], available }: VideoChainFilterPanelProps) {
  const { t } = useTranslation();
  const all = t('setterViewReceptionAll');
  // A team or chain change can hide chosen players: drop them so nothing hidden keeps filtering.
  const playerIdsFor = (scope: VideoTeamScope) => new Set(playerOptions(scope).map((option) => option.value));
  const patch = (next: Partial<VideoChainFilters>) => onChange(pruneVideoChainPlayers({ ...filters, ...next }, playerIdsFor));
  const chain = orderVideoChain(filters.chain);
  const target = shownVideoSkill(filters);
  // Filtering and watching are two separate moments: the panel folds away to leave room for the list.
  const [open, setOpen] = useState(readPanelOpen);
  const toggleOpen = () => setOpen((current) => {
    try { window.localStorage.setItem(PANEL_OPEN_KEY, current ? '0' : '1'); } catch { /* storage unavailable */ }
    return !current;
  });
  const filtering = !isDefaultVideoChainFilters(filters);
  const filterCount = filtering
    ? countChangedFilters(filters, createDefaultVideoChainFilters(), ['attributes', 'shown']) + (Object.values(filters.attributes).some((attributes) => Object.values(attributes ?? {}).some((value) => Array.isArray(value) && value.length > 0)) ? 1 : 0)
    : 0;

  const patchAttributes = (key: SkillType | 'any', next: Partial<VideoSkillAttributes>) => {
    onChange({ ...filters, attributes: { ...filters.attributes, [key]: { ...filters.attributes[key], ...next } } });
  };

  // Shown when the data has values, or while a choice is still active, so nothing hidden keeps filtering.
  const has = (name: keyof VideoFilterAvailability, chosen: readonly unknown[] | undefined) => !available || available[name] || (chosen?.length ?? 0) > 0;

  const skillCard = (key: SkillType | 'any') => {
    const attributes = filters.attributes[key] ?? {};
    const skill = key === 'any' ? null : key;
    // Players of the actions shown follow the team filter; a previous link may be either team.
    const players = playerOptions(key === 'any' || key === target ? filters.team : 'all');
    const presentOptions = playerOptions('all');
    const active = Object.values(attributes).some((value) => Array.isArray(value) && value.length > 0);
    return (
      <FilterGroup key={key} title={key === 'any' ? t('videoChainAnySkill') : t(SKILL_LABELS[key] ?? 'videoChainAnySkill')} active={active} wide>
        {key === 'serve' ? (
          <>
            {has('serveTypes', attributes.serveTypes) ? <ChipSelect
              label={t('sideOutFilterServeType')}
              allLabel={all}
              options={VIDEO_FILTER_SERVE_TYPES.map((value) => ({ value, label: t(SERVE_TYPE_LABELS[value]) }))}
              selected={attributes.serveTypes ?? []}
              onChange={(serveTypes) => patchAttributes(key, { serveTypes })}
            /> : null}
            {has('serveStartZones', attributes.serveStartZones) ? <ChipSelect
              label={t('videoFilterServeStartZone')}
              allLabel={all}
              layout="baseline"
            options={VIDEO_FILTER_SERVE_START_ZONES.map((value) => ({ value, label: value }))}
              selected={attributes.serveStartZones ?? []}
              onChange={(serveStartZones) => patchAttributes(key, { serveStartZones })}
            /> : null}
          </>
        ) : null}
        {(key === 'serve' || key === 'receive') && has(key === 'serve' ? 'serveTargetZones' : 'receiveTargetZones', attributes.targetZones) ? (
          <ChipSelect
            label={t('sideOutFilterReceptionZone')}
            allLabel={all}
            layout="court"
            options={VIDEO_FILTER_RECEPTION_ZONES.map((value) => ({ value, label: value }))}
            selected={attributes.targetZones ?? []}
            onChange={(targetZones) => patchAttributes(key, { targetZones })}
          />
        ) : null}
        {key === 'attack' ? (
          <>
            {has('attackSituations', attributes.attackSituations) ? <ChipSelect
              label={t('videoAttackSituation')}
              allLabel={all}
              options={ATTACK_SITUATIONS.map(({ value, labelKey }) => ({ value, label: t(labelKey) }))}
              selected={attributes.attackSituations ?? []}
              onChange={(attackSituations) => patchAttributes(key, { attackSituations })}
            /> : null}
            {has('attackZones', attributes.attackZones) ? <ChipSelect
              label={t('opponentReportAttackZone')}
              allLabel={all}
              layout="court"
            options={ATTACK_ZONES.map((value) => ({ value, label: value }))}
              selected={attributes.attackZones ?? []}
              onChange={(attackZones) => patchAttributes(key, { attackZones })}
            /> : null}
            {has('blockers', attributes.blockers) ? <ChipSelect
              label={t('opponentReportAttackBlockers')}
              allLabel={all}
              options={BLOCKERS.map((value) => ({ value, label: String(value), title: t(`blockerCountTip${value}` as TranslationKey) }))}
              selected={attributes.blockers ?? []}
              onChange={(blockers) => patchAttributes(key, { blockers })}
            /> : null}
          </>
        ) : null}
        {key === 'attack' && has('attackBallTypes', attributes.attackBallTypes) ? (
          <AttackBallTypeChips
            label={t('attackerViewAttackBallTypeLabel')}
            allLabel={all}
            selected={attributes.attackBallTypes ?? []}
            onChange={(attackBallTypes) => patchAttributes(key, { attackBallTypes })}
          />
        ) : null}
        {/* Shown while there are codes to offer or a choice is still active, so nothing hidden keeps filtering. */}
        {key === 'set' || key === 'attack' ? (
          <CodeFilterGroup
            section="setterCalls"
            label={t('baseFilterLabel')}
            allLabel={all}
            dataCodes={setterCalls}
            selected={attributes.setterCalls ?? NO_CODES}
            onChange={(next) => patchAttributes(key, { setterCalls: next })}
          />
        ) : null}
        {key === 'attack' ? (
          <CodeFilterGroup
            section="combinationCodes"
            label={t('combination')}
            allLabel={all}
            dataCodes={combinationCodes}
            selected={attributes.combinationCodes ?? NO_CODES}
            onChange={(next) => patchAttributes(key, { combinationCodes: next })}
          />
        ) : null}
        {players.length > 0 ? (
          <VideoPlayerPicker
            label={t('player')}
            options={players}
            selected={attributes.playerIds ?? []}
            onChange={(playerIds) => patchAttributes(key, { playerIds })}
          />
        ) : null}
        {presentOptions.length > 0 ? (
          <>
            <VideoPlayerPicker
              label={t('videoFilterPresent')}
              options={presentOptions}
              selected={attributes.presentPlayerIds ?? []}
              onChange={(presentPlayerIds) => patchAttributes(key, { presentPlayerIds })}
            />
            {(attributes.presentPlayerIds?.length ?? 0) > 0 ? (
              <>
                <ChipSelect
                  single
                  label={t('videoFilterPresentOn')}
                  allLabel={t('videoPresentSameTeam')}
                  options={[{ value: 'opposite', label: t('videoPresentOppTeam') }]}
                  selected={attributes.presentTeam === 'opposite' ? ['opposite'] : []}
                  onChange={(next) => patchAttributes(key, { presentTeam: next[0] === 'opposite' ? 'opposite' : 'same' })}
                />
                <label className="filter-chips__check">
                  <input
                    type="checkbox"
                    checked={Boolean(attributes.presentFrontRow)}
                    onChange={(event) => patchAttributes(key, { presentFrontRow: event.target.checked })}
                  />
                  <span>{t('videoPresentFrontRow')}</span>
                </label>
              </>
            ) : null}
          </>
        ) : null}
        <EvaluationChips
          skill={skill}
          label={t('filterEvaluations')}
          allLabel={all}
          selected={attributes.evaluations ?? []}
          onChange={(evaluations: SkillEvaluation[]) => patchAttributes(key, { evaluations })}
        />
      </FilterGroup>
    );
  };

  return (
    <div className={`video-chain-filters${open ? '' : ' is-collapsed'}`}>
      <div className="video-chain-filters__bar">
        <button type="button" className="btn-secondary btn-small" aria-expanded={open} onClick={toggleOpen}>
          {open ? t('videoFiltersHide') : t('videoFiltersShow')}
        </button>
        <span className={`video-chain-filters__state${filtering ? ' is-filtering' : ''}`}>
          {filtering ? t('videoFiltersActive') : t('videoFiltersNone')}
        </span>
        <ResetFiltersButton
          count={filterCount}
          onReset={() => onChange({ ...createDefaultVideoChainFilters(), shown: filters.shown })}
        />
      </div>
      {open ? (
      <FilterGroups>
        <FilterGroup team title={t('filterTeam')} active={filters.team !== 'all'}>
          <ChipSelect
            single
            allLabel={all}
            options={teamOptions}
            selected={filters.team === 'all' ? [] : [filters.team]}
            onChange={(next) => patch({ team: next[0] ?? 'all' })}
          />
        </FilterGroup>
        <FilterGroup title={t('videoFilterPhase')} active={filters.phases.length > 0}>
          <ChipSelect
            allLabel={all}
            options={TOUCH_PHASES.map((phase) => ({ value: phase, label: t(PHASE_LABELS[phase]) }))}
            selected={filters.phases}
            onChange={(phases) => patch({ phases })}
          />
        </FilterGroup>
        <FilterGroup title={t('videoChainSkillsTitle')} active={chain.length > 0} wide>
          <ChipSelect
            allLabel={t('allSkills')}
            options={VIDEO_CHAIN_SKILL_ORDER.map((skill) => ({ value: skill, label: t(SKILL_LABELS[skill] ?? 'videoChainAnySkill'), icon: skillIcon(skill), iconOnly: true }))}
            selected={chain}
            onChange={(next) => {
              const nextChain = next.length === VIDEO_CHAIN_SKILL_ORDER.length ? [] : next;
              // A shown skill taken out of the chain falls back to the last one.
              patch({ chain: nextChain, shown: filters.shown && nextChain.includes(filters.shown) ? filters.shown : undefined });
            }}
          />
          {chain.length > 1 ? (
            <>
              <ChipSelect
                single
                label={t('videoChainShowLabel')}
                options={chain.map((skill) => ({ value: skill, label: t(SKILL_LABELS[skill] ?? 'videoChainAnySkill'), icon: skillIcon(skill), iconOnly: true }))}
                selected={target ? [target] : []}
                onChange={(next) => patch({ shown: next[0] })}
              />
              <span className="filter-chips__row-label">{t('videoChainSkillsHint')}</span>
            </>
          ) : null}
        </FilterGroup>
        {(chain.length > 0 ? chain : ['any' as const]).map(skillCard)}
        {setNumbers.length > 1 ? (
          <FilterGroup title={t('filterSet')} active={filters.setNumbers.length > 0}>
            <ChipSelect
              allLabel={all}
              options={setNumbers.map((value) => ({ value, label: String(value) }))}
              selected={filters.setNumbers}
              onChange={(next) => patch({ setNumbers: next })}
            />
          </FilterGroup>
        ) : null}
        {has('rotations', filters.rotations) ? (
        <FilterGroup title={t('opponentReportColRotation')} active={filters.rotations.length > 0}>
          <ChipSelect
            allLabel={all}
            options={ROTATIONS.map((value) => ({ value, label: rotationLabel(t, value) }))}
            selected={filters.rotations}
            onChange={(rotations) => patch({ rotations })}
          />
        </FilterGroup>
        ) : null}
        <FilterGroup title={t('filterScoreRange')} active={filters.scoreSituations.length > 0}>
          <ChipSelect
            allLabel={all}
            options={SCORE_SITUATIONS.map(({ value, labelKey }) => ({ value, label: t(labelKey) }))}
            selected={filters.scoreSituations}
            onChange={(scoreSituations) => patch({ scoreSituations })}
          />
        </FilterGroup>
        <FilterGroup title={t('videoFilterOutcome')} active={filters.rallyOutcome !== 'all'}>
          <ChipSelect
            single
            allLabel={all}
            options={[{ value: 'won', label: t('videoOutcomeWon') }, { value: 'lost', label: t('videoOutcomeLost') }]}
            selected={filters.rallyOutcome === 'all' ? [] : [filters.rallyOutcome]}
            onChange={(next) => patch({ rallyOutcome: (next[0] as 'won' | 'lost' | undefined) ?? 'all' })}
          />
        </FilterGroup>
      </FilterGroups>
      ) : null}
    </div>
  );
}

const PANEL_OPEN_KEY = 'ovs.videoFilters.open';

function readPanelOpen(): boolean {
  try {
    const stored = window.localStorage.getItem(PANEL_OPEN_KEY);
    // A phone starts with the filters closed, so the list of actions is near the video.
    if (stored === null) return !window.matchMedia?.('(max-width: 720px)').matches;
    return stored !== '0';
  } catch {
    return true;
  }
}
