import { describe, expect, it } from 'vitest';
import { SCOUTING_FEATURE_IDS, useExperimentalFeaturesStore } from './experimental-features-store';

describe('experimental features', () => {
  it('the scoresheet (referto) feature exists and is off until the user turns it on', () => {
    expect(SCOUTING_FEATURE_IDS).toContain('referto');
    expect(useExperimentalFeaturesStore.getState().scoutingFeatures.referto).toBe(false);
  });

  it('is turned on and off like the other experimental features', () => {
    const { setScoutingFeatureEnabled } = useExperimentalFeaturesStore.getState();
    setScoutingFeatureEnabled('referto', true);
    expect(useExperimentalFeaturesStore.getState().scoutingFeatures.referto).toBe(true);
    setScoutingFeatureEnabled('referto', false);
    expect(useExperimentalFeaturesStore.getState().scoutingFeatures.referto).toBe(false);
  });
});
