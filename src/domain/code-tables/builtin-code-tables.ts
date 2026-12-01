// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The code tables that come with the app. A team's own table can start from
 * one of them. Their rows are copied character for character from real
 * DataVolley files (only the [3ATTACKCOMBINATION] and [3SETTERCALL] sections,
 * which hold no team or player data): names and meanings are never written or
 * translated here.
 *
 * The same code means different things in the two tables (X1, X5, X9, K7,
 * CB, ...), which is why a table belongs to a team and not to the app.
 *
 * Runs under ts-node too: relative imports only.
 */

import {
  DEFAULT_ATTACK_COMBINATION_ROWS,
  DEFAULT_DATAVOLLEY_CODE_TABLES,
  DEFAULT_SETTER_CALL_ROWS,
  parseCodeTableRows,
  type DataVolleyCodeTables,
} from '../match/code-tables';

export type BuiltinCodeTableId = 'lega-volley-femminile' | 'vnl-2021-male';

export interface BuiltinCodeTable {
  id: BuiltinCodeTableId;
  /** The proper name of the table, the same in every language. */
  name: string;
  /** The rows as in the .dvw files, with the trailing separator. */
  attackCombinationRows: readonly string[];
  setterCallRows: readonly string[];
  tables: Readonly<DataVolleyCodeTables>;
}

/** The table used when a team has none and its matches carry none. */
export const DEFAULT_BUILTIN_CODE_TABLE_ID: BuiltinCodeTableId = 'lega-volley-femminile';

// The table of the files of the Volleyball Nations League 2021 (men).
const VNL_2021_MALE_ATTACK_COMBINATION_ROWS: readonly string[] = [
  'V5;4;R;H;Hut;;255;4912;F;;',
  'V6;2;L;H;Red;;255;4988;B;;',
  'V8;9;C;H;High D;;255;4186;B;1;',
  'VP;8;C;H;Pipe;;8388736;4150;P;1;',
  'V0;7;C;H;High A;;8388736;4114;F;1;',
  'VB;8;C;H;High C;;8388736;4163;P;1;',
  'VR;8;C;H;High B;;8388736;4137;P;1;',
  'XO;2;L;Q;5 by the opposite;;32768;4976;B;;',
  'XQ;2;L;Q;5 by O with MB back;;32768;4976;B;;',
  'XS;2;L;N;Slide by the opposite;;32768;4976;B;;',
  'X9;4;R;M;OH hits a 10;;8388608;4924;F;;',
  'XT;3;R;M;OH hits in middle;;8388608;4950;F;;',
  'X3;3;L;M;O hits in middle;;8388608;4950;B;;',
  'X4;2;L;M;O hits a 2nd step 4;;8388608;4976;B;;',
  'XP;8;C;U;Bic;;16711935;4150;P;1;',
  'X0;7;C;U;A (fast ball area 5);;16711935;4114;F;1;',
  'XB;8;C;U;C Quick Ball;;16711935;4163;P;1;',
  'XR;8;C;U;B Quick Ball;;16711935;4138;P;1;',
  'X5;4;R;T;Go;;16711680;4912;F;;',
  'X6;2;L;T;X;;16711680;4988;B;;',
  'X8;9;C;T;D;;16711680;4186;B;1;',
  'X1;3;R;Q;Quick in front (4);;65280;4956;C;;',
  'X7;4;R;Q;2;;65280;4932;C;;',
  'X2;2;L;Q;Quick ball back(5);;65280;4868;C;;',
  'XM;3;C;Q;Quick in Center;;65280;4949;C;;',
  'XG;3;R;Q;7-1 Gun;;65280;4946;C;;',
  'XC;3;R;Q;4- hitter jumps away;;65280;4947;C;;',
  'XD;3;R;Q;2- hitter jumps away;;65280;4941;C;;',
  'XL;2;C;Q;4-setter in area 2;;65280;4963;C;;',
  'CB;2;L;N;Slide near S;;32768;4976;C;;',
  'CF;2;L;N;Slide moved from S;;32768;4970;C;;',
  'CS;2;L;N;Slide far from S;;32768;4986;C;;',
  'PP;3;L;O;Setter Dump;;32896;4964;S;;',
];

const VNL_2021_MALE_SETTER_CALL_ROWS: readonly string[] = [
  'K1;;Quick ahead;;16711680;3949;4549;4949;;12632256;',
  'KM;;Push;;16711680;3949;3949;4949;6226,5026,5037,6237,;12632256;',
  'K2;;Quick behind;;16711680;3864;4278;4974;;255;',
  'K7;;Gap;;16711680;3923;4426;4930;;255;',
  'KS;;Slide;;16711680;3950;3991;4883;;255;',
];

export const BUILTIN_CODE_TABLES: readonly BuiltinCodeTable[] = Object.freeze([
  {
    id: 'lega-volley-femminile',
    name: 'Standard italiano volley femminile',
    attackCombinationRows: DEFAULT_ATTACK_COMBINATION_ROWS,
    setterCallRows: DEFAULT_SETTER_CALL_ROWS,
    // The same object matches scouted in the app fall back to.
    tables: DEFAULT_DATAVOLLEY_CODE_TABLES,
  },
  {
    id: 'vnl-2021-male',
    name: 'Standard italiano volley maschile',
    attackCombinationRows: VNL_2021_MALE_ATTACK_COMBINATION_ROWS,
    setterCallRows: VNL_2021_MALE_SETTER_CALL_ROWS,
    tables: Object.freeze(parseCodeTableRows(VNL_2021_MALE_ATTACK_COMBINATION_ROWS, VNL_2021_MALE_SETTER_CALL_ROWS)),
  },
]);

export function isBuiltinCodeTableId(value: unknown): value is BuiltinCodeTableId {
  return typeof value === 'string' && BUILTIN_CODE_TABLES.some((table) => table.id === value);
}

/** A built-in table by id; the default one for an id this version does not know. */
export function getBuiltinCodeTable(id: string = DEFAULT_BUILTIN_CODE_TABLE_ID): BuiltinCodeTable {
  return BUILTIN_CODE_TABLES.find((table) => table.id === id)
    ?? BUILTIN_CODE_TABLES.find((table) => table.id === DEFAULT_BUILTIN_CODE_TABLE_ID)!;
}
