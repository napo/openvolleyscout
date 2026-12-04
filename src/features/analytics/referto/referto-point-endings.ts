import type { TeamSide } from '@src/domain/common/enums';
import type { MatchProject } from '@src/domain/match/types';
import { buildMatchStats, type RallyStats } from '@src/features/scouting/model/match-stats';
import type { BallTouch } from '@src/domain/touch/types';
import { setStates } from '@src/vendor/referto/rally-state.js';
import { refertoForTeam } from './referto-analysis';
import { reconcileWithReferto } from './referto-reconciliation';

/**
 * How each point ended, by rotation and phase of the studied team: the scoresheet gives the official
 * rotation and phase of every rally, the scouting gives the last touch. Only sets where the two records
 * agree on who won every rally are used (see referto-reconciliation): a set that does not line up would
 * attach touches to the wrong rotations, so it is left out and listed.
 */
export type PointEnding =
  | 'ace'
  | 'attack'
  | 'block'
  | 'serve_error'
  | 'receive_error'
  | 'attack_error'
  | 'other_error'
  | 'unknown';

export const POINT_ENDINGS: readonly PointEnding[] = ['ace', 'attack', 'block', 'serve_error', 'receive_error', 'attack_error', 'other_error', 'unknown'];

export type EndingCounts = Record<PointEnding, number>;
const emptyCounts = (): EndingCounts => Object.fromEntries(POINT_ENDINGS.map((ending) => [ending, 0])) as EndingCounts;

/** What ended a rally, from its last touch and who won it. The scouting is trusted, not corrected. */
export function classifyPointEnding(touches: readonly BallTouch[], winner: TeamSide): PointEnding {
  const last = touches.slice().sort((a, b) => a.sequenceNumber - b.sequenceNumber || a.createdAt - b.createdAt).at(-1);
  if (!last) return 'unknown';
  if (last.teamSide === winner) {
    if (last.evaluation === '#' && last.skill === 'serve') return 'ace';
    if (last.evaluation === '#' && last.skill === 'attack') return 'attack';
    if (last.evaluation === '#' && last.skill === 'block') return 'block';
    return 'other_error'; // the winner touched last without finishing it: the opponent's error was not scouted
  }
  if (last.evaluation === '=' || last.evaluation === '/') {
    if (last.skill === 'serve') return 'serve_error';
    if (last.skill === 'receive') return 'receive_error';
    if (last.skill === 'attack') return 'attack_error';
  }
  return 'other_error';
}

export interface RotationPhaseEndings {
  rotation: 1 | 2 | 3 | 4 | 5 | 6;
  /** 'BP': the studied team serves (break point); 'CP': it receives (side-out). */
  phase: 'BP' | 'CP';
  /** Points won / lost by the studied team in this rotation and phase, by what ended them. */
  won: EndingCounts;
  lost: EndingCounts;
}

export interface PointEndingsSummary {
  rows: RotationPhaseEndings[];
  /** Winning attacks of the studied team: by arrival zone (1-9) and by attack combination code. */
  attackKills: { total: number; byZone: Record<string, number>; byCombination: Record<string, number> };
  /** Attacks the studied team made in the rallies it finished with an attack, 1 = first-ball kill. */
  attacksToScore: { rallies: number; attacks: number; distribution: Record<number, number> };
  /** Rallies without a known rotation (setter not known), left out of the rows. */
  withoutRotation: number;
  usedSets: number;
  skippedSets: Array<{ matchId: string; setNumber: number; reason: 'not-aligned' | 'not-scouted' | 'teams-not-recognized' }>;
}

const zoneOf = (touch: BallTouch): string | null => {
  const digit = String(touch.endZoneCode ?? '').charAt(0);
  return /^[1-9]$/.test(digit) ? digit : null;
};

export function summarizePointEndings(
  projects: readonly MatchProject[],
  sideOf: (project: MatchProject) => TeamSide | null,
): PointEndingsSummary | null {
  const rows = new Map<string, RotationPhaseEndings>();
  const row = (rotation: 1 | 2 | 3 | 4 | 5 | 6, phase: 'BP' | 'CP'): RotationPhaseEndings => {
    const key = `${rotation}:${phase}`;
    if (!rows.has(key)) rows.set(key, { rotation, phase, won: emptyCounts(), lost: emptyCounts() });
    return rows.get(key) as RotationPhaseEndings;
  };
  const summary: PointEndingsSummary = {
    rows: [],
    attackKills: { total: 0, byZone: {}, byCombination: {} },
    attacksToScore: { rallies: 0, attacks: 0, distribution: {} },
    withoutRotation: 0,
    usedSets: 0,
    skippedSets: [],
  };

  for (const project of projects) {
    const side = sideOf(project);
    const found = side ? refertoForTeam(project, side) : null;
    const reconciliation = reconcileWithReferto(project);
    if (!side || !found || !reconciliation) {
      if (project.referto) summary.skippedSets.push({ matchId: project.metadata.id, setNumber: 0, reason: 'teams-not-recognized' });
      continue;
    }
    const stats = buildMatchStats({
      homeTeam: project.homeTeam, awayTeam: project.awayTeam, eventLog: project.events, completedSets: project.scoutingSession?.completedSets,
    });
    reconciliation.sets.forEach((setResult, setIndex) => {
      if (setResult.status === 'not-scouted') { summary.skippedSets.push({ matchId: project.metadata.id, setNumber: setResult.setNumber, reason: 'not-scouted' }); return; }
      if (setResult.status !== 'consistent') { summary.skippedSets.push({ matchId: project.metadata.id, setNumber: setResult.setNumber, reason: 'not-aligned' }); return; }
      const rallies: RallyStats[] = stats.rallyStats.filter((rally) => rally.setNumber === setResult.setNumber).sort((a, b) => a.rallyNumber - b.rallyNumber);
      const { states } = setStates(found.referto, setIndex);
      summary.usedSets += 1;
      rallies.forEach((rally, index) => {
        const winner = rally.pointWinner;
        const state = states[index];
        if (!winner || !state) return;
        const rotation = state.teams.own.P as 1 | 2 | 3 | 4 | 5 | 6 | null;
        if (rotation === null) { summary.withoutRotation += 1; return; }
        const ending = classifyPointEnding(rally.touches, winner);
        row(rotation, state.phase)[winner === side ? 'won' : 'lost'][ending] += 1;
        if (winner !== side || ending !== 'attack') return;
        const kill = rally.touches.slice().sort((a, b) => a.sequenceNumber - b.sequenceNumber).filter((touch) => touch.skill === 'attack' && touch.teamSide === side);
        const finishing = kill.at(-1);
        if (!finishing) return;
        summary.attackKills.total += 1;
        const zone = zoneOf(finishing);
        if (zone) summary.attackKills.byZone[zone] = (summary.attackKills.byZone[zone] ?? 0) + 1;
        if (finishing.combinationCode) summary.attackKills.byCombination[finishing.combinationCode] = (summary.attackKills.byCombination[finishing.combinationCode] ?? 0) + 1;
        summary.attacksToScore.rallies += 1;
        summary.attacksToScore.attacks += kill.length;
        summary.attacksToScore.distribution[kill.length] = (summary.attacksToScore.distribution[kill.length] ?? 0) + 1;
      });
    });
  }
  if (summary.usedSets === 0) return summary.skippedSets.length > 0 ? summary : null;
  summary.rows = [...rows.values()].sort((a, b) => a.rotation - b.rotation || a.phase.localeCompare(b.phase));
  return summary;
}
