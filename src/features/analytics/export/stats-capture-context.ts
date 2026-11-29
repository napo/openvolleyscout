// SPDX-License-Identifier: AGPL-3.0-or-later
import { createContext, useContext } from 'react';

/** Capture the final chart geometry while an analysis tab is being exported. */
export const StatsCaptureContext = createContext(false);

export function useStatsChartAnimation(): boolean {
  return !useContext(StatsCaptureContext);
}

/**
 * Whether the tab is being drawn for a file (PDF, PPTX, ODS, SVG). The controls of the page are
 * then replaced by a line of text that says what was chosen with them.
 */
export function useStatsCapture(): boolean {
  return useContext(StatsCaptureContext);
}
