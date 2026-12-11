// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SkillEvaluation } from '@src/domain/common/enums';
import type { TranslationKey } from '@src/i18n';
import { rotationLabel } from '@src/i18n/rotation-label';
import { formatVideoSeconds } from './video-sync';
import { VIDEO_CHAIN_SKILL_ORDER, type VideoChainEntry } from './video-chain-filters';
import type { VideoEventEntry } from './video-event-index';
import { PHASE_LABELS, SERVE_TYPE_LABELS, SKILL_LABELS } from './VideoChainFilterPanel';

type Translate = (key: TranslationKey, values?: Record<string, string | number>) => string;

/** What a column needs to know about an action: the index entry, the filters' reading of it, and names. */
export interface VideoColumnContext {
  entry: VideoEventEntry;
  item: VideoChainEntry | undefined;
  /** Video time of the action, null when it cannot be placed. */
  seconds: number | null;
  approximate: boolean;
  playerName: string;
  teamName: string;
  code: string;
  /** Several matches: the match the action belongs to. */
  matchLabel?: string;
}

export type VideoColumnId =
  | 'time' | 'set' | 'score' | 'team' | 'player' | 'skill' | 'evaluation' | 'code' | 'phase' | 'rotation'
  | 'outcome' | 'serveType' | 'serveStartZone' | 'serveTargetZone' | 'attackZone' | 'blockers' | 'ballType'
  | 'setterCall' | 'combination' | 'match';

export interface VideoColumn {
  id: VideoColumnId;
  labelKey: TranslationKey;
  /** Shown by default; the others come from the column menu. */
  defaultVisible: boolean;
  /** Value to sort by; null sorts last in either direction. */
  sortValue: (context: VideoColumnContext) => number | string | null;
  text: (context: VideoColumnContext, t: Translate) => string;
}

const EVALUATION_ORDER: Record<SkillEvaluation, number> = { '#': 0, '+': 1, '!': 2, '-': 3, '/': 4, '=': 5 };

/** The columns, in the order of the filters: when, who, what, then the details of each skill. */
export const VIDEO_COLUMNS: readonly VideoColumn[] = [
  {
    id: 'time', labelKey: 'videoSortTime', defaultVisible: true,
    sortValue: ({ seconds }) => seconds,
    text: ({ seconds, approximate }) => (seconds === null ? '-' : `${approximate ? '≈ ' : ''}${formatVideoSeconds(seconds)}`),
  },
  {
    id: 'set', labelKey: 'filterSet', defaultVisible: true,
    sortValue: ({ entry }) => entry.setNumber,
    text: ({ entry }) => `S${entry.setNumber}`,
  },
  {
    id: 'score', labelKey: 'videoColScore', defaultVisible: true,
    sortValue: ({ entry }) => entry.homeScore + entry.awayScore,
    text: ({ entry }) => `${entry.homeScore}-${entry.awayScore}`,
  },
  {
    id: 'code', labelKey: 'videoColCode', defaultVisible: true,
    sortValue: ({ code }) => code,
    text: ({ code }) => code,
  },
  {
    id: 'team', labelKey: 'filterTeam', defaultVisible: false,
    sortValue: ({ teamName }) => teamName.toLowerCase(),
    text: ({ teamName }) => teamName,
  },
  {
    id: 'player', labelKey: 'videoSortPlayer', defaultVisible: true,
    sortValue: ({ playerName }) => (playerName ? playerName.toLowerCase() : null),
    text: ({ playerName }) => playerName,
  },
  {
    id: 'skill', labelKey: 'videoChainSkillsTitle', defaultVisible: true,
    sortValue: ({ entry }) => VIDEO_CHAIN_SKILL_ORDER.indexOf(entry.skill),
    text: ({ entry }, t) => t(SKILL_LABELS[entry.skill] ?? 'videoChainAnySkill'),
  },
  {
    id: 'evaluation', labelKey: 'videoSortEvaluation', defaultVisible: true,
    sortValue: ({ entry }) => (entry.evaluation ? EVALUATION_ORDER[entry.evaluation] ?? 99 : null),
    text: ({ entry }) => entry.evaluation ?? '',
  },
  {
    id: 'phase', labelKey: 'videoFilterPhase', defaultVisible: false,
    sortValue: ({ item }) => item?.phase ?? null,
    text: ({ item }, t) => (item?.phase ? t(PHASE_LABELS[item.phase]) : ''),
  },
  {
    id: 'rotation', labelKey: 'opponentReportColRotation', defaultVisible: false,
    sortValue: ({ entry }) => entry.setterPosition ?? null,
    text: ({ entry }, t) => (entry.setterPosition ? rotationLabel(t, entry.setterPosition) : ''),
  },
  {
    id: 'outcome', labelKey: 'videoFilterOutcome', defaultVisible: false,
    sortValue: ({ entry }) => (entry.rallyWinner ? (entry.rallyWinner === entry.teamSide ? 0 : 1) : null),
    text: ({ entry }, t) => (entry.rallyWinner ? t(entry.rallyWinner === entry.teamSide ? 'videoOutcomeWon' : 'videoOutcomeLost') : ''),
  },
  {
    id: 'serveType', labelKey: 'sideOutFilterServeType', defaultVisible: false,
    sortValue: ({ entry }) => entry.serveType ?? null,
    text: ({ entry }, t) => (entry.serveType ? t(SERVE_TYPE_LABELS[entry.serveType]) : ''),
  },
  {
    id: 'serveStartZone', labelKey: 'videoFilterServeStartZone', defaultVisible: false,
    sortValue: ({ entry }) => (entry.serveStartZone ? Number(entry.serveStartZone) : null),
    text: ({ entry }) => entry.serveStartZone ?? '',
  },
  {
    id: 'serveTargetZone', labelKey: 'sideOutFilterReceptionZone', defaultVisible: false,
    sortValue: ({ entry }) => (entry.serveTargetZone ? Number(entry.serveTargetZone) : null),
    text: ({ entry }) => entry.serveTargetZone ?? '',
  },
  {
    id: 'attackZone', labelKey: 'opponentReportAttackZone', defaultVisible: false,
    sortValue: ({ item }) => (item?.attack?.zone ? Number(item.attack.zone) : null),
    text: ({ item }) => item?.attack?.zone ?? '',
  },
  {
    id: 'blockers', labelKey: 'opponentReportAttackBlockers', defaultVisible: false,
    sortValue: ({ item }) => item?.attack?.blockers ?? null,
    text: ({ item }) => (item?.attack?.blockers == null ? '' : String(item.attack.blockers)),
  },
  {
    id: 'ballType', labelKey: 'attackerViewAttackBallTypeLabel', defaultVisible: false,
    sortValue: ({ item }) => item?.attack?.ballType ?? null,
    text: ({ item }) => item?.attack?.ballType ?? '',
  },
  {
    id: 'setterCall', labelKey: 'baseFilterLabel', defaultVisible: false,
    sortValue: ({ item }) => item?.setterCall ?? null,
    text: ({ item }) => item?.setterCall ?? '',
  },
  {
    id: 'combination', labelKey: 'combination', defaultVisible: false,
    sortValue: ({ item }) => item?.combinationCode ?? null,
    text: ({ item }) => item?.combinationCode ?? '',
  },
];

/** Only for the analysis over several matches. */
export const MATCH_COLUMN: VideoColumn = {
  id: 'match', labelKey: 'match', defaultVisible: false,
  sortValue: ({ matchLabel }) => (matchLabel ? matchLabel.toLowerCase() : null),
  text: ({ matchLabel }) => matchLabel ?? '',
};

/** Every column in display order: the match (several matches only) comes right after the time. */
export const ALL_VIDEO_COLUMNS: readonly VideoColumn[] = [VIDEO_COLUMNS[0], MATCH_COLUMN, ...VIDEO_COLUMNS.slice(1)];

export const DEFAULT_VIDEO_COLUMNS: readonly VideoColumnId[] = VIDEO_COLUMNS.filter((column) => column.defaultVisible).map((column) => column.id);

/**
 * Sorts a copy of the entries by a column. Empty values go last whatever the direction; equal values
 * keep the order of the match, so a second sort refines the first read as "then by time".
 */
export function sortVideoEntriesByColumn<E>(
  entries: readonly E[],
  column: VideoColumn,
  direction: 'asc' | 'desc',
  contextOf: (entry: E) => VideoColumnContext,
): E[] {
  const keyed = entries.map((entry, index) => ({ entry, index, value: column.sortValue(contextOf(entry)) }));
  keyed.sort((left, right) => {
    if (left.value === null && right.value === null) return left.index - right.index;
    if (left.value === null) return 1;
    if (right.value === null) return -1;
    const order = typeof left.value === 'number' && typeof right.value === 'number'
      ? left.value - right.value
      : String(left.value).localeCompare(String(right.value), undefined, { numeric: true });
    if (order !== 0) return direction === 'asc' ? order : -order;
    return left.index - right.index;
  });
  return keyed.map((row) => row.entry);
}
