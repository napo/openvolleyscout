import { create } from 'zustand';

export type TrendsFeatureId = 'similarity' | 'competition' | 'rally-model';

export const TRENDS_FEATURE_IDS: TrendsFeatureId[] = [
  'similarity',
  'competition',
  'rally-model',
];

const STORAGE_PREFIX = 'openvolleyscout.experimentalFeatures.trends.';

function readStoredFlag(id: TrendsFeatureId): boolean {
  if (typeof window === 'undefined') {
    return false;
  }

  return window.localStorage.getItem(STORAGE_PREFIX + id) === 'true';
}

function writeStoredFlag(id: TrendsFeatureId, value: boolean) {
  if (typeof window === 'undefined') {
    return;
  }

  window.localStorage.setItem(STORAGE_PREFIX + id, String(value));
}

/**
 * Experimental aids for scouting and for video (not part of the Trends tab): 'video-auto-sync' finds
 * the actions of a match video by themselves and lines the serve taps of the rapid synchronization up to them;
 * 'referto' (Italy only, FIPAV scoresheet) adds the scoresheet to a match and its analysis to the data study.
 * Off until the user turns it on: nothing of it shows otherwise.
 */
export type ScoutingFeatureId = 'predict-attacker' | 'video-auto-sync' | 'referto';

export const SCOUTING_FEATURE_IDS: ScoutingFeatureId[] = ['predict-attacker', 'video-auto-sync', 'referto'];

const SCOUTING_STORAGE_PREFIX = 'openvolleyscout.experimentalFeatures.scouting.';

function readScoutingFlag(id: ScoutingFeatureId): boolean {
  try {
    return typeof window !== 'undefined' && window.localStorage.getItem(SCOUTING_STORAGE_PREFIX + id) === 'true';
  } catch {
    return false;
  }
}

function writeScoutingFlag(id: ScoutingFeatureId, value: boolean) {
  try {
    if (typeof window !== 'undefined') window.localStorage.setItem(SCOUTING_STORAGE_PREFIX + id, String(value));
  } catch {
    // Storage unavailable: the choice lasts for this session only.
  }
}

interface ExperimentalFeaturesState {
  trendsFeatures: Record<TrendsFeatureId, boolean>;
  setTrendsFeatureEnabled: (id: TrendsFeatureId, value: boolean) => void;
  scoutingFeatures: Record<ScoutingFeatureId, boolean>;
  setScoutingFeatureEnabled: (id: ScoutingFeatureId, value: boolean) => void;
}

export const useExperimentalFeaturesStore = create<ExperimentalFeaturesState>((set) => ({
  trendsFeatures: Object.fromEntries(
    TRENDS_FEATURE_IDS.map((id) => [id, readStoredFlag(id)]),
  ) as Record<TrendsFeatureId, boolean>,
  setTrendsFeatureEnabled: (id, value) => {
    set((state) => ({ trendsFeatures: { ...state.trendsFeatures, [id]: value } }));
    writeStoredFlag(id, value);
  },
  scoutingFeatures: Object.fromEntries(
    SCOUTING_FEATURE_IDS.map((id) => [id, readScoutingFlag(id)]),
  ) as Record<ScoutingFeatureId, boolean>,
  setScoutingFeatureEnabled: (id, value) => {
    set((state) => ({ scoutingFeatures: { ...state.scoutingFeatures, [id]: value } }));
    writeScoutingFlag(id, value);
  },
}));

export function useIsAnyTrendsFeatureEnabled(): boolean {
  // Priorities and Season Trend are official (always enabled).
  return true;
}

/** The scoresheet (referto) feature: experimental, off by default, valid for Italy only. */
export function useIsRefertoEnabled(): boolean {
  return useExperimentalFeaturesStore((state) => state.scoutingFeatures.referto);
}
