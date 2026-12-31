import { getMatchRoster } from '@src/domain/match/helpers';
import { getMatchCodeTables } from '@src/domain/match/code-tables';
import { buildProjectMatchStats } from '@src/features/scouting/model/project-match-stats';
import type { TeamListRoles } from './athlete-roles';
import type { TeamMatch } from './opponent-matches';
import type { ReportMatchInput } from './report-metrics';

/** The selected matches, reduced to what the report metrics read. */
export function buildReportMatchInputs(matches: readonly TeamMatch[], teamRoles?: TeamListRoles): ReportMatchInput[] {
  return matches.map(({ project, side, faced }) => {
    const stats = buildProjectMatchStats(project);
    return {
      matchId: project.metadata.id,
      side,
      events: project.events,
      rallies: stats.rallyStats,
      rotationStats: stats.rotationStats[side],
      roster: getMatchRoster(project, side),
      videoAnalysis: project.videoAnalysis,
      codeTables: getMatchCodeTables(project),
      playedAt: project.metadata.playedAt,
      facedName: faced?.name,
      teamRoles,
    };
  });
}
