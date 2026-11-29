// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { I18nProvider } from '@src/i18n';
import { encodeSharedPlaylist, type SharedPlaylist } from './youtube-share-link';
import { SharedPlaylistPage } from './SharedPlaylistPage';

const FILE_A = 'https://videos.example.org/match-1.mp4';
const FILE_B = 'https://videos.example.org/match-2.mp4';

interface FakePlayer {
  loadVideoById: ReturnType<typeof vi.fn>;
  seekTo: ReturnType<typeof vi.fn>;
  playVideo: ReturnType<typeof vi.fn>;
  pauseVideo: ReturnType<typeof vi.fn>;
  getCurrentTime: ReturnType<typeof vi.fn>;
  destroy: ReturnType<typeof vi.fn>;
  events: { onReady: () => void; onStateChange: (event: { data: number }) => void };
  time: number;
}

const players: FakePlayer[] = [];

vi.mock('./youtube', () => ({
  loadYouTubeIframeApi: () => Promise.resolve({
    Player: function Player(_host: unknown, options: { events: FakePlayer['events'] }) {
      const player: FakePlayer = {
        loadVideoById: vi.fn(), seekTo: vi.fn(), playVideo: vi.fn(), pauseVideo: vi.fn(), destroy: vi.fn(),
        getCurrentTime: vi.fn(() => player.time), events: options.events, time: 0,
      };
      players.push(player);
      return player;
    },
  }),
}));

let paused = true;
beforeEach(() => {
  vi.useFakeTimers();
  players.length = 0;
  paused = true;
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => { paused = false; return Promise.resolve(); });
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => { paused = true; });
  vi.spyOn(HTMLMediaElement.prototype, 'paused', 'get').mockImplementation(() => paused);
  vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockReturnValue(1);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const clip = (source: { videoUrl?: string; videoId?: string }, start: number, caption: string) => ({
  ...source, startSeconds: start, endSeconds: start + 4, caption, labels: [{ startSeconds: start, endSeconds: start + 4, text: caption }],
});

async function open(clips: SharedPlaylist['clips']) {
  const payload = encodeSharedPlaylist({ title: 'Report', subtitle: '', clips });
  const view = render(
    <I18nProvider>
      <MemoryRouter initialEntries={[`/player/${payload}`]}>
        <Routes><Route path="/player/:payload" element={<SharedPlaylistPage />} /></Routes>
      </MemoryRouter>
    </I18nProvider>,
  );
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  expect(players).toHaveLength(1);
  const video = () => view.container.querySelector('video') as HTMLVideoElement;
  const stage = (kind: string) => view.container.querySelector(`[data-player-kind="${kind}"]`) as HTMLElement;
  const tick = () => act(() => { vi.advanceTimersByTime(250); });
  return { video, stage, tick, player: players[0] };
}

describe('shared playlist mixing video files and YouTube', () => {
  it('plays file -> YouTube -> file, each on its own player', async () => {
    const { video, stage, tick, player } = await open([
      clip({ videoUrl: FILE_A }, 5, 'clip A'), clip({ videoId: 'E4WOxZ5a6u4' }, 20, 'clip YT'), clip({ videoUrl: FILE_B }, 40, 'clip B'),
    ]);
    act(() => player.events.onReady());
    expect(player.loadVideoById).not.toHaveBeenCalled();
    fireEvent(video(), new Event('loadedmetadata'));
    expect(video().currentTime).toBe(5);
    expect(stage('file').hidden).toBe(false);
    expect(stage('youtube').hidden).toBe(true);

    // Clip A ends: the YouTube player plays the second clip, the file stops.
    video().currentTime = 9.1;
    tick();
    expect(player.loadVideoById).toHaveBeenCalledWith({ videoId: 'E4WOxZ5a6u4', startSeconds: 20, endSeconds: 24 });
    expect(paused).toBe(true);
    expect(stage('youtube').hidden).toBe(false);
    expect(stage('file').hidden).toBe(true);
    expect(screen.queryByText(/download/i)).toBeNull();

    // While YouTube plays, the time comes from YouTube, not from the paused file.
    player.time = 21;
    tick();
    expect(document.querySelector('.shared-playlist__item--active')?.textContent).toContain('clip YT');

    // The YouTube clip ends: file B is loaded and sought to its start.
    act(() => player.events.onStateChange({ data: 1 }));
    act(() => player.events.onStateChange({ data: 0 }));
    expect(video().getAttribute('src')).toBe(FILE_B);
    expect(stage('file').hidden).toBe(false);
    fireEvent(video(), new Event('loadedmetadata'));
    expect(video().currentTime).toBe(40);
    expect(paused).toBe(false);
  });

  it('plays YouTube -> file -> YouTube (mirror)', async () => {
    const { video, stage, tick, player } = await open([
      clip({ videoId: 'E4WOxZ5a6u4' }, 20, 'clip YT1'), clip({ videoUrl: FILE_A }, 5, 'clip A'), clip({ videoId: 'dQw4w9WgXcQ' }, 30, 'clip YT2'),
    ]);
    // The file's metadata does not start anything: the first clip is on YouTube.
    fireEvent(video(), new Event('loadedmetadata'));
    expect(paused).toBe(true);
    expect(stage('youtube').hidden).toBe(false);
    expect(stage('file').hidden).toBe(true);
    act(() => player.events.onReady());
    expect(player.loadVideoById).toHaveBeenCalledWith({ videoId: 'E4WOxZ5a6u4', startSeconds: 20, endSeconds: 24 });

    act(() => player.events.onStateChange({ data: 1 }));
    act(() => player.events.onStateChange({ data: 0 }));
    expect(player.pauseVideo).toHaveBeenCalled();
    expect(stage('file').hidden).toBe(false);
    expect(video().currentTime).toBe(5);
    expect(paused).toBe(false);

    video().currentTime = 9.2;
    tick();
    expect(paused).toBe(true);
    expect(player.loadVideoById).toHaveBeenLastCalledWith({ videoId: 'dQw4w9WgXcQ', startSeconds: 30, endSeconds: 34 });
    expect(stage('youtube').hidden).toBe(false);
  });

  it('clicking a YouTube action while a file is on screen, and the reverse', async () => {
    const { video, stage, player } = await open([
      clip({ videoUrl: FILE_A }, 5, 'clip A'), clip({ videoId: 'E4WOxZ5a6u4' }, 20, 'clip YT'),
    ]);
    act(() => player.events.onReady());
    fireEvent(video(), new Event('loadedmetadata'));
    expect(paused).toBe(false);

    fireEvent.click(screen.getByText('clip YT', { selector: 'span' }).closest('button')!);
    expect(paused).toBe(true);
    expect(player.loadVideoById).toHaveBeenCalledWith({ videoId: 'E4WOxZ5a6u4', startSeconds: 20, endSeconds: 24 });
    expect(stage('youtube').hidden).toBe(false);
    // The end of the video the YouTube player held before does not end the clip just asked for.
    act(() => player.events.onStateChange({ data: 0 }));
    expect(stage('youtube').hidden).toBe(false);
    expect(paused).toBe(true);

    player.pauseVideo.mockClear();
    fireEvent.click(screen.getByText('clip A', { selector: 'span' }).closest('button')!);
    expect(player.pauseVideo).toHaveBeenCalled();
    expect(stage('file').hidden).toBe(false);
    expect(video().currentTime).toBe(5);
    expect(paused).toBe(false);
  });

  it('a playlist of files only has no YouTube player', async () => {
    const payload = encodeSharedPlaylist({ title: 'R', subtitle: '', clips: [clip({ videoUrl: FILE_A }, 5, 'clip A')] });
    const { container } = render(
      <I18nProvider>
        <MemoryRouter initialEntries={[`/player/${payload}`]}>
          <Routes><Route path="/player/:payload" element={<SharedPlaylistPage />} /></Routes>
        </MemoryRouter>
      </I18nProvider>,
    );
    await act(async () => { await Promise.resolve(); });
    expect(players).toHaveLength(0);
    expect(container.querySelector('[data-player-kind="youtube"]')).toBeNull();
  });
});
