// SPDX-License-Identifier: AGPL-3.0-or-later
import { CourtPicker } from './CourtPicker';
import type { SceneCandidates } from './useSceneCandidates';

/**
 * The step before every search of the actions: the person checks (or keeps as it is) the court drawn on
 * the video, and only then the search starts. Shown by the screen that offers the search.
 */
export function CourtCheck({ candidates }: { candidates: SceneCandidates }) {
  if (!candidates.courtPending) return null;
  return <CourtPicker confirm initial={candidates.court} grabFrame={candidates.grabFrame} videoUrl={candidates.videoUrl} onSave={candidates.confirmCourt} onClose={candidates.cancelCourt} />;
}
