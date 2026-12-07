// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { DEFAULT_DEFENSE_SYSTEM_BLOCK } from '@src/config/systems/defense-defaults';
import { DEFAULT_RECEPTION_SYSTEM_BLOCK } from '@src/config/systems/reception-defaults';
import {
  generateDefenseRotation,
  generateReceptionRotation,
  getRoleCourtPositions,
  ROLE_ORDER_SEQUENCES,
} from '@src/domain/systems/formations';
import { PlayerRole, type DefenseSystemBlock, type ReceptionSystemBlock, type SetterRotation } from '@src/domain/systems/types';
import { observedRolesOf } from './dataset';
import {
  buildSchemeProvider,
  fitSchemesToObservedRoles,
  MATCHUP_DEFENSE_CONTEXT,
  matchupSchemesForTeam,
  matchupSchemesSignature,
  roleOrderAgreement,
  type ObservedRotationRoles,
} from './scheme-provider';
import { fixtureTeam } from './svg/svg-fixtures';
import type { CourtPos, RoleGroup } from './types';

const SETTER_POSITIONS: readonly CourtPos[] = [1, 2, 3, 4, 5, 6];

const pcsReception = (): ReceptionSystemBlock => ({
  id: 'pcs-reception',
  name: 'P-C-S',
  roleSequence: [...ROLE_ORDER_SEQUENCES.PCS],
  rotations: SETTER_POSITIONS.map((rotation) => ({
    rotation,
    positions: generateReceptionRotation(ROLE_ORDER_SEQUENCES.PCS, rotation as SetterRotation),
  })),
});

/** A defence block whose two contexts hold different, recognizable coordinates. */
const markedDefense = (): DefenseSystemBlock => ({
  id: 'marked-defense',
  name: 'Marked',
  roleSequence: [...ROLE_ORDER_SEQUENCES.PSC],
  contexts: {
    break_point: SETTER_POSITIONS.map((rotation) => ({
      rotation,
      positions: ROLE_ORDER_SEQUENCES.PSC.map((role, index) => ({ role, dataVolleyZone: '6b', x: 10 + index, y: 20 + rotation })),
    })),
    side_out: SETTER_POSITIONS.map((rotation) => ({
      rotation,
      positions: ROLE_ORDER_SEQUENCES.PSC.map((role, index) => ({ role, dataVolleyZone: '6b', x: 60 + index, y: 70 + rotation })),
    })),
  },
});

describe('buildSchemeProvider: dots', () => {
  const provider = buildSchemeProvider({ reception: DEFAULT_RECEPTION_SYSTEM_BLOCK, defense: DEFAULT_DEFENSE_SYSTEM_BLOCK, locale: 'it' });

  it('gives the six dots of the base reception for every setter position, coordinates unchanged', () => {
    for (const setterPosition of SETTER_POSITIONS) {
      const dots = provider.dots('reception', setterPosition);
      expect(dots).toHaveLength(6);
      expect(dots!.map((dot) => dot.courtPosition)).toEqual([1, 2, 3, 4, 5, 6]);
      const stored = DEFAULT_RECEPTION_SYSTEM_BLOCK.rotations.find((entry) => entry.rotation === setterPosition)!.positions;
      const courtPositions = getRoleCourtPositions(DEFAULT_RECEPTION_SYSTEM_BLOCK.roleSequence, setterPosition as SetterRotation);
      for (const position of stored) {
        const dot = dots!.find((entry) => entry.courtPosition === courtPositions.get(position.role));
        expect(dot).toMatchObject({ x: position.x, y: position.y });
      }
      // The setter's dot is at the setter position of the rotation.
      expect(dots!.find((dot) => dot.courtPosition === setterPosition)!.roleLabel).toBe('P');
    }
  });

  it('labels each dot with the role of the base system (P-S-C), in the language asked for', () => {
    // Setter in 1: outside hitter in 2, middle in 3, opposite in 4, outside hitter in 5, middle in 6.
    expect(provider.dots('reception', 1)!.map((dot) => dot.roleLabel)).toEqual(['P', 'S1', 'C2', 'O', 'S2', 'C1']);
    // Setter in 6: everybody one place on (2 -> 1, 3 -> 2, ...).
    expect(provider.dots('reception', 6)!.map((dot) => dot.roleLabel)).toEqual(['S1', 'C2', 'O', 'S2', 'C1', 'P']);
    expect(provider.dots('defense', 1)!.map((dot) => dot.roleLabel)).toEqual(['P', 'S1', 'C2', 'O', 'S2', 'C1']);
    const english = buildSchemeProvider({ reception: DEFAULT_RECEPTION_SYSTEM_BLOCK, defense: null });
    expect(english.dots('reception', 1)!.map((dot) => dot.roleLabel)).toEqual(['S', 'OH1', 'M2', 'O', 'OH2', 'M1']);
  });

  it('reads the defence of the serving side from the break-point context of the block', () => {
    expect(MATCHUP_DEFENSE_CONTEXT).toBe('break_point');
    const marked = buildSchemeProvider({ reception: DEFAULT_RECEPTION_SYSTEM_BLOCK, defense: markedDefense() });
    for (const setterPosition of SETTER_POSITIONS) {
      const dots = marked.dots('defense', setterPosition)!;
      expect(dots).toHaveLength(6);
      // y = 20 + rotation only in the break_point context (70 + rotation in side_out).
      expect(dots.every((dot) => dot.y === 20 + setterPosition)).toBe(true);
      // x = 10 + index of the role in the sequence: the setter (index 0) is at the setter position.
      expect(dots.find((dot) => dot.courtPosition === setterPosition)!.x).toBe(10);
    }
    // The base block too: same dots as its break_point rotation.
    const base = provider.dots('defense', 4)!;
    const stored = DEFAULT_DEFENSE_SYSTEM_BLOCK.contexts.break_point.find((entry) => entry.rotation === 4)!.positions;
    const courtPositions = getRoleCourtPositions(DEFAULT_DEFENSE_SYSTEM_BLOCK.roleSequence, 4);
    for (const position of stored) {
      expect(base.find((dot) => dot.courtPosition === courtPositions.get(position.role))).toMatchObject({ x: position.x, y: position.y });
    }
  });

  it('gives no defence dots for a team with no defence block, and still its reception', () => {
    const noDefense = buildSchemeProvider({ reception: DEFAULT_RECEPTION_SYSTEM_BLOCK, defense: null });
    for (const setterPosition of SETTER_POSITIONS) expect(noDefense.dots('defense', setterPosition)).toBeNull();
    expect(noDefense.dots('reception', 3)).toHaveLength(6);
  });

  it('fills a rotation the block does not hold with the formation the app generates', () => {
    const partial: ReceptionSystemBlock = {
      ...DEFAULT_RECEPTION_SYSTEM_BLOCK,
      rotations: DEFAULT_RECEPTION_SYSTEM_BLOCK.rotations.filter((entry) => entry.rotation !== 5),
    };
    const defense: DefenseSystemBlock = {
      ...DEFAULT_DEFENSE_SYSTEM_BLOCK,
      contexts: { ...DEFAULT_DEFENSE_SYSTEM_BLOCK.contexts, break_point: DEFAULT_DEFENSE_SYSTEM_BLOCK.contexts.break_point.filter((entry) => entry.rotation !== 2) },
    };
    const filled = buildSchemeProvider({ reception: partial, defense });

    const generated = generateReceptionRotation(partial.roleSequence, 5);
    const courtPositions = getRoleCourtPositions(partial.roleSequence, 5);
    const dots = filled.dots('reception', 5)!;
    expect(dots).toHaveLength(6);
    for (const position of generated) {
      expect(dots.find((dot) => dot.courtPosition === courtPositions.get(position.role))).toMatchObject({ x: position.x, y: position.y });
    }

    const generatedDefense = generateDefenseRotation(defense.roleSequence, 2, 'break_point');
    const defensePositions = getRoleCourtPositions(defense.roleSequence, 2);
    const defenseDots = filled.dots('defense', 2)!;
    expect(defenseDots).toHaveLength(6);
    for (const position of generatedDefense) {
      expect(defenseDots.find((dot) => dot.courtPosition === defensePositions.get(position.role))).toMatchObject({ x: position.x, y: position.y });
    }
    // A stored rotation is never replaced.
    expect(filled.dots('reception', 1)).toEqual(buildSchemeProvider({ reception: DEFAULT_RECEPTION_SYSTEM_BLOCK, defense: null }).dots('reception', 1));
  });

  it('fills a role missing from a stored rotation, and ignores roles outside the sequence', () => {
    const rotationOne = DEFAULT_RECEPTION_SYSTEM_BLOCK.rotations.find((entry) => entry.rotation === 1)!;
    const block: ReceptionSystemBlock = {
      ...DEFAULT_RECEPTION_SYSTEM_BLOCK,
      rotations: [{
        rotation: 1,
        positions: [
          ...rotationOne.positions.filter((position) => position.role !== PlayerRole.OPPOSITE),
          { role: PlayerRole.LIBERO, dataVolleyZone: '6', x: 1, y: 99 },
        ],
      }],
    };
    const dots = buildSchemeProvider({ reception: block, defense: null }).dots('reception', 1)!;
    expect(dots).toHaveLength(6);
    expect(dots.some((dot) => dot.x === 1 && dot.y === 99)).toBe(false);
    const generatedOpposite = generateReceptionRotation(block.roleSequence, 1).find((position) => position.role === PlayerRole.OPPOSITE)!;
    // P-S-C with the setter in 1: the opposite is in 4.
    expect(dots[3]).toMatchObject({ courtPosition: 4, roleLabel: 'O', x: generatedOpposite.x, y: generatedOpposite.y });
  });

  it('answers null for a role sequence that cannot place the setter, and for a position that is not 1..6', () => {
    const noSetterFirst: ReceptionSystemBlock = {
      ...DEFAULT_RECEPTION_SYSTEM_BLOCK,
      roleSequence: [PlayerRole.OPPOSITE, PlayerRole.SETTER, PlayerRole.OUTSIDE_HITTER_1, PlayerRole.MIDDLE_BLOCKER_1, PlayerRole.OUTSIDE_HITTER_2, PlayerRole.MIDDLE_BLOCKER_2],
    };
    const short: ReceptionSystemBlock = { ...DEFAULT_RECEPTION_SYSTEM_BLOCK, roleSequence: [PlayerRole.SETTER, PlayerRole.OPPOSITE] };
    const repeated: ReceptionSystemBlock = {
      ...DEFAULT_RECEPTION_SYSTEM_BLOCK,
      roleSequence: [PlayerRole.SETTER, PlayerRole.OUTSIDE_HITTER_1, PlayerRole.OUTSIDE_HITTER_1, PlayerRole.OPPOSITE, PlayerRole.OUTSIDE_HITTER_2, PlayerRole.MIDDLE_BLOCKER_1],
    };
    for (const reception of [noSetterFirst, short, repeated]) {
      const broken = buildSchemeProvider({ reception, defense: { ...DEFAULT_DEFENSE_SYSTEM_BLOCK, roleSequence: reception.roleSequence } });
      expect(broken.dots('reception', 1)).toBeNull();
      expect(broken.dots('defense', 1)).toBeNull();
      expect(broken.roleByPosition!(1)).toBeNull();
    }
    expect(provider.dots('reception', 0 as CourtPos)).toBeNull();
    expect(provider.dots('defense', 7 as CourtPos)).toBeNull();
    expect(provider.roleByPosition!(9 as CourtPos)).toBeNull();
  });

  it('gives the same array for the same question', () => {
    expect(provider.dots('reception', 2)).toBe(provider.dots('reception', 2));
    expect(provider.dots('defense', 2)).toBe(provider.dots('defense', 2));
    expect(provider.roleByPosition!(2)).toBe(provider.roleByPosition!(2));
  });
});

describe('buildSchemeProvider: roleByPosition', () => {
  it('maps the court positions to role groups with the base role order (P-S-C)', () => {
    const provider = buildSchemeProvider({ reception: DEFAULT_RECEPTION_SYSTEM_BLOCK, defense: null });
    expect(provider.roleByPosition!(1)).toEqual({ 1: 'setter', 2: 'outside', 3: 'middle', 4: 'opposite', 5: 'outside', 6: 'middle' });
    expect(provider.roleByPosition!(6)).toEqual({ 6: 'setter', 1: 'outside', 2: 'middle', 3: 'opposite', 4: 'outside', 5: 'middle' });
    // Setter in the front row (position 4): opposite in 1, the players in 3 and 2 are a middle and an outside hitter.
    expect(provider.roleByPosition!(4)).toEqual({ 4: 'setter', 5: 'outside', 6: 'middle', 1: 'opposite', 2: 'outside', 3: 'middle' });
  });

  it('changes with a system of the other role order (P-C-S)', () => {
    const psc = buildSchemeProvider({ reception: DEFAULT_RECEPTION_SYSTEM_BLOCK, defense: null });
    const pcs = buildSchemeProvider({ reception: pcsReception(), defense: null });
    expect(pcs.roleByPosition!(1)).toEqual({ 1: 'setter', 2: 'middle', 3: 'outside', 4: 'opposite', 5: 'middle', 6: 'outside' });
    for (const setterPosition of SETTER_POSITIONS) {
      const a = psc.roleByPosition!(setterPosition)!;
      const b = pcs.roleByPosition!(setterPosition)!;
      // Setter and opposite stay, middles and outside hitters swap.
      for (const position of SETTER_POSITIONS) {
        if (a[position] === 'setter' || a[position] === 'opposite') expect(b[position]).toBe(a[position]);
        else expect(b[position]).toBe(a[position] === 'middle' ? 'outside' : 'middle');
      }
    }
    // The dots follow the sequence of the block too: with the setter in 1 the middle is in 2.
    expect(pcs.dots('reception', 1)!.map((dot) => dot.roleLabel)).toEqual(['S', 'M1', 'OH1', 'O', 'M2', 'OH2']);
  });

  it('reads the roles from the reception block and each scheme from its own block', () => {
    const provider = buildSchemeProvider({
      reception: pcsReception(),
      defense: markedDefense(), // P-S-C
    });
    expect(provider.roleByPosition!(1)![2]).toBe('middle');
    expect(provider.dots('defense', 1)!.map((dot) => dot.roleLabel)).toEqual(['S', 'OH1', 'M2', 'O', 'OH2', 'M1']);
  });
});

describe('matchupSchemesForTeam', () => {
  const teamReception: ReceptionSystemBlock = { ...pcsReception(), id: 'team-reception', teamId: 'team-7' };
  const teamDefense: DefenseSystemBlock = { ...markedDefense(), id: 'team-defense', teamId: 'team-7' };
  const blocks = {
    receptionBlocks: [DEFAULT_RECEPTION_SYSTEM_BLOCK, teamReception],
    defenseBlocks: [DEFAULT_DEFENSE_SYSTEM_BLOCK, teamDefense],
  };

  it('picks the systems assigned to the team', () => {
    expect(matchupSchemesForTeam({ ...blocks, archivedTeamId: 'team-7' })).toEqual({ reception: teamReception, defense: teamDefense });
  });

  it('falls back to the base systems for a team with none, or with no archive id', () => {
    const base = { reception: DEFAULT_RECEPTION_SYSTEM_BLOCK, defense: DEFAULT_DEFENSE_SYSTEM_BLOCK };
    expect(matchupSchemesForTeam({ ...blocks, archivedTeamId: 'team-8' })).toEqual(base);
    expect(matchupSchemesForTeam({ ...blocks, archivedTeamId: undefined })).toEqual(base);
    expect(matchupSchemesForTeam({ ...blocks, archivedTeamId: null })).toEqual(base);
    // Only one of the two assigned: the other is the base one.
    expect(matchupSchemesForTeam({ receptionBlocks: blocks.receptionBlocks, defenseBlocks: [], archivedTeamId: 'team-7' }))
      .toEqual({ reception: teamReception, defense: DEFAULT_DEFENSE_SYSTEM_BLOCK });
  });
});

describe('matchupSchemesSignature', () => {
  const schemes = { reception: DEFAULT_RECEPTION_SYSTEM_BLOCK, defense: DEFAULT_DEFENSE_SYSTEM_BLOCK };

  it('is the same for the same content and changes when a dot or the role order changes under the same id', () => {
    const copy = structuredClone(schemes);
    expect(matchupSchemesSignature(copy)).toBe(matchupSchemesSignature(schemes));

    const movedDot = structuredClone(schemes);
    movedDot.reception.rotations[0].positions[0].x += 1;
    expect(matchupSchemesSignature(movedDot)).not.toBe(matchupSchemesSignature(schemes));

    const movedDefender = structuredClone(schemes);
    movedDefender.defense.contexts.break_point[3].positions[2].y += 1;
    expect(matchupSchemesSignature(movedDefender)).not.toBe(matchupSchemesSignature(schemes));

    const otherOrder = { ...schemes, reception: { ...schemes.reception, roleSequence: [...ROLE_ORDER_SEQUENCES.PCS] } };
    expect(matchupSchemesSignature(otherOrder)).not.toBe(matchupSchemesSignature(schemes));

    expect(matchupSchemesSignature({ ...schemes, defense: null })).not.toBe(matchupSchemesSignature(schemes));
    expect(matchupSchemesSignature(null)).toBe('none');
    expect(matchupSchemesSignature(undefined)).toBe('none');
  });
});

describe('fitSchemesToObservedRoles: a team that lines up in the other role order', () => {
  const GROUP: Record<PlayerRole, RoleGroup> = {
    [PlayerRole.SETTER]: 'setter',
    [PlayerRole.OPPOSITE]: 'opposite',
    [PlayerRole.OUTSIDE_HITTER_1]: 'outside',
    [PlayerRole.OUTSIDE_HITTER_2]: 'outside',
    [PlayerRole.MIDDLE_BLOCKER_1]: 'middle',
    [PlayerRole.MIDDLE_BLOCKER_2]: 'middle',
    [PlayerRole.LIBERO]: 'libero',
  };
  /** What is seen on court when a team lines up in this order; the back-row middle is replaced by the libero. */
  const observedOf = (sequence: readonly PlayerRole[], withLibero = true): ObservedRotationRoles[] => SETTER_POSITIONS.map((setterPosition) => {
    const roles: ObservedRotationRoles['roles'] = {};
    for (const [role, courtPosition] of getRoleCourtPositions(sequence, setterPosition as SetterRotation)) {
      const backRow = courtPosition === 1 || courtPosition === 5 || courtPosition === 6;
      roles[courtPosition as CourtPos] = withLibero && backRow && GROUP[role] === 'middle' ? 'libero' : GROUP[role];
    }
    return { setterPosition, roles };
  });
  const base = { reception: DEFAULT_RECEPTION_SYSTEM_BLOCK, defense: DEFAULT_DEFENSE_SYSTEM_BLOCK };
  const baseOrder = DEFAULT_RECEPTION_SYSTEM_BLOCK.roleSequence[1] === PlayerRole.OUTSIDE_HITTER_1 ? 'PSC' : 'PCS';
  const otherOrder = baseOrder === 'PSC' ? 'PCS' : 'PSC';

  it('counts where the system and the athletes agree, leaving the libero out', () => {
    const same = roleOrderAgreement(ROLE_ORDER_SEQUENCES.PSC, observedOf(ROLE_ORDER_SEQUENCES.PSC));
    expect(same.disagree).toBe(0);
    // Six rotations, six athletes, one of them the libero in three rotations out of six for each middle.
    expect(same.agree).toBe(30);
    const other = roleOrderAgreement(ROLE_ORDER_SEQUENCES.PSC, observedOf(ROLE_ORDER_SEQUENCES.PCS));
    // Only the setter and the opposite are where the system says.
    expect(other.agree).toBe(12);
    expect(other.disagree).toBe(18);
    expect(roleOrderAgreement(ROLE_ORDER_SEQUENCES.PSC, [])).toEqual({ agree: 0, disagree: 0 });
  });

  it('keeps the blocks of a team that lines up as they say, or of which nothing is known', () => {
    expect(fitSchemesToObservedRoles(base, observedOf(ROLE_ORDER_SEQUENCES[baseOrder]))).toBe(base);
    expect(fitSchemesToObservedRoles(base, [])).toBe(base);
    expect(fitSchemesToObservedRoles(base, [{ setterPosition: 1, roles: { 1: null, 2: 'libero' } }])).toBe(base);
    // One substitution out of role does not change the picture.
    const oneOff = observedOf(ROLE_ORDER_SEQUENCES[baseOrder]);
    oneOff[0] = { ...oneOff[0], roles: { ...oneOff[0].roles, 4: 'opposite' } };
    expect(fitSchemesToObservedRoles(base, oneOff)).toBe(base);
  });

  it('draws a team of the other order with the formations of that order: every athlete on the spot of the own role', () => {
    const observed = observedOf(ROLE_ORDER_SEQUENCES[otherOrder]);
    const fitted = fitSchemesToObservedRoles(base, observed)!;
    expect(fitted).not.toBeNull();
    expect(fitted.reception.roleSequence).toEqual(ROLE_ORDER_SEQUENCES[otherOrder]);
    expect(fitted.defense?.roleSequence).toEqual(ROLE_ORDER_SEQUENCES[otherOrder]);
    // The stored blocks are not changed.
    expect(base.reception).toBe(DEFAULT_RECEPTION_SYSTEM_BLOCK);
    expect(DEFAULT_RECEPTION_SYSTEM_BLOCK.rotations.length).toBe(6);
    expect(matchupSchemesSignature(fitted)).not.toBe(matchupSchemesSignature(base));

    const before = buildSchemeProvider({ ...base, locale: 'en' });
    const after = buildSchemeProvider({ ...fitted, locale: 'en' });
    let wrongBefore = 0;
    for (const rotation of observed) {
      const roles = after.roleByPosition!(rotation.setterPosition)!;
      const baseRoles = before.roleByPosition!(rotation.setterPosition)!;
      for (const courtPosition of SETTER_POSITIONS) {
        const seen = rotation.roles[courtPosition];
        if (!seen || seen === 'libero') continue;
        expect(roles[courtPosition]).toBe(seen);
        if (baseRoles[courtPosition] !== seen) wrongBefore += 1;
      }
      for (const kind of ['reception', 'defense'] as const) {
        const dots = after.dots(kind, rotation.setterPosition)!;
        expect(dots).toHaveLength(6);
        const generated = kind === 'reception'
          ? generateReceptionRotation(ROLE_ORDER_SEQUENCES[otherOrder], rotation.setterPosition as SetterRotation)
          : generateDefenseRotation(ROLE_ORDER_SEQUENCES[otherOrder], rotation.setterPosition as SetterRotation, MATCHUP_DEFENSE_CONTEXT);
        const courtPositions = getRoleCourtPositions(ROLE_ORDER_SEQUENCES[otherOrder], rotation.setterPosition as SetterRotation);
        for (const position of generated) {
          const dot = dots.find((entry) => entry.courtPosition === courtPositions.get(position.role))!;
          expect([dot.x, dot.y]).toEqual([position.x, position.y]);
        }
      }
    }
    // Without the fix the base blocks put most hitters and middles on the wrong spot.
    expect(wrongBefore).toBeGreaterThan(10);
  });

  it('a team no order can tell is drawn on the plain grid', () => {
    const scrambled: ObservedRotationRoles[] = SETTER_POSITIONS.map((setterPosition) => ({
      setterPosition,
      roles: { 1: 'middle', 2: 'middle', 3: 'opposite', 4: 'setter', 5: 'outside', 6: 'outside' },
    }));
    expect(fitSchemesToObservedRoles(base, scrambled)).toBeNull();
    expect(fitSchemesToObservedRoles({ reception: DEFAULT_RECEPTION_SYSTEM_BLOCK, defense: null }, observedOf(ROLE_ORDER_SEQUENCES[otherOrder]))?.defense).toBeNull();
  });

  it('reads the roles seen on court from the usual lineups of a profile', () => {
    const profile = fixtureTeam({ prefix: 'a' });
    const observed = observedRolesOf(profile);
    expect(observed).toHaveLength(6);
    expect(observed.map((rotation) => rotation.setterPosition)).toEqual([1, 6, 5, 4, 3, 2]);
    for (const rotation of observed) {
      expect(rotation.roles[rotation.setterPosition]).toBe('setter');
      expect(Object.values(rotation.roles).filter(Boolean)).toHaveLength(6);
    }
    // Whatever order the fixture lines up in, the blocks that come back tell its roles.
    const fitted = fitSchemesToObservedRoles(base, observed);
    expect(fitted).not.toBeNull();
    expect(roleOrderAgreement(fitted!.reception.roleSequence, observed).disagree).toBe(0);
  });
});
