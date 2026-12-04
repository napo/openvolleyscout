// SPDX-License-Identifier: AGPL-3.0-or-later
import type { MatchReferto } from '@src/domain/match/referto';
import type { MatchProject } from '@src/domain/match/types';
import { refertoOwnSide } from '@src/features/analytics/referto/referto-analysis';
import type { RefertoMatch } from '@src/vendor/referto/parser-api';
import sourceInfo from '@src/vendor/referto/SOURCE.json';

/** The scoresheet as kept on a match: what the parser read, without the PDF itself. */
export function toMatchReferto(data: RefertoMatch): MatchReferto {
  const { pdf: _pdf, ...rest } = data as RefertoMatch & { pdf?: unknown };
  return { version: 1, importedAt: new Date().toISOString(), parserTag: sourceInfo.tag, data: rest };
}

/** Opens the data study of a match on its scoresheet analysis (the team of the scoresheet is the one studied). */
export function refertoStudyState(project: MatchProject): Record<string, unknown> {
  const own = refertoOwnSide(project);
  const team = own === 'away' ? project.awayTeam : project.homeTeam;
  // The study finds the team's matches by its archive id (by name when it has none).
  const archivedTeamId = (own === 'away' ? project.awaySelection : project.homeSelection).archivedTeamId;
  return { teamId: archivedTeamId, teamName: team.name, matchId: project.metadata.id, tab: 'referto-analysis' };
}
