import type { RefertoMatch } from './parser-api';

/** Reads a FIPAV scoresheet PDF (text, or OCR for TieBreakTech). Throws with a readable message when it is not one. */
export function importPdf(
  file: File,
  options?: { onProgress?: (message: string) => void; onNotice?: (message: string) => void },
): Promise<RefertoMatch & { pdf?: Blob; fileName?: string }>;
