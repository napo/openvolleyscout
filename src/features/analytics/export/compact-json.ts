// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * A shorter, lossless way to write the data of a shared link. JSON repeats the name of
 * every field for every athlete and writes 8 / 21 as 0.38095238095238093, and
 * digits like those do not compress. Here:
 *
 * - the field names of each kind of object are written once, in a table of shapes;
 * - a list of objects of the same shape is written by column, so equal values are side by side;
 * - a column with one value is written once;
 * - a number that is exactly a fraction of small integers is written as that fraction.
 *
 * Every node that is not a plain value is an array that starts with its tag. The tags are part of
 * the link format: never change their meaning, add new ones.
 */
const LIST = 0;
const OBJECT = 1;
const TABLE = 2;
const FRACTION = 3;
const REPEAT = 4;

const MAX_DENOMINATOR = 999;
/** Values written back at most: a crafted link must not fill the memory of the reader. */
const MAX_VALUES = 3_000_000;

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

function fractionOf(value: number): [number, number] | null {
  for (let denominator = 2; denominator <= MAX_DENOMINATOR; denominator += 1) {
    const numerator = Math.round(value * denominator);
    if (numerator / denominator === value) return [numerator, denominator];
  }
  return null;
}

const isRecord = (value: unknown): value is Record<string, Json> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** `[shapes, data]`; the value must come from JSON (no undefined, dates or the like). */
export function packJson(value: Json): Json {
  const shapes: string[][] = [];
  const shapeIndex = new Map<string, number>();
  const shapeOf = (keys: string[]): number => {
    const id = JSON.stringify(keys);
    const known = shapeIndex.get(id);
    if (known !== undefined) return known;
    shapes.push(keys);
    shapeIndex.set(id, shapes.length - 1);
    return shapes.length - 1;
  };

  const packList = (items: Json[]): Json => {
    const first = items[0];
    if (items.length > 1 && !(typeof first === 'object' && first !== null) && items.every((item) => item === first)) {
      return [REPEAT, items.length, pack(first)];
    }
    if (items.length > 1 && isRecord(first)) {
      const keys = Object.keys(first);
      const id = JSON.stringify(keys);
      if (keys.length > 0 && items.every((item) => isRecord(item) && JSON.stringify(Object.keys(item)) === id)) {
        const rows = items as Array<Record<string, Json>>;
        return [TABLE, shapeOf(keys), ...keys.map((key) => packList(rows.map((row) => row[key])))];
      }
    }
    return [LIST, ...items.map(pack)];
  };

  const pack = (item: Json): Json => {
    if (typeof item === 'number' && !Number.isInteger(item)) {
      const fraction = fractionOf(item);
      return fraction ? [FRACTION, ...fraction] : item;
    }
    if (Array.isArray(item)) return packList(item);
    if (isRecord(item)) {
      const keys = Object.keys(item);
      return [OBJECT, shapeOf(keys), ...keys.map((key) => pack(item[key]))];
    }
    return item;
  };

  const data = pack(value);
  return [shapes, data];
}

/** Reads what `packJson` wrote; throws when it is malformed. */
export function unpackJson(packed: unknown): unknown {
  if (!Array.isArray(packed) || packed.length !== 2 || !Array.isArray(packed[0])) throw new Error('Malformed data');
  const shapes = packed[0] as unknown[];
  let values = 0;
  const count = (amount: number) => {
    values += amount;
    if (values > MAX_VALUES) throw new Error('Too much data');
  };
  const keysOf = (index: unknown): string[] => {
    const keys = typeof index === 'number' ? shapes[index] : undefined;
    if (!Array.isArray(keys) || !keys.every((key) => typeof key === 'string' && key !== '__proto__')) throw new Error('Malformed data');
    return keys as string[];
  };

  const unpack = (node: unknown): unknown => {
    count(1);
    if (!Array.isArray(node)) {
      if (typeof node === 'object' && node !== null) throw new Error('Malformed data');
      return node;
    }
    const [tag, head, ...rest] = node as unknown[];
    switch (tag) {
      case LIST:
        return node.slice(1).map(unpack);
      case OBJECT: {
        const keys = keysOf(head);
        if (keys.length !== rest.length) throw new Error('Malformed data');
        return Object.fromEntries(keys.map((key, index) => [key, unpack(rest[index])]));
      }
      case TABLE: {
        const keys = keysOf(head);
        if (keys.length === 0 || keys.length !== rest.length) throw new Error('Malformed data');
        const columns = rest.map(unpack);
        const length = Array.isArray(columns[0]) ? columns[0].length : -1;
        if (!columns.every((column) => Array.isArray(column) && column.length === length)) throw new Error('Malformed data');
        count(length * keys.length);
        return Array.from({ length }, (_, row) => Object.fromEntries(keys.map((key, index) => [key, (columns[index] as unknown[])[row]])));
      }
      case FRACTION:
        if (typeof head !== 'number' || typeof rest[0] !== 'number' || rest[0] === 0) throw new Error('Malformed data');
        return head / rest[0];
      case REPEAT: {
        if (typeof head !== 'number' || !Number.isInteger(head) || head < 0) throw new Error('Malformed data');
        count(head);
        const value = unpack(rest[0]);
        // Only plain values are repeated: never the same object twice.
        if (typeof value === 'object' && value !== null) throw new Error('Malformed data');
        return new Array(head).fill(value);
      }
      default:
        throw new Error('Malformed data');
    }
  };
  return unpack(packed[1]);
}
