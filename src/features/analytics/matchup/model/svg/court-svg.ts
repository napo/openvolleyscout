// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The court of one phase of a matchup: a vertical full court with team A below, team B above and
// the net in the middle, and the success indicator of the phase.
//
// Where the players stand: when the side has a scheme (reception scheme for the receiving side,
// defence scheme for the serving side) each player is drawn at the dot of his court position;
// otherwise, and for a position the scheme does not hold, at the plain place of the rotation.
// Scheme coordinates are those of the Systems blocks, half-court percentages as in
// opponent-reports/model/reception-formation.ts: x from zone 4 (0) to zone 2 (100), y from the net
// (0) to the end line (100), seen by a team that looks at the net. Team A looks up, so its half is
// drawn as it is; team B looks down, so its half is turned by 180 degrees (x and y mirrored): the
// place 4 of A is in front of the place 2 of B, as on a real court.
//
// Marks: the setter has a second ring, the server stands behind the end line with a ball beside
// him, a back-row player who can attack has a small arrow towards the net, and each pair that faces
// each other at the net after the exchange (phase.pairs) has a tag on the net, at the place where
// the two meet (B above, A below), while the two players have a halo. No line ties a player to his
// tag: the dots are where the players stand BEFORE the exchange.
// Team A is drawn with filled dots and team B with outlined ones, so the two teams are told apart
// without colour.
//
// Attributes for the React wrapper: every player is a <g data-player="A:<key>" data-team
// data-court-position data-role> (data-setter / data-server / data-back-row-attacker when they
// apply), every pair a <g data-pair="A4:B2">.
//
// Pure module: strings in, a string out. No i18n: see the labels.

import type { MatchupPhase, NetPair, NetPosition, OutcomeLevel, PhaseOutcome, PhaseSide, PhaseSlot } from '../incastro';
import type { CourtPos, MatchupPlayers, Reliability, RoleGroup, TeamId } from '../types';
import {
  escapeXml,
  estimateTextWidth,
  fitText,
  fragmentToSvg,
  matchupSvgTheme,
  num,
  outcomeLevelStyle,
  teamFillAttrs,
  teamStrokeAttrs,
  textEl,
  wrapText,
  type MatchupSvgTheme,
  type SvgFragment,
} from './svg-common';

/** The plain place of a court position (no scheme): same grid as the reception formation of the report. */
export const ROTATION_GRID: Readonly<Record<CourtPos, { x: number; y: number }>> = {
  1: { x: 82, y: 75 }, 2: { x: 82, y: 22 }, 3: { x: 50, y: 22 }, 4: { x: 18, y: 22 }, 5: { x: 18, y: 75 }, 6: { x: 50, y: 75 },
};

/** Where a net place (after the exchange) is along the net, in the half-court x of its own team. */
const NET_X: Readonly<Record<NetPosition, number>> = { 4: 18, 3: 50, 2: 82 };

/** Half the height of the tag of a pair on the net. */
const PAIR_TAG_HALF_HEIGHT = 15;

/** Sizes of the drawing, in viewBox units. `top` is the end line of B without the title row. */
export const COURT_LAYOUT = {
  width: 330,
  left: 30,
  courtWidth: 270,
  halfHeight: 270,
  /** Header of a team (name, action, notes) plus the strip where the server stands. */
  headerHeight: 36,
  serviceDepth: 44,
  titleHeight: 24,
  dotRadius: 15.5,
} as const;

export interface CourtPoint {
  x: number;
  y: number;
}

/**
 * A point of a half court (percentages, see the head of the file) in the units of the drawing.
 * `netY` is the y of the net. A y above 100 is behind the end line.
 */
export function courtPoint(team: TeamId, x: number, y: number, netY: number): CourtPoint {
  const { left, courtWidth, halfHeight } = COURT_LAYOUT;
  return team === 'A'
    ? { x: left + (x / 100) * courtWidth, y: netY + (y / 100) * halfHeight }
    : { x: left + ((100 - x) / 100) * courtWidth, y: netY - (y / 100) * halfHeight };
}

export interface CourtLabels {
  /** Title of the phase, such as "P4: Team A in BP - P1: Team B in CP". */
  title?: string;
  /** Small word on the net. */
  net?: string;
  /** What each side is doing, beside the name of the team: for example "Reception" and "Serve and defence". */
  actions?: { receiving: string; serving: string };
  /** Short role labels for the dots (S, OH, OPP, MB, L in English). Used when the scheme does not give its own label. */
  roles?: Partial<Record<RoleGroup, string>>;
  /** Note under the name of a team whose setter is in the front row. */
  setterFront?: string;
  /** Note for the back-row attack options; "{{jerseys}}" is replaced with the shirt numbers ("9, 11"). */
  backRowAttack?: string;
  /** Accessible name of the drawing. */
  description?: string;
  /** The rotation of each team as written in the language ("P5"): a tag after the name of the team. */
  rotations?: { A: string; B: string };
  /** Words of the tag of a rotation (title and accessible name), for example "Team A: rotation P5, setter in position 5". */
  rotationTips?: { A: string; B: string };
}

export interface CourtSvgInput {
  phase: MatchupPhase;
  /** Names of the two teams. */
  names: { A: string; B: string };
  /** The players of the two teams (TeamProfile.players), for the shirt numbers. */
  players?: { A?: MatchupPlayers; B?: MatchupPlayers };
  labels?: CourtLabels;
  /** Draws the attack/block pairs at the net. Default true. */
  highlightPairs?: boolean;
  /** Vertical (default): the net runs across, A below and B above. Horizontal: the court is redrawn with the net running up and down, A on the left and B on the right; every text stays upright. */
  orientation?: 'vertical' | 'horizontal';
  theme?: Partial<MatchupSvgTheme> | null;
}

interface PlacedPlayer {
  team: TeamId;
  slot: PhaseSlot;
  point: CourtPoint;
  jersey: string;
  roleLabel: string;
  isSetter: boolean;
  isServer: boolean;
  isBackRowAttacker: boolean;
}

const clampPercent = (value: number): number => (Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : 50);

function jerseyOf(players: MatchupPlayers | undefined, key: string | null): string {
  if (!key) return '';
  return players?.[key]?.jersey ?? key;
}

function placeSide(
  side: PhaseSide,
  players: MatchupPlayers | undefined,
  labels: CourtLabels,
  netY: number,
  /** Room kept free along the net (for the pair tags). */
  netClearance: number,
): PlacedPlayer[] {
  const { left, courtWidth, dotRadius, halfHeight } = COURT_LAYOUT;
  const serving = side.action === 'serving';
  // The server is the player of position 1; the profile's server wins when he is one of the six.
  const serverSlot = serving
    ? side.slots.find((slot) => slot.playerKey !== null && slot.playerKey === side.serverKey) ?? side.slots.find((slot) => slot.courtPosition === 1)
    : undefined;
  return side.slots.map((slot): PlacedPlayer => {
    const dot = side.scheme?.dots.find((entry) => entry.courtPosition === slot.courtPosition);
    const isServer = slot === serverSlot;
    const grid = ROTATION_GRID[slot.courtPosition] ?? ROTATION_GRID[6];
    let point: CourtPoint;
    if (isServer) {
      // Behind the end line, on the right of his own court.
      point = courtPoint(side.team, ROTATION_GRID[1].x, 100 + ((dotRadius + 6) / halfHeight) * 100, netY);
    } else {
      const raw = courtPoint(side.team, clampPercent(dot ? dot.x : grid.x), clampPercent(dot ? dot.y : grid.y), netY);
      // The whole dot stays inside the half court of its team.
      const minY = side.team === 'A' ? netY + dotRadius + netClearance : netY - halfHeight + dotRadius;
      const maxY = side.team === 'A' ? netY + halfHeight - dotRadius : netY - dotRadius - netClearance;
      point = {
        x: Math.min(left + courtWidth - dotRadius, Math.max(left + dotRadius, raw.x)),
        y: Math.min(maxY, Math.max(minY, raw.y)),
      };
    }
    const roleLabel = slot.role === 'libero'
      ? labels.roles?.libero ?? dot?.roleLabel ?? ''
      : dot?.roleLabel || (slot.role ? labels.roles?.[slot.role] ?? '' : '');
    return {
      team: side.team,
      slot,
      point,
      jersey: jerseyOf(players, slot.playerKey),
      roleLabel,
      isSetter: slot.courtPosition === side.setterPosition,
      isServer,
      isBackRowAttacker: slot.playerKey !== null && side.backRowAttackers.includes(slot.playerKey),
    };
  });
}

function playerMarkup(player: PlacedPlayer, theme: MatchupSvgTheme, highlighted: boolean, horizontal = false): string {
  const { dotRadius } = COURT_LAYOUT;
  const { point, team } = player;
  const filled = team === 'A';
  // Towards the net: up for A, down for B.
  const toNet = team === 'A' ? -1 : 1;
  const parts: string[] = [];
  if (highlighted) {
    parts.push(`<circle data-pair-halo="true" cx="${num(point.x)}" cy="${num(point.y)}" r="${num(dotRadius + 6)}" fill="${theme.accent}" fill-opacity="0.22"/>`);
  }
  if (player.isSetter) {
    parts.push(`<circle data-setter-ring="true" cx="${num(point.x)}" cy="${num(point.y)}" r="${num(dotRadius + 3.5)}" fill="none" stroke="${theme.ink}" stroke-width="1.6"/>`);
  }
  if (player.isBackRowAttacker) {
    if (horizontal) {
      // A looks to the right and B to the left.
      const toNetX = team === 'A' ? 1 : -1;
      const tipX = point.x + toNetX * (dotRadius + 12);
      const baseX = point.x + toNetX * (dotRadius + 5);
      parts.push(`<path data-back-row-arrow="true" d="M ${num(baseX)} ${num(point.y - 5)} L ${num(baseX)} ${num(point.y + 5)} L ${num(tipX)} ${num(point.y)} Z" fill="${theme.accent}"/>`);
    } else {
      const tipY = point.y + toNet * (dotRadius + 12);
      const baseY = point.y + toNet * (dotRadius + 5);
      parts.push(`<path data-back-row-arrow="true" d="M ${num(point.x - 5)} ${num(baseY)} L ${num(point.x + 5)} ${num(baseY)} L ${num(point.x)} ${num(tipY)} Z" fill="${theme.accent}"/>`);
    }
  }
  parts.push(`<circle cx="${num(point.x)}" cy="${num(point.y)}" r="${dotRadius}" fill="${filled ? theme.ink : theme.paper}" stroke="${theme.ink}" stroke-width="${filled ? 1 : 2}"/>`);
  if (player.jersey) {
    const size = player.jersey.length > 2 ? 13 : 17;
    parts.push(textEl(point.x, point.y + size * 0.36, fitText(player.jersey, dotRadius * 2 - 2, size, true), {
      size, fill: filled ? theme.paper : theme.ink, anchor: 'middle', bold: true, attrs: 'data-jersey="true"',
    }));
  }
  if (player.roleLabel) {
    // Away from the net, so that the net tags and the arrows stay free.
    const ring = player.isSetter ? 4 : 0;
    const labelY = team === 'A' ? point.y + dotRadius + 14 + ring : point.y - dotRadius - 4 - ring;
    if (player.isServer && !horizontal) {
      // Beside the server, on the side away from the ball: the header of the team is right there.
      const side = team === 'A' ? 1 : -1;
      parts.push(textEl(point.x + side * (dotRadius + 7 + ring), point.y + 3, fitText(player.roleLabel, 30, 12.5), {
        size: 12.5, fill: theme.text, anchor: team === 'A' ? 'start' : 'end', attrs: 'data-role-label="true"',
      }));
    } else {
      const rowY = horizontal ? point.y + dotRadius + 14 + ring : labelY;
      parts.push(textEl(point.x, rowY, fitText(player.roleLabel, 54, 12.5), { size: 12.5, fill: theme.text, anchor: 'middle', attrs: 'data-role-label="true"' }));
    }
  }
  if (player.isServer) {
    // The ball, on the side of the court centre.
    const ballX = horizontal ? point.x : point.x + (team === 'A' ? -1 : 1) * (dotRadius + 8);
    const ballY = horizontal ? point.y + (team === 'A' ? -1 : 1) * (dotRadius + 8) : point.y;
    parts.push(`<circle data-server-ball="true" cx="${num(ballX)}" cy="${num(ballY)}" r="4.5" fill="${theme.paper}" stroke="${theme.ink}" stroke-width="1.4"/>`);
    parts.push(`<path d="M ${num(ballX - 4.5)} ${num(ballY)} L ${num(ballX + 4.5)} ${num(ballY)}" stroke="${theme.ink}" stroke-width="1"/>`);
  }
  const attrs = [
    `data-player="${team}:${escapeXml(player.slot.playerKey ?? '')}"`,
    `data-team="${team}"`,
    `data-court-position="${player.slot.courtPosition}"`,
    `data-role="${player.slot.role ?? ''}"`,
    player.isSetter ? 'data-setter="true"' : '',
    player.isServer ? 'data-server="true"' : '',
    player.isBackRowAttacker ? 'data-back-row-attacker="true"' : '',
  ].filter(Boolean).join(' ');
  return `<g ${attrs}>${parts.join('')}</g>`;
}

function pairMarkup(
  pair: NetPair,
  placed: { A: PlacedPlayer[]; B: PlacedPlayer[] },
  labels: CourtLabels,
  theme: MatchupSvgTheme,
  netY: number,
  horizontal?: { netX: number; map: (point: CourtPoint) => CourtPoint },
): string {
  const netX = courtPoint('A', NET_X[pair.aPos], 0, netY).x;
  const dotOf = (team: TeamId, key: string | null) => (key ? placed[team].find((player) => player.slot.playerKey === key) : undefined);
  const a = dotOf('A', pair.aKey);
  const b = dotOf('B', pair.bKey);
  const parts: string[] = [];
  if (horizontal) {
    // The net runs up and down: A is on its left and B on its right, the tag sits where the two meet.
    const centre = horizontal.map({ x: netX, y: netY });
    const tag = (player: PlacedPlayer | undefined, role: RoleGroup) => player?.jersey || labels.roles?.[role] || '';
    parts.push(`<rect x="${num(centre.x - 24)}" y="${num(centre.y - 14)}" width="48" height="28" rx="5" fill="${theme.paper}" stroke="${theme.accent}" stroke-width="2"/>`);
    parts.push(`<line x1="${num(centre.x)}" y1="${num(centre.y - 14)}" x2="${num(centre.x)}" y2="${num(centre.y + 14)}" stroke="${theme.ink}" stroke-width="1.5"/>`);
    parts.push(textEl(centre.x - 12, centre.y + 4, fitText(tag(a, pair.aRole), 20, 11, true), { size: 11, fill: theme.ink, anchor: 'middle', bold: true, attrs: 'data-pair-tag="A"' }));
    parts.push(textEl(centre.x + 12, centre.y + 4, fitText(tag(b, pair.bRole), 20, 11, true), { size: 11, fill: theme.ink, anchor: 'middle', bold: true, attrs: 'data-pair-tag="B"' }));
    return `<g data-pair="A${pair.aPos}:B${pair.bPos}">${parts.join('')}</g>`;
  }
  const tagOf = (player: PlacedPlayer | undefined, role: RoleGroup) => player?.jersey || labels.roles?.[role] || '';
  parts.push(`<rect x="${num(netX - 14)}" y="${num(netY - PAIR_TAG_HALF_HEIGHT)}" width="28" height="${PAIR_TAG_HALF_HEIGHT * 2}" rx="5" fill="${theme.paper}" stroke="${theme.accent}" stroke-width="2"/>`);
  parts.push(`<line x1="${num(netX - 14)}" y1="${num(netY)}" x2="${num(netX + 14)}" y2="${num(netY)}" stroke="${theme.ink}" stroke-width="1.5"/>`);
  parts.push(textEl(netX, netY - 4, fitText(tagOf(b, pair.bRole), 24, 11, true), { size: 11, fill: theme.ink, anchor: 'middle', bold: true, attrs: 'data-pair-tag="B"' }));
  parts.push(textEl(netX, netY + 11.5, fitText(tagOf(a, pair.aRole), 24, 11, true), { size: 11, fill: theme.ink, anchor: 'middle', bold: true, attrs: 'data-pair-tag="A"' }));
  return `<g data-pair="A${pair.aPos}:B${pair.bPos}">${parts.join('')}</g>`;
}

function headerMarkup(
  side: PhaseSide,
  name: string,
  placed: PlacedPlayer[],
  labels: CourtLabels,
  theme: MatchupSvgTheme,
  top: number,
  frame: { left: number; courtWidth: number } = COURT_LAYOUT,
): string {
  const { left, courtWidth } = frame;
  const action = labels.actions?.[side.action] ?? '';
  const actionWidth = action ? Math.min(courtWidth * 0.45, estimateTextWidth(action, 12) + 4) : 0;
  const rotation = labels.rotations?.[side.team] ?? '';
  const tagWidth = rotation ? Math.max(32, estimateTextWidth(rotation, 16, true) + 12) : 0;
  const fittedName = fitText(name, courtWidth - actionWidth - tagWidth - (tagWidth ? 14 : 8), 14, true);
  const parts: string[] = [
    textEl(left, top + 12, fittedName, { size: 14, fill: theme.ink, bold: true, attrs: `data-team-name="${side.team}"` }),
  ];
  if (rotation) {
    // The rotation (the position of the setter) as a small box in the colour of the team, after its name.
    const tagX = left + estimateTextWidth(fittedName, 14, true) + 6;
    const tip = labels.rotationTips?.[side.team];
    const tipAttrs = tip ? ` aria-label="${escapeXml(tip)}"` : '';
    parts.push(
      `<g data-rotation-tag="${side.team}"${tipAttrs}>${tip ? `<title>${escapeXml(tip)}</title>` : ''}`
      + `<rect x="${num(tagX)}" y="${num(top - 5)}" width="${num(tagWidth)}" height="22" rx="6" ${teamFillAttrs(side.team)}/>`
      + textEl(tagX + tagWidth / 2, top + 11.5, rotation, { size: 16, fill: '#ffffff', anchor: 'middle', bold: true })
      + '</g>',
    );
  }
  if (action) {
    parts.push(textEl(left + courtWidth, top + 12, fitText(action, courtWidth * 0.45, 12), { size: 12, fill: theme.muted, anchor: 'end', attrs: `data-team-action="${side.team}"` }));
  }
  const notes: string[] = [];
  if (side.setterInFront && labels.setterFront) notes.push(labels.setterFront);
  const backRow = placed.filter((player) => player.isBackRowAttacker).map((player) => player.jersey).filter(Boolean);
  if (backRow.length > 0 && labels.backRowAttack) notes.push(labels.backRowAttack.replace('{{jerseys}}', backRow.join(', ')));
  if (notes.length > 0) {
    parts.push(textEl(left, top + 31, fitText(notes.join(' · '), courtWidth, 11), { size: 11, fill: theme.text, attrs: `data-team-notes="${side.team}"` }));
  }
  return parts.join('');
}

/** The court of a phase as a fragment (no <svg> wrapper): the pages nest it. */
export function buildCourtFragment(input: CourtSvgInput): SvgFragment {
  const theme = matchupSvgTheme(input.theme);
  const labels = input.labels ?? {};
  const { phase } = input;
  const { width, left, courtWidth, halfHeight, headerHeight, serviceDepth, titleHeight } = COURT_LAYOUT;
  // A long title takes two rows; what still does not fit is cut.
  const titleRows = labels.title ? wrapText(labels.title, width - 12, 11.5, true) : [];
  if (titleRows.length > 2) titleRows.splice(1, titleRows.length - 1, fitText(titleRows.slice(1).join(' '), width - 12, 11.5, true));
  const titleOffset = titleRows.length > 0 ? titleHeight + (titleRows.length - 1) * 14 : 0;
  const courtTop = titleOffset + headerHeight + serviceDepth;
  const netY = courtTop + halfHeight;
  const courtBottom = netY + halfHeight;
  const height = courtBottom + serviceDepth + headerHeight;

  const showPairs = input.highlightPairs !== false;
  const netClearance = showPairs && phase.pairs.length > 0 ? (input.orientation === 'horizontal' ? 26 : PAIR_TAG_HALF_HEIGHT + 2) : 2;
  const placed = {
    A: placeSide(phase.sides.A, input.players?.A, labels, netY, netClearance),
    B: placeSide(phase.sides.B, input.players?.B, labels, netY, netClearance),
  };
  const paired = new Set<string>();
  if (showPairs) {
    for (const pair of phase.pairs) {
      if (pair.aKey) paired.add(`A:${pair.aKey}`);
      if (pair.bKey) paired.add(`B:${pair.bKey}`);
    }
  }
  const isPaired = (player: PlacedPlayer) => player.slot.playerKey !== null && paired.has(`${player.team}:${player.slot.playerKey}`);

  if (input.orientation === 'horizontal') {
    // The same court turned a quarter: the end line of A is on the left, the net in the middle, B on the right.
    const courtLeftH = serviceDepth;
    const courtTopH = titleOffset + headerHeight;
    const widthH = serviceDepth * 2 + halfHeight * 2;
    const heightH = courtTopH + courtWidth + 16;
    const netXH = courtLeftH + halfHeight;
    const map = (point: CourtPoint): CourtPoint => ({ x: courtLeftH + (courtBottom - point.y), y: courtTopH + (point.x - left) });
    const placedH = { A: placed.A.map((player) => ({ ...player, point: map(player.point) })), B: placed.B.map((player) => ({ ...player, point: map(player.point) })) };
    const thirdH = halfHeight / 3;
    const bodyH: string[] = [
      labels.description ? `<title>${escapeXml(labels.description)}</title>` : '',
      `<rect width="${widthH}" height="${num(heightH)}" fill="${theme.paper}"/>`,
    ];
    titleRows.forEach((row, index) => {
      bodyH.push(textEl(widthH / 2, 15 + index * 14, row, { size: 11.5, fill: theme.ink, anchor: 'middle', bold: true, attrs: 'data-court-title="true"' }));
    });
    bodyH.push(
      headerMarkup(phase.sides.A, input.names.A, placedH.A, labels, theme, titleOffset, { left: courtLeftH, courtWidth: halfHeight - 12 }),
      headerMarkup(phase.sides.B, input.names.B, placedH.B, labels, theme, titleOffset, { left: netXH + 12, courtWidth: halfHeight - 12 }),
      `<rect data-court="true" x="${courtLeftH}" y="${num(courtTopH)}" width="${halfHeight * 2}" height="${courtWidth}" fill="${theme.soft}" stroke="${theme.ink}" stroke-width="1.5"/>`,
      `<line data-attack-line="A" x1="${num(netXH - thirdH)}" y1="${num(courtTopH)}" x2="${num(netXH - thirdH)}" y2="${num(courtTopH + courtWidth)}" stroke="${theme.ink}" stroke-width="1" stroke-dasharray="4 3"/>`,
      `<line data-attack-line="B" x1="${num(netXH + thirdH)}" y1="${num(courtTopH)}" x2="${num(netXH + thirdH)}" y2="${num(courtTopH + courtWidth)}" stroke="${theme.ink}" stroke-width="1" stroke-dasharray="4 3"/>`,
      `<rect data-team-contour="A" pointer-events="none" x="${courtLeftH}" y="${num(courtTopH)}" width="${halfHeight}" height="${courtWidth}" fill="none" ${teamStrokeAttrs('A', 3.5)}/>`,
      `<rect data-team-contour="B" pointer-events="none" x="${num(netXH)}" y="${num(courtTopH)}" width="${halfHeight}" height="${courtWidth}" fill="none" ${teamStrokeAttrs('B', 3.5)}/>`,
      `<line data-net="true" x1="${num(netXH)}" y1="${num(courtTopH - 8)}" x2="${num(netXH)}" y2="${num(courtTopH + courtWidth + 8)}" stroke="${theme.ink}" stroke-width="4"/>`,
    );
    if (labels.net) {
      bodyH.push(textEl(netXH, courtTopH + courtWidth + 14, fitText(labels.net, 80, 9), { size: 9, fill: theme.muted, anchor: 'middle', attrs: 'data-net-label="true"' }));
    }
    if (showPairs) {
      for (const pair of phase.pairs) bodyH.push(pairMarkup(pair, placed, labels, theme, netY, { netX: netXH, map }));
    }
    for (const team of ['A', 'B'] as const) {
      bodyH.push(`<g data-side="${team}" data-action="${phase.sides[team].action}" data-scheme="${phase.sides[team].scheme?.kind ?? 'none'}">${placedH[team].map((player) => playerMarkup(player, theme, showPairs && isPaired(player), true)).join('')}</g>`);
    }
    return { width: widthH, height: heightH, body: bodyH.join('') };
  }

  const third = halfHeight / 3;
  const body: string[] = [
    labels.description ? `<title>${escapeXml(labels.description)}</title>` : '',
    `<rect width="${width}" height="${num(height)}" fill="${theme.paper}"/>`,
  ];
  titleRows.forEach((row, index) => {
    body.push(textEl(width / 2, 15 + index * 14, row, { size: 11.5, fill: theme.ink, anchor: 'middle', bold: true, attrs: 'data-court-title="true"' }));
  });
  body.push(
    headerMarkup(phase.sides.B, input.names.B, placed.B, labels, theme, titleOffset),
    headerMarkup(phase.sides.A, input.names.A, placed.A, labels, theme, courtBottom + serviceDepth),
    `<rect data-court="true" x="${left}" y="${num(courtTop)}" width="${courtWidth}" height="${halfHeight * 2}" fill="${theme.soft}" stroke="${theme.ink}" stroke-width="1.5"/>`,
    `<line data-attack-line="B" x1="${left}" y1="${num(netY - third)}" x2="${left + courtWidth}" y2="${num(netY - third)}" stroke="${theme.ink}" stroke-width="1" stroke-dasharray="4 3"/>`,
    `<line data-attack-line="A" x1="${left}" y1="${num(netY + third)}" x2="${left + courtWidth}" y2="${num(netY + third)}" stroke="${theme.ink}" stroke-width="1" stroke-dasharray="4 3"/>`,
    `<rect data-team-contour="B" pointer-events="none" x="${left}" y="${num(courtTop)}" width="${courtWidth}" height="${halfHeight}" fill="none" ${teamStrokeAttrs('B', 3.5)}/>`,
    `<rect data-team-contour="A" pointer-events="none" x="${left}" y="${num(netY)}" width="${courtWidth}" height="${halfHeight}" fill="none" ${teamStrokeAttrs('A', 3.5)}/>`,
    `<line data-net="true" x1="${left - 8}" y1="${num(netY)}" x2="${left + courtWidth + 8}" y2="${num(netY)}" stroke="${theme.ink}" stroke-width="4"/>`,
  );
  if (labels.net) {
    // Written sideways in the left margin, where no player or tag can be.
    body.push(`<text transform="translate(${num(left - 12)} ${num(netY - 8)}) rotate(-90)" font-size="8" fill="${theme.muted}" pointer-events="none" data-net-label="true">${escapeXml(fitText(labels.net, 60, 8))}</text>`);
  }
  if (showPairs) {
    for (const pair of phase.pairs) body.push(pairMarkup(pair, placed, labels, theme, netY));
  }
  for (const team of ['B', 'A'] as const) {
    body.push(`<g data-side="${team}" data-action="${phase.sides[team].action}" data-scheme="${phase.sides[team].scheme?.kind ?? 'none'}">${placed[team].map((player) => playerMarkup(player, theme, showPairs && isPaired(player))).join('')}</g>`);
  }
  return { width, height, body: body.join('') };
}

/** The court of one phase as a standalone SVG string. */
export function renderCourtSvg(input: CourtSvgInput): string {
  const theme = matchupSvgTheme(input.theme);
  return fragmentToSvg(buildCourtFragment(input), theme, `data-matchup-court="true" data-orientation="${input.orientation === 'horizontal' ? 'horizontal' : 'vertical'}" data-phase="${input.phase.index}" role="img"`);
}

export interface SuccessIndicatorInput {
  outcome: PhaseOutcome;
  /** The intensity of the outcome (phase.level): the badge takes the same fill as the wheel. Default: the first step of the outcome. */
  level?: OutcomeLevel;
  /** The success value, already formatted ("72,5"). */
  value: string;
  /** The word of the outcome ("Positive"). */
  outcomeLabel: string;
  /** Reliability of the value: the level fills one, two or three marks; the label is written beside them. */
  reliability?: { level: Reliability; label?: string };
  width?: number;
  theme?: Partial<MatchupSvgTheme> | null;
}

const RELIABILITY_MARKS: Readonly<Record<Reliability, number>> = { low: 1, medium: 2, high: 3 };

/** The success indicator as a fragment: a badge "72,5 - Positive" with the reliability marks, filled as the half of the wheel. */
export function buildSuccessIndicatorFragment(input: SuccessIndicatorInput): SvgFragment {
  const theme = matchupSvgTheme(input.theme);
  const style = outcomeLevelStyle(input.level && input.level.tone === input.outcome ? input.level : { tone: input.outcome }, theme.paper);
  const width = input.width && input.width > 80 ? input.width : 260;
  const height = input.reliability ? 52 : 36;
  const body: string[] = [
    `<rect data-outcome="${input.outcome}" x="1" y="1" width="${num(width - 2)}" height="${num(height - 2)}" rx="8" fill="${style.fill}" stroke="${style.edge}" stroke-width="1.5"${style.dashed ? ' stroke-dasharray="5 3"' : ''}/>`,
    textEl(14, 23.5, fitText(`${input.value} - ${input.outcomeLabel}`, width - 28, 15, true), { size: 15, fill: style.ink, bold: true, attrs: 'data-indicator-value="true"' }),
  ];
  if (input.reliability) {
    const filled = RELIABILITY_MARKS[input.reliability.level] ?? 1;
    for (let index = 0; index < 3; index += 1) {
      body.push(`<rect data-reliability-mark="${index < filled ? 'on' : 'off'}" x="${num(14 + index * 9)}" y="${num(42 - (index + 1) * 3)}" width="6" height="${(index + 1) * 3}" fill="${index < filled ? style.ink : 'none'}" stroke="${style.ink}" stroke-width="0.8"/>`);
    }
    if (input.reliability.label) {
      body.push(textEl(46, 42, fitText(input.reliability.label, width - 54, 10), { size: 10, fill: style.ink, attrs: `data-reliability="${input.reliability.level}"` }));
    }
  }
  return { width, height, body: body.join('') };
}

/** The success indicator of a phase as a standalone SVG string. */
export function renderSuccessIndicatorSvg(input: SuccessIndicatorInput): string {
  const theme = matchupSvgTheme(input.theme);
  return fragmentToSvg(buildSuccessIndicatorFragment(input), theme, 'data-matchup-indicator="true" role="img"');
}
