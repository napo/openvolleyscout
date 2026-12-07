// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The Systems of the app (reception and defence blocks of the Systems page) as the SchemeProvider
// the matchup module reads: for a setter position, the six dots of the scheme and the role group
// of each court position.
//
// Nothing is drawn or re-computed here: the dots are the positions stored in the block, with their
// coordinates unchanged (half-court percentages: x from zone 4 to zone 2, y from the net to the
// end line), each one tagged with the court position its role holds in that rotation
// (getRoleCourtPositions) and with the role label of the Systems page (getRoleLabel).
//
// Which scheme a side gets is decided by the module (incastro.ts): the receiving side asks for
// 'reception', the serving side for 'defense'. A team that serves is defending a break point, so
// the defence dots are those of the "break_point" context of the block.
//
// Pure module: no stores, no browser APIs. The caller reads the blocks from the stores of the app.
import type { CourtPosition } from '@src/domain/common/enums';
import { DEFAULT_DEFENSE_SYSTEM_BLOCK } from '@src/config/systems/defense-defaults';
import { DEFAULT_RECEPTION_SYSTEM_BLOCK } from '@src/config/systems/reception-defaults';
import { ROLE_ORDER_SEQUENCES, generateDefenseRotation, generateReceptionRotation, getRoleCourtPositions } from '@src/domain/systems/formations';
import { getRoleLabel, type RoleLabelLocale } from '@src/domain/systems/role-labels';
import {
  PlayerRole,
  type DefenseContext,
  type DefenseSystemBlock,
  type ReceptionSystemBlock,
  type SetterRotation,
} from '@src/domain/systems/types';
import type { CourtPos, RoleGroup, SchemeDot, SchemeKind, SchemeProvider } from './types';

/** The defence context of the side that serves: it defends its own break point. */
export const MATCHUP_DEFENSE_CONTEXT: DefenseContext = 'break_point';

/** The two blocks of one team. `defense` is null when the team has no defence scheme to show. */
export interface MatchupTeamSchemes {
  reception: ReceptionSystemBlock;
  defense: DefenseSystemBlock | null;
}

export interface SchemeProviderInput extends MatchupTeamSchemes {
  /** Language of the role labels (S1, OH1, ...), as the Systems page shows them. English when omitted. */
  locale?: RoleLabelLocale;
}

const COURT_POSITIONS: readonly CourtPos[] = [1, 2, 3, 4, 5, 6];

const ROLE_GROUP_OF: Readonly<Record<PlayerRole, RoleGroup>> = {
  [PlayerRole.SETTER]: 'setter',
  [PlayerRole.OPPOSITE]: 'opposite',
  [PlayerRole.OUTSIDE_HITTER_1]: 'outside',
  [PlayerRole.OUTSIDE_HITTER_2]: 'outside',
  [PlayerRole.MIDDLE_BLOCKER_1]: 'middle',
  [PlayerRole.MIDDLE_BLOCKER_2]: 'middle',
  [PlayerRole.LIBERO]: 'libero',
};

const isSetterPosition = (value: number): value is CourtPos => COURT_POSITIONS.includes(value as CourtPos);

/**
 * The court position of each role when the setter is in `setterPosition`, or null when the role
 * sequence cannot say it: it must name six different roles and start with the setter (the app
 * reads a sequence from the setter towards the next server, see domain/systems/formations).
 * A sequence that fails this would put the setter away from the rotation it is asked for.
 */
function courtPositionsOf(
  roleSequence: readonly PlayerRole[],
  setterPosition: CourtPos,
): Map<PlayerRole, CourtPosition> | null {
  const roles = roleSequence.slice(0, 6);
  if (roles.length < 6 || new Set(roles).size < 6 || roles[0] !== PlayerRole.SETTER) return null;
  if (roles.some((role) => ROLE_GROUP_OF[role] === undefined)) return null;
  return getRoleCourtPositions(roles, setterPosition as SetterRotation);
}

interface StoredPosition {
  role: PlayerRole;
  x: number;
  y: number;
}

/**
 * One dot for each role of the sequence. A role the stored rotation does not hold (or a rotation
 * the block does not hold at all) takes its dot from the formation the app generates for new
 * systems; a role with no dot anywhere is left out. Roles outside the sequence are not drawn (in
 * the Systems editors the back-row middle stands for the libero).
 */
function dotsOf(
  stored: readonly StoredPosition[] | undefined,
  generate: () => readonly StoredPosition[],
  courtPositions: ReadonlyMap<PlayerRole, CourtPosition>,
  locale: RoleLabelLocale,
): SchemeDot[] | null {
  let generated: readonly StoredPosition[] | null | undefined;
  const generatedOnce = (): readonly StoredPosition[] | null => {
    if (generated === undefined) {
      try {
        generated = generate();
      } catch {
        // generateReceptionRotation throws when no legal formation exists for the sequence.
        generated = null;
      }
    }
    return generated;
  };
  const dots: SchemeDot[] = [];
  for (const [role, courtPosition] of courtPositions) {
    const position = stored?.find((entry) => entry.role === role) ?? generatedOnce()?.find((entry) => entry.role === role);
    if (!position || !Number.isFinite(position.x) || !Number.isFinite(position.y)) continue;
    dots.push({ courtPosition: courtPosition as CourtPos, x: position.x, y: position.y, roleLabel: getRoleLabel(role, locale) });
  }
  dots.sort((a, b) => a.courtPosition - b.courtPosition);
  return dots.length > 0 ? dots : null;
}

/**
 * The SchemeProvider of one team from its Systems blocks.
 *
 * - dots('reception', p): the reception formation of the block with the setter in p.
 * - dots('defense', p): the "break_point" defence of the block with the setter in p; null when
 *   the team has no defence block.
 * - roleByPosition(p): the role group of each court position, from the role sequence of the
 *   reception block (the sequence the team lines up with: P-S-C or P-C-S).
 *
 * Each scheme reads the role sequence of its own block, the one it was drawn with. The dots are
 * in court-position order (1..6) and the answers are cached: the same array comes back for the
 * same question, so the provider can be a dependency of a memoized view.
 */
export function buildSchemeProvider(input: SchemeProviderInput): SchemeProvider {
  const locale = input.locale ?? 'en';
  const dotsCache = new Map<string, ReadonlyArray<SchemeDot> | null>();
  const rolesCache = new Map<CourtPos, Readonly<Record<CourtPos, RoleGroup>> | null>();

  const computeDots = (kind: SchemeKind, setterPosition: CourtPos): SchemeDot[] | null => {
    if (kind === 'reception') {
      const block = input.reception;
      const courtPositions = courtPositionsOf(block.roleSequence, setterPosition);
      if (!courtPositions) return null;
      return dotsOf(
        block.rotations.find((entry) => entry.rotation === setterPosition)?.positions,
        () => generateReceptionRotation(block.roleSequence.slice(0, 6), setterPosition as SetterRotation),
        courtPositions,
        locale,
      );
    }
    const block = input.defense;
    if (!block) return null;
    const courtPositions = courtPositionsOf(block.roleSequence, setterPosition);
    if (!courtPositions) return null;
    return dotsOf(
      block.contexts?.[MATCHUP_DEFENSE_CONTEXT]?.find((entry) => entry.rotation === setterPosition)?.positions,
      () => generateDefenseRotation(block.roleSequence.slice(0, 6), setterPosition as SetterRotation, MATCHUP_DEFENSE_CONTEXT),
      courtPositions,
      locale,
    );
  };

  return {
    dots(kind, setterPosition) {
      if (!isSetterPosition(setterPosition) || (kind !== 'reception' && kind !== 'defense')) return null;
      const key = `${kind}:${setterPosition}`;
      if (!dotsCache.has(key)) dotsCache.set(key, computeDots(kind, setterPosition));
      return dotsCache.get(key) ?? null;
    },
    roleByPosition(setterPosition) {
      if (!isSetterPosition(setterPosition)) return null;
      if (!rolesCache.has(setterPosition)) {
        const courtPositions = courtPositionsOf(input.reception.roleSequence, setterPosition);
        let roles: Record<CourtPos, RoleGroup> | null = null;
        if (courtPositions) {
          const byPosition = new Map<CourtPosition, RoleGroup>();
          for (const [role, courtPosition] of courtPositions) byPosition.set(courtPosition, ROLE_GROUP_OF[role]);
          if (byPosition.size === 6) {
            roles = {
              1: byPosition.get(1)!, 2: byPosition.get(2)!, 3: byPosition.get(3)!,
              4: byPosition.get(4)!, 5: byPosition.get(5)!, 6: byPosition.get(6)!,
            };
          }
        }
        rolesCache.set(setterPosition, roles);
      }
      return rolesCache.get(setterPosition) ?? null;
    },
  };
}

/**
 * The blocks of a team, picked like the rest of the app does: the system assigned to the archived
 * team (findReceptionSystemForTeam / findDefenseSystemForTeam of features/systems/model, same
 * rule, written here so that this module does not load the stores), else the base system.
 */
export function matchupSchemesForTeam(input: {
  receptionBlocks: readonly ReceptionSystemBlock[];
  defenseBlocks: readonly DefenseSystemBlock[];
  /** Id of the team in the archive; with no id the base systems are used. */
  archivedTeamId?: string | null;
}): MatchupTeamSchemes {
  const teamId = input.archivedTeamId || undefined;
  return {
    reception: (teamId ? input.receptionBlocks.find((block) => block.teamId === teamId) : undefined) ?? DEFAULT_RECEPTION_SYSTEM_BLOCK,
    defense: (teamId ? input.defenseBlocks.find((block) => block.teamId === teamId) : undefined) ?? DEFAULT_DEFENSE_SYSTEM_BLOCK,
  };
}

/** The roles really seen on court in one rotation of a team: the role of the athlete of each court position, when known. */
export interface ObservedRotationRoles {
  setterPosition: CourtPos;
  roles: Partial<Record<CourtPos, RoleGroup | null>>;
}

/**
 * How well a role sequence tells the roles seen on court: positions where the system and the
 * athlete have the same role group, and positions where they differ. Liberos and unknown roles
 * are not counted (the libero stands in for a back-row athlete of any role).
 */
export function roleOrderAgreement(
  roleSequence: readonly PlayerRole[],
  observed: readonly ObservedRotationRoles[],
): { agree: number; disagree: number } {
  let agree = 0;
  let disagree = 0;
  for (const rotation of observed) {
    if (!isSetterPosition(rotation.setterPosition)) continue;
    const courtPositions = courtPositionsOf(roleSequence, rotation.setterPosition);
    if (!courtPositions) continue;
    for (const [role, courtPosition] of courtPositions) {
      const seen = rotation.roles[courtPosition as CourtPos];
      if (!seen || seen === 'libero') continue;
      if (seen === ROLE_GROUP_OF[role]) agree += 1;
      else disagree += 1;
    }
  }
  return { agree, disagree };
}

const fits = (score: { agree: number; disagree: number }): boolean => score.disagree === 0 || score.disagree < score.agree;

/**
 * The blocks to draw a team with, checked against the roles really seen on court.
 *
 * A team with no system of its own gets the base blocks, whose role order is one of the two the
 * app knows (the outside hitter follows the setter, or the middle does). When the team lines up
 * the other way, the base dots would put its middle on the reception spot of an outside hitter
 * and label it so. So:
 *  - when the role order of the blocks tells the roles seen (or nothing is known), the blocks
 *    come back as they are;
 *  - otherwise the other role order is tried, with the formations the app generates for a new
 *    system of that order (the stored dots belong to the first order and are not reused);
 *  - when no order tells the roles seen, null: the team is drawn on the plain rotation grid.
 */
export function fitSchemesToObservedRoles(
  schemes: MatchupTeamSchemes,
  observed: readonly ObservedRotationRoles[],
): MatchupTeamSchemes | null {
  const current = roleOrderAgreement(schemes.reception.roleSequence, observed);
  if (fits(current)) return schemes;
  let best: { order: string; sequence: readonly PlayerRole[]; disagree: number } | null = null;
  for (const [order, sequence] of Object.entries(ROLE_ORDER_SEQUENCES)) {
    const score = roleOrderAgreement(sequence, observed);
    if (!fits(score) || score.disagree >= current.disagree) continue;
    if (best === null || score.disagree < best.disagree) best = { order, sequence, disagree: score.disagree };
  }
  if (!best) return null;
  const { order, sequence } = best;
  return {
    reception: { ...schemes.reception, id: `${schemes.reception.id}:${order}`, roleSequence: [...sequence], rotations: [] },
    defense: schemes.defense
      ? {
        ...schemes.defense,
        id: `${schemes.defense.id}:${order}`,
        roleSequence: [...sequence],
        contexts: { ...schemes.defense.contexts, [MATCHUP_DEFENSE_CONTEXT]: [] },
      }
      : null,
  };
}

/**
 * A short signature of the blocks of a team: it changes when the role sequence or a dot changes,
 * also when the id of the block stays the same (a system edited in the Systems page).
 */
export function matchupSchemesSignature(schemes: MatchupTeamSchemes | null | undefined): string {
  if (!schemes) return 'none';
  const reception = schemes.reception;
  const defense = schemes.defense;
  const content = JSON.stringify([
    reception.roleSequence,
    reception.rotations.map((entry) => [entry.rotation, entry.positions.map((position) => [position.role, position.x, position.y])]),
    defense
      ? [
        defense.roleSequence,
        (defense.contexts?.[MATCHUP_DEFENSE_CONTEXT] ?? []).map((entry) => [entry.rotation, entry.positions.map((position) => [position.role, position.x, position.y])]),
      ]
      : null,
  ]);
  // 32-bit FNV-1a: enough to tell two versions of a block apart, not a security hash.
  let hash = 0x811c9dc5;
  for (let index = 0; index < content.length; index += 1) {
    hash ^= content.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return `${reception.id}|${defense?.id ?? 'none'}|${(hash >>> 0).toString(36)}`;
}
