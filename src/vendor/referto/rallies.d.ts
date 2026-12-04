import type { RefertoRally, RefertoSet, RefertoTeam } from './parser-api';

export function setRallies(set: RefertoSet): { servesFirst: RefertoTeam; rallies: RefertoRally[]; complete: boolean };
