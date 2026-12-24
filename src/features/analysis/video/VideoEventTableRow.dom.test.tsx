// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@src/i18n';
import { VideoTransportBar } from '@src/features/scouting/live/video/VideoTransportBar';
import { NO_NOTES, VideoEventRow } from './VideoEventTableRow';
import type { VideoEventEntry } from './video-event-index';

afterEach(cleanup);

const entry = {
  touchId: 't1', eventId: 'e1', setNumber: 1, rallyNumber: 1, homeScore: 0, awayScore: 0, teamSide: 'home',
  skill: 'serve', evaluation: '-', servingTeam: 'home', phase: null, eventClockSeconds: 10,
} as unknown as VideoEventEntry;

describe('a row of the video actions', () => {
  it('opens its buttons from one menu button, without playing the action', () => {
    const play = vi.fn();
    const actions = { play, toggleStar: vi.fn(), calibrate: vi.fn(), openNote: vi.fn(), cancelEdit: vi.fn(), changeDraft: vi.fn(), saveEdit: vi.fn() };
    render(
      <I18nProvider>
        <table><tbody>
          <VideoEventRow
            entry={entry} item={undefined} columns={['time', 'code', 'player']} teamName="Home" videoSeconds={10}
            isApproximate={false} playerName="Paige Tapp" code="*17SM-" isSelected={false} isStarred={false}
            notes={NO_NOTES} syncScope={null} isPlayable editingDraft={null} editingError={false} actions={actions}
          />
        </tbody></table>
      </I18nProvider>,
    );
    const menu = screen.getByRole('button', { name: 'Row actions' });
    expect(menu.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(menu);
    expect(menu.getAttribute('aria-expanded')).toBe('true');
    expect(play).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('*17SM-'));
    expect(play).toHaveBeenCalledWith(entry);
  });
});

describe('the compact transport bar', () => {
  it('sets the speed from one menu', () => {
    const onSetPlaybackRate = vi.fn();
    render(
      <I18nProvider>
        <VideoTransportBar compact isPlaying={false} playbackRate={1} onSkip={vi.fn()} onTogglePlay={vi.fn()} onSetPlaybackRate={onSetPlaybackRate} />
      </I18nProvider>,
    );
    fireEvent.change(screen.getByRole('combobox', { name: 'Playback speed' }), { target: { value: '1.5' } });
    expect(onSetPlaybackRate).toHaveBeenCalledWith(1.5);
  });
});
