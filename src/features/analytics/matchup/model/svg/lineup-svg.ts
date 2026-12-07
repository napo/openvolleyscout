// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The "formation to transcribe" for one start of team A: the six court positions of the usual
// lineup of that rotation, with shirt number, name and role, plus the libero(s) and how often the
// lineup was seen. A small sheet to copy onto the lineup card.
//
// buildLineupSheetData reads a team profile; renderLineupSheetSvg only draws what it is given.
//
// The six of a lineup card never include a libero, while the usual lineups of the profile hold
// the libero where he really plays. So for each position the first player who is not a libero is
// taken from, in this order: the lineup of the rallies the team serves, the lineup over every
// rally, the lineup of the rallies it receives. When all of them hold a libero, the player comes
// from the other rotations: the same place in the rotation order (the player of position p in
// rotation r is the one of position p + 1 in the rotation before), the one seen in most rallies.
//
// Pure module: strings in, a string out. No i18n: see the labels.

import type { RotationProfile, TeamProfile, UsualLineup } from '../profile';
import { ROTATION_INDEXES, setterPositionOfRotation, type CourtPos, type MatchupPlayers, type RoleGroup, type RotationIndex } from '../types';
import {
  escapeXml,
  estimateTextWidth,
  fitText,
  fragmentToSvg,
  matchupSvgTheme,
  num,
  textEl,
  type MatchupSvgTheme,
  type SvgFragment,
} from './svg-common';

const COURT_POSITIONS: readonly CourtPos[] = [1, 2, 3, 4, 5, 6];

export interface LineupSheetRow {
  courtPosition: CourtPos;
  playerKey: string | null;
  jersey: string;
  name: string;
  role: RoleGroup | null;
  /** True when the usual lineups of the rotation hold a libero here and the player was read from the other rotations. */
  fromOtherRotations: boolean;
}

export interface LineupSheetLibero {
  playerKey: string;
  jersey: string;
  name: string;
}

export interface LineupSheetData {
  rotation: RotationIndex;
  setterPosition: CourtPos;
  /** Always six, court positions 1..6 in this order. */
  rows: LineupSheetRow[];
  /** The liberos seen in the usual lineups of the team (any rotation), most rallies first; else every libero of the roster. */
  liberos: LineupSheetLibero[];
  /** Frequency of the usual lineup of the rotation (percent 0..100, one decimal) and its rallies; null with no lineup. */
  frequency: number | null;
  rallies: number;
}

const isLibero = (players: MatchupPlayers, key: string | null): boolean => key !== null && players[key]?.role === 'libero';

/** The place of a court position in the rotation order of the team: the same player keeps it in every rotation. */
const orderSlot = (rotation: RotationIndex, position: CourtPos): number => (position - 1 + rotation) % 6;

const lineupsOf = (rotation: RotationProfile): Array<UsualLineup | null> => [rotation.usualLineupServing, rotation.usualLineup, rotation.usualLineupReceiving];

/** The data of the sheet for one rotation of a team profile. */
export function buildLineupSheetData(profile: TeamProfile, rotation: RotationIndex): LineupSheetData {
  const players = profile.players;
  const own = profile.rotations[rotation];
  const ownLineups = own ? lineupsOf(own) : [];

  // Rallies in which each player (liberos excluded) held each place of the rotation order, in the other rotations.
  const seen = new Map<number, Map<string, number>>();
  const liberoRallies = new Map<string, number>();
  for (const other of ROTATION_INDEXES) {
    const rotationProfile = profile.rotations[other];
    if (!rotationProfile) continue;
    for (const lineup of lineupsOf(rotationProfile)) {
      if (!lineup) continue;
      lineup.slots.forEach((key, index) => {
        if (!key) return;
        if (isLibero(players, key)) {
          liberoRallies.set(key, (liberoRallies.get(key) ?? 0) + lineup.rallies);
          return;
        }
        if (other === rotation) return;
        const slot = orderSlot(other, (index + 1) as CourtPos);
        const tally = seen.get(slot) ?? new Map<string, number>();
        tally.set(key, (tally.get(key) ?? 0) + lineup.rallies);
        seen.set(slot, tally);
      });
    }
  }

  const taken = new Set<string>();
  const direct = COURT_POSITIONS.map((position): string | null => {
    for (const lineup of ownLineups) {
      const key = lineup?.slots[position - 1] ?? null;
      if (key && !isLibero(players, key) && !taken.has(key)) {
        taken.add(key);
        return key;
      }
    }
    return null;
  });

  const rows = COURT_POSITIONS.map((position, index): LineupSheetRow => {
    let key = direct[index];
    let fromOtherRotations = false;
    if (!key) {
      const candidates = [...(seen.get(orderSlot(rotation, position)) ?? new Map<string, number>())]
        .filter(([candidate]) => !taken.has(candidate))
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
      if (candidates.length > 0) {
        key = candidates[0][0];
        taken.add(key);
        fromOtherRotations = true;
      }
    }
    const player = key ? players[key] : undefined;
    return {
      courtPosition: position,
      playerKey: key,
      jersey: key ? player?.jersey ?? key : '',
      name: player?.name ?? '',
      role: player?.role ?? null,
      fromOtherRotations,
    };
  });

  const liberoKeys = liberoRallies.size > 0
    ? [...liberoRallies].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([key]) => key)
    : Object.keys(players).filter((key) => players[key].role === 'libero').sort((a, b) => a.localeCompare(b));

  return {
    rotation,
    setterPosition: setterPositionOfRotation(rotation),
    rows,
    liberos: liberoKeys.map((key) => ({ playerKey: key, jersey: players[key]?.jersey ?? key, name: players[key]?.name ?? '' })),
    frequency: own?.usualLineup ? own.usualLineup.frequency : null,
    rallies: own?.usualLineup?.rallies ?? 0,
  };
}

export interface LineupSheetLabels {
  /** For example "Lineup to write down - start in P1". */
  title: string;
  subtitle?: string;
  /** Small word on the net, above the front row. */
  net?: string;
  /** Names of the six court positions (Roman numerals on the lineup card of some federations). Default "1".."6". */
  positions?: Partial<Record<CourtPos, string>>;
  /** Short role labels. */
  roles?: Partial<Record<RoleGroup, string>>;
  /** Heading of the liberos ("Libero" / "Liberos"). */
  liberos?: string;
  /** The frequency sentence, already formatted ("Seen in 72,5% of the rallies of this rotation"). */
  frequency?: string;
  /** Written in a position with no known player. */
  unknown?: string;
  /** Accessible name of the drawing. */
  description?: string;
}

export interface LineupSheetSvgInput {
  data: LineupSheetData;
  labels: LineupSheetLabels;
  theme?: Partial<MatchupSvgTheme> | null;
}

/** Front row on top (4, 3, 2), back row below (5, 6, 1): the court seen from behind the end line. */
const GRID: ReadonlyArray<ReadonlyArray<CourtPos>> = [[4, 3, 2], [5, 6, 1]];

export const LINEUP_SHEET_WIDTH = 320;

/** The lineup sheet as a fragment (no <svg> wrapper): the pages nest it. */
export function buildLineupSheetFragment(input: LineupSheetSvgInput): SvgFragment {
  const theme = matchupSvgTheme(input.theme);
  const { data, labels } = input;
  const width = LINEUP_SHEET_WIDTH;
  const margin = 10;
  const gap = 6;
  const cellWidth = (width - margin * 2 - gap * 2) / 3;
  const cellHeight = 68;
  const body: string[] = [];
  let y = 18;
  body.push(textEl(margin, y, fitText(labels.title, width - margin * 2, 13, true), { size: 13, fill: theme.ink, bold: true, attrs: 'data-lineup-title="true"' }));
  if (labels.subtitle) {
    y += 15;
    body.push(textEl(margin, y, fitText(labels.subtitle, width - margin * 2, 10), { size: 10, fill: theme.muted }));
  }
  y += 16;
  body.push(`<line data-net="true" x1="${margin}" y1="${num(y)}" x2="${width - margin}" y2="${num(y)}" stroke="${theme.ink}" stroke-width="3"/>`);
  if (labels.net) {
    body.push(textEl(width - margin, y - 4, fitText(labels.net, 80, 8), { size: 8, fill: theme.muted, anchor: 'end' }));
  }
  y += 7;

  GRID.forEach((gridRow, rowIndex) => {
    gridRow.forEach((position, columnIndex) => {
      const row = data.rows.find((entry) => entry.courtPosition === position);
      const x = margin + columnIndex * (cellWidth + gap);
      const top = y + rowIndex * (cellHeight + gap);
      const isSetter = position === data.setterPosition;
      const parts: string[] = [
        `<rect x="${num(x)}" y="${num(top)}" width="${num(cellWidth)}" height="${cellHeight}" rx="5" fill="${theme.soft}" stroke="${theme.ink}" stroke-width="${isSetter ? 2.4 : 1}"/>`,
        textEl(x + 6, top + 13, fitText(labels.positions?.[position] ?? String(position), 30, 10, true), { size: 10, fill: theme.muted, bold: true, attrs: 'data-position-label="true"' }),
      ];
      const role = row?.role ? labels.roles?.[row.role] ?? '' : '';
      if (role) {
        parts.push(textEl(x + cellWidth - 6, top + 13, fitText(role, cellWidth - 44, 9.5), { size: 9.5, fill: theme.text, anchor: 'end', attrs: 'data-role-label="true"' }));
      }
      if (row?.playerKey) {
        parts.push(textEl(x + cellWidth / 2, top + 41, fitText(row.jersey, cellWidth - 10, 24, true), { size: 24, fill: theme.ink, anchor: 'middle', bold: true, attrs: 'data-jersey="true"' }));
        if (row.name) {
          parts.push(textEl(x + cellWidth / 2, top + 58, fitText(row.name, cellWidth - 8, 10), { size: 10, fill: theme.text, anchor: 'middle', attrs: 'data-player-name="true"' }));
        }
      } else if (labels.unknown) {
        parts.push(textEl(x + cellWidth / 2, top + 42, fitText(labels.unknown, cellWidth - 8, 11), { size: 11, fill: theme.muted, anchor: 'middle', attrs: 'data-unknown="true"' }));
      }
      const attrs = [
        `data-lineup-position="${position}"`,
        `data-player-key="${escapeXml(row?.playerKey ?? '')}"`,
        isSetter ? 'data-setter="true"' : '',
        row?.fromOtherRotations ? 'data-from-other-rotations="true"' : '',
      ].filter(Boolean).join(' ');
      body.push(`<g ${attrs}>${parts.join('')}</g>`);
    });
  });
  y += cellHeight * 2 + gap;

  if (data.liberos.length > 0) {
    y += 18;
    const names = data.liberos.map((libero) => (libero.name ? `${libero.jersey} ${libero.name}` : libero.jersey)).join(', ');
    const heading = labels.liberos ?? labels.roles?.libero ?? '';
    const headingText = heading ? fitText(heading, 90, 10, true) : '';
    const headingWidth = headingText ? estimateTextWidth(headingText, 10, true) + 8 : 0;
    if (headingText) body.push(textEl(margin, y, headingText, { size: 10, fill: theme.ink, bold: true, attrs: 'data-liberos-heading="true"' }));
    body.push(textEl(margin + headingWidth, y, fitText(names, width - margin * 2 - headingWidth, 10), { size: 10, fill: theme.text, attrs: 'data-liberos="true"' }));
  }
  if (labels.frequency) {
    y += 16;
    body.push(textEl(margin, y, fitText(labels.frequency, width - margin * 2, 9.5), { size: 9.5, fill: theme.muted, attrs: 'data-lineup-frequency="true"' }));
  }
  const height = y + 10;
  return {
    width,
    height,
    body: [
      labels.description ? `<title>${escapeXml(labels.description)}</title>` : '',
      `<rect width="${width}" height="${num(height)}" fill="${theme.paper}"/>`,
      ...body,
    ].join(''),
  };
}

/** The lineup to write down for one start, as a standalone SVG string. */
export function renderLineupSheetSvg(input: LineupSheetSvgInput): string {
  const theme = matchupSvgTheme(input.theme);
  return fragmentToSvg(buildLineupSheetFragment(input), theme, `data-matchup-lineup="true" data-rotation="${input.data.rotation}" role="img"`);
}
