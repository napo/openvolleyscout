import type { RefertoMatch } from './parser-api';

/** Reads the text items of the first page of a FIPAV scoresheet (NEWBIT or SNUG); throws when it is not one. */
export function parseItems(items: unknown[], width: number, height: number, operatorList?: unknown, options?: { debug?: boolean; gender?: string }): RefertoMatch;
