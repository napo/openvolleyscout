// SPDX-License-Identifier: AGPL-3.0-or-later
import { useSyncExternalStore, type ReactNode, useMemo } from 'react';
import type { SkillEvaluation } from '@src/domain/common/enums';
import { AttackBallTypeChips, BaseCodeTable, ChipSelect, EvaluationChips, FilterGroup, FilterGroups, ResetFiltersButton } from '@src/components/filter-chips/FilterChips';
import { useTranslation, type TranslationKey } from '@src/i18n';
import { SkillIcon } from '@src/components/skill-icons/SkillIcon';
import { collectAttackCodeOptions, resolveAttackBallType, sortAttackCodes } from '../../attack-context/attack-codes';
import { isAttackBallType } from '@src/domain/match/code-tables';
import { choiceList } from '@src/lib/utils/choice-list';
import { TRACKED_SKILLS, type MatchStats, type TrackedSkill } from '@src/features/scouting/model/match-stats';
import { getScoreSituationSettings, subscribeScoreSituationSettings } from '../../score-situation/score-situation-settings';
import { useFilterActions } from '../../stores/filter-selectors';
import { getAvailablePlayers, getAvailableSets, type PlayerOption } from '../selectors/dashboard-selectors';
import {
  ALL_EVALUATIONS,
  PLAYER_ROLES,
  TOUCH_PHASES,
  getActiveFilterCount,
  type DashboardFilters,
  type TouchPhase,
} from './dashboard-filters';
import { rotationLabel } from '@src/i18n/rotation-label';
import { useStatsCapture } from '../../export/stats-capture-context';

const PHASE_LABELS: Record<TouchPhase, TranslationKey> = {
  break_point: 'rallyPhaseBreakPoint',
  point: 'rallyPhasePoint',
  transition_break_point: 'rallyPhaseTransitionBreakPoint',
  transition_point: 'rallyPhaseTransitionPoint',
};

const SKILL_LABELS: Record<TrackedSkill, TranslationKey> = {
  serve: 'skillServe',
  receive: 'skillReceive',
  set: 'skillSet',
  attack: 'skillAttack',
  block: 'skillBlock',
  dig: 'skillDig',
  freeball: 'skillFreeball',
  cover: 'skillCover',
};

const SCORE_SITUATIONS: ReadonlyArray<{ value: DashboardFilters['scoreRange'][number]; labelKey: TranslationKey }> = [
  { value: 'tied', labelKey: 'scoreRangeTied' },
  { value: 'leading', labelKey: 'scoreRangeLeading' },
  { value: 'trailing', labelKey: 'scoreRangeTrailing' },
  { value: 'clutch', labelKey: 'scoreRangeClutch' },
];

const ROTATIONS = [1, 2, 3, 4, 5, 6] as const;

export interface DashboardFilterPanelProps {
  filters: DashboardFilters;
  stats: MatchStats;
  /** The team is fixed by the page: no team choice, and it does not count as a filter. */
  lockedTeam?: 'home' | 'away';
  showTeam?: boolean;
  showSkill?: boolean;
  showEvaluations?: boolean;
  showRole?: boolean;
  showSource?: boolean;
  /** The athlete picker of the page, shown above the groups. */
  playerPicker?: ReactNode;
}

/**
 * The filters of the analysis dashboards, with the same groups and chips as the
 * Video analysis and the tactical report. The dashboards keep one value per
 * group (one set, one phase, one rotation), so those groups pick one chip.
 */
export function DashboardFilterPanel({
  filters,
  stats,
  lockedTeam,
  showTeam = false,
  showSkill = false,
  showEvaluations = false,
  showRole = false,
  showSource = false,
  playerPicker,
}: DashboardFilterPanelProps) {
  const { t } = useTranslation();
  const { updateFilter, resetFilters } = useFilterActions();
  // While a file is made the groups are written as one line of text (see FilterGroups): the
  // menus, hints, athlete picker and reset button are left out.
  const capturing = useStatsCapture();
  // The rules of Settings > Analysis, shown under the score filter so the reading is clear.
  const scoreRules = useSyncExternalStore(subscribeScoreSituationSettings, getScoreSituationSettings, getScoreSituationSettings);
  const sets = getAvailableSets(stats);
  const players = getAvailablePlayers(stats);
  // The Base and Combination codes (and whether any attack has a set type) of the team shown:
  // only the locked team's when the page fixes it, both teams otherwise.
  const codeOptions = useMemo(() => {
    const inScope = (side: 'home' | 'away') => !lockedTeam || side === lockedTeam;
    const options = collectAttackCodeOptions(stats.rallyStats, (touch) => inScope(touch.teamSide));
    const hasBallTypes = stats.rallyStats.some((rally) => rally.touches.some((touch) => (
      touch.skill === 'attack' && inScope(touch.teamSide) && isAttackBallType(resolveAttackBallType(touch))
    )));
    return { ...options, hasBallTypes };
  }, [stats.rallyStats, lockedTeam]);
  const selectedSetterCalls = choiceList(filters.setterCalls);
  const selectedCombinations = choiceList(filters.combinationCodes);
  const selectedBallTypes = choiceList(filters.attackBallTypes);
  // A group is shown when the data has codes for it or something is chosen in it, so an active
  // choice is never hidden (a chosen code missing from the data still gets its chip).
  const setterCallCodes = sortAttackCodes([...codeOptions.setterCalls, ...selectedSetterCalls]);
  const combinationCodes = sortAttackCodes([...codeOptions.combinationCodes, ...selectedCombinations]);
  const showBallTypes = codeOptions.hasBallTypes || selectedBallTypes.length > 0;
  // Two or more of Base, Combination and Set type: they must hold on the same attack. The hint
  // goes under the last of them that is set.
  const codeGroupsActive = [selectedSetterCalls, selectedCombinations, selectedBallTypes].filter((list) => list.length > 0).length;
  const playHintAt = codeGroupsActive < 2 ? null
    : selectedBallTypes.length > 0 ? 'ballTypes'
      : 'combinations';
  const playHint = capturing ? null : <span className="perf-dashboard__filter-hint">{t('dashboardFilterPlayHint')}</span>;
  const activeCount = getActiveFilterCount(lockedTeam ? { ...filters, team: 'all' } : filters);
  const all = t('setterViewReceptionAll');

  const teams = (['home', 'away'] as const)
    .filter((side) => !lockedTeam || side === lockedTeam)
    .map((side) => ({ side, name: stats.teamStats[side].teamName, players: players.filter((p) => p.teamSide === side) }))
    .filter((team) => team.players.length > 0);

  const playerLabel = (player: PlayerOption) => (
    [player.jerseyNumber !== '' && player.jerseyNumber != null ? `#${player.jerseyNumber}` : '', player.playerName]
      .filter(Boolean).join(' ') || player.playerId
  );

  // Every symbol chosen is stored as the full list, as the selectors expect.
  const selectedEvaluations = filters.evaluations.length >= ALL_EVALUATIONS.length ? [] : filters.evaluations;
  const onEvaluations = (next: SkillEvaluation[]) => updateFilter('evaluations', next.length === 0 ? [...ALL_EVALUATIONS] : next);

  // Only athletes with touches in the skill of the filter, with their number of touches in brackets.
  const touchesOf = useMemo(() => new Map(stats.playerStats.map((p) => [p.playerId, p])), [stats.playerStats]);
  const playerSelect = (
    key: 'server' | 'receiver' | 'attacker',
    labelKey: 'filterServer' | 'filterReceiver' | 'filterAttacker',
    allKey: 'allServers' | 'allReceivers' | 'allAttackers',
    skill: 'serve' | 'receive' | 'attack',
  ) => (capturing ? (
    filters[key] === 'all' ? null : (
      <FilterGroup key={key} title={t(labelKey)} active>
        {(() => {
          const player = players.find((p) => p.playerId === filters[key]);
          return player ? playerLabel(player) : filters[key];
        })()}
      </FilterGroup>
    )
  ) : (
    <label className="dashboard-filter-panel__select">
      <span className="filter-chips__row-label">{t(labelKey)}</span>
      <select
        id={`dash-filter-${key}`}
        className="perf-dashboard__filter-select"
        value={filters[key]}
        onChange={(event) => updateFilter(key, event.target.value)}
      >
        <option value="all">{t(allKey)}</option>
        {teams.map((team) => {
          const withTouches = team.players
            .map((player) => ({ player, touches: touchesOf.get(player.playerId)?.[skill]?.total ?? 0 }))
            .filter(({ player, touches }) => touches > 0 || player.playerId === filters[key]);
          return withTouches.length === 0 ? null : (
            <optgroup key={team.side} label={team.name}>
              {withTouches.map(({ player, touches }) => (
                <option key={player.playerId} value={player.playerId}>{playerLabel(player)} ({touches})</option>
              ))}
            </optgroup>
          );
        })}
      </select>
    </label>
  ));

  const groups = (
      <FilterGroups>
        {/* On a page about one team the file still says which team it is. */}
        {capturing && lockedTeam ? <FilterGroup title={t('filterTeam')}>{stats.teamStats[lockedTeam].teamName}</FilterGroup> : null}
        {showTeam && !lockedTeam ? (
          <FilterGroup title={t('filterTeam')} active={filters.team !== 'all'}>
            <ChipSelect
              single
              allLabel={all}
              options={[
                { value: 'home', label: stats.teamStats.home.teamName },
                { value: 'away', label: stats.teamStats.away.teamName },
              ]}
              selected={filters.team === 'all' ? [] : [filters.team]}
              onChange={(next) => {
                updateFilter('team', next[0] ?? 'all');
                updateFilter('player', 'all');
              }}
            />
          </FilterGroup>
        ) : null}

        {showSkill ? (
          <FilterGroup title={t('filterSkill')} active={filters.skill !== 'all'}>
            <ChipSelect
              single
              allLabel={t('allSkills')}
              options={TRACKED_SKILLS.map((skill) => ({ value: skill, label: t(SKILL_LABELS[skill]), icon: <SkillIcon skill={skill} size={22} />, iconOnly: true }))}
              selected={filters.skill === 'all' ? [] : [filters.skill]}
              onChange={(next) => updateFilter('skill', next[0] ?? 'all')}
            />
          </FilterGroup>
        ) : null}

        <FilterGroup title={t('filterRallyPhase')} active={filters.rallyPhase.length > 0}>
          <ChipSelect
            allLabel={all}
            options={TOUCH_PHASES.map((phase) => ({ value: phase, label: t(PHASE_LABELS[phase]) }))}
            selected={filters.rallyPhase}
            onChange={(next) => updateFilter('rallyPhase', next)}
          />
        </FilterGroup>

        {showEvaluations ? (
          <FilterGroup title={t('filterEvaluations')} active={selectedEvaluations.length > 0}>
            <EvaluationChips
              skill={filters.skill === 'all' ? null : filters.skill}
              allLabel={all}
              selected={selectedEvaluations}
              onChange={onEvaluations}
            />
          </FilterGroup>
        ) : null}

        {sets.length > 1 ? (
          <FilterGroup title={t('filterSet')} active={filters.set.length > 0}>
            <ChipSelect
              allLabel={all}
              options={sets.map((value) => ({ value, label: String(value) }))}
              selected={filters.set}
              onChange={(next) => updateFilter('set', next)}
            />
          </FilterGroup>
        ) : null}

        <FilterGroup title={t('filterRotation')} active={filters.rotation.length > 0}>
          <ChipSelect
            allLabel={all}
            options={ROTATIONS.map((value) => ({ value, label: rotationLabel(t, value) }))}
            selected={filters.rotation}
            onChange={(next) => updateFilter('rotation', next)}
          />
        </FilterGroup>

        <FilterGroup title={t('filterScoreRange')} active={filters.scoreRange.length > 0}>
          <ChipSelect
            allLabel={all}
            options={SCORE_SITUATIONS.map(({ value, labelKey }) => ({ value, label: t(labelKey) }))}
            selected={filters.scoreRange}
            onChange={(next) => updateFilter('scoreRange', next)}
          />
          {/* The rule behind each situation chosen, from Settings > Analysis. */}
          {!capturing && filters.scoreRange.includes('clutch') ? (
            <span className="perf-dashboard__filter-hint">
              {t('scoreSituationCloseRule', { from: scoreRules.closeFrom, decidingFrom: scoreRules.closeFromDecidingSet, gap: scoreRules.closeMaxGap })}
            </span>
          ) : null}
          {!capturing && (filters.scoreRange.includes('leading') || filters.scoreRange.includes('trailing')) ? (
            <span className="perf-dashboard__filter-hint">
              {t('scoreSituationLeadRule', { gap: scoreRules.leadMinGap })}
            </span>
          ) : null}
        </FilterGroup>

        {setterCallCodes.length > 0 ? (
          <FilterGroup title={t('baseFilterLabel')} active={selectedSetterCalls.length > 0}>
            <BaseCodeTable
              allLabel={all}
              codes={setterCallCodes}
              selected={selectedSetterCalls}
              onChange={(next) => updateFilter('setterCalls', next)}
            />
          </FilterGroup>
        ) : null}

        {combinationCodes.length > 0 ? (
          <FilterGroup title={t('combination')} active={selectedCombinations.length > 0}>
            <BaseCodeTable
              allLabel={all}
              codes={combinationCodes}
              selected={selectedCombinations}
              onChange={(next) => updateFilter('combinationCodes', next)}
            />
            {playHintAt === 'combinations' ? playHint : null}
          </FilterGroup>
        ) : null}

        {showBallTypes ? (
          <FilterGroup title={t('attackerViewAttackBallTypeLabel')} active={selectedBallTypes.length > 0}>
            <AttackBallTypeChips
              allLabel={all}
              selected={selectedBallTypes}
              onChange={(next) => updateFilter('attackBallTypes', next.filter(isAttackBallType))}
            />
            {playHintAt === 'ballTypes' ? playHint : null}
          </FilterGroup>
        ) : null}

        {capturing ? (
          <>
            {teams.length > 0 ? (
              <>
                {playerSelect('server', 'filterServer', 'allServers', 'serve')}
                {playerSelect('receiver', 'filterReceiver', 'allReceivers', 'receive')}
                {playerSelect('attacker', 'filterAttacker', 'allAttackers', 'attack')}
              </>
            ) : null}
            {showRole && filters.role !== 'all' ? <FilterGroup title={t('filterRole')} active>{t(filters.role as TranslationKey)}</FilterGroup> : null}
            {showSource && filters.source !== 'all' ? (
              <FilterGroup title={t('filterSource')} active>{t(filters.source === 'explicit' ? 'explicitTouches' : 'inferredTouches')}</FilterGroup>
            ) : null}
          </>
        ) : teams.length > 0 || showRole || showSource ? (
          <FilterGroup
            title={t('dashboardFilterPlayersTitle')}
            active={filters.server !== 'all' || filters.receiver !== 'all' || filters.attacker !== 'all' || filters.role !== 'all' || filters.source !== 'all'}
          >
            {teams.length > 0 ? (
              <>
                <span className="perf-dashboard__filter-hint">{t('dashboardFilterPlayersHint')}</span>
                {playerSelect('server', 'filterServer', 'allServers', 'serve')}
                {playerSelect('receiver', 'filterReceiver', 'allReceivers', 'receive')}
                {playerSelect('attacker', 'filterAttacker', 'allAttackers', 'attack')}
              </>
            ) : null}
            {showRole ? (
              <label className="dashboard-filter-panel__select">
                <span className="filter-chips__row-label">{t('filterRole')}</span>
                <select
                  id="dash-filter-role"
                  className="perf-dashboard__filter-select"
                  value={filters.role}
                  onChange={(event) => updateFilter('role', event.target.value as DashboardFilters['role'])}
                >
                  <option value="all">{t('allRoles')}</option>
                  {PLAYER_ROLES.map((role) => (
                    <option key={role} value={role}>{t(role as TranslationKey)}</option>
                  ))}
                </select>
              </label>
            ) : null}
            {showSource ? (
              <label className="dashboard-filter-panel__select">
                <span className="filter-chips__row-label">{t('filterSource')}</span>
                <select
                  id="dash-filter-source"
                  className="perf-dashboard__filter-select"
                  value={filters.source}
                  onChange={(event) => updateFilter('source', event.target.value as DashboardFilters['source'])}
                >
                  <option value="all">{t('allSources')}</option>
                  <option value="explicit">{t('explicitTouches')}</option>
                  <option value="inferred">{t('inferredTouches')}</option>
                </select>
              </label>
            ) : null}
          </FilterGroup>
        ) : null}
      </FilterGroups>
  );

  // In a file: only the line of the choices, without the frame of the panel.
  if (capturing) return groups;

  return (
    <div className="perf-dashboard__filters dashboard-filter-panel" aria-label={t('dashboardFilters')}>
      {playerPicker ? <div className="dashboard-filter-panel__picker">{playerPicker}</div> : null}
      {groups}

      <ResetFiltersButton count={activeCount} onReset={resetFilters} />
    </div>
  );
}
