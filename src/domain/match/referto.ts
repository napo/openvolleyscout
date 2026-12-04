import type { RefertoMatch } from '@src/vendor/referto/parser-api';

/**
 * The scoresheet (referto) of an Italian FIPAV match, attached to a match. It travels with the match
 * (backup, cloud sync, `.ovs` file) and feeds the "Analisi referto gara" section of the data study.
 * The PDF itself is not part of it.
 */
export interface MatchReferto {
  /** Version of this record, for later migrations. */
  version: 1;
  importedAt: string;
  /** Release of the scoresheet parser that read it (src/vendor/referto/SOURCE.json), when known. */
  parserTag?: string;
  /** The scoresheet as the parser read it, without the PDF. */
  data: Omit<RefertoMatch, 'pdf'>;
}
