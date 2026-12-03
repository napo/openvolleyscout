// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nProvider } from '@src/i18n';
import { loadCourt, saveCourt } from './candidate-store';
import { CourtPicker } from './CourtPicker';
import { DEFAULT_COURT } from './court';

afterEach(() => { cleanup(); window.localStorage.clear(); });

/** A pointer event with a position (the test window has no pointer events of its own, so a mouse event carries it). */
const pointer = (target: Element, type: string, x: number, y: number) => fireEvent(target, new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 }));

const frame = { dataUrl: 'data:image/jpeg;base64,AAAA', width: 1280, height: 720, durationSeconds: 100 };

describe('court picker', () => {
  it('shows a picture of the video and saves the four corners', async () => {
    const onSave = vi.fn();
    const onClose = vi.fn();
    render(<I18nProvider><CourtPicker initial={null} grabFrame={() => Promise.resolve(frame)} onSave={onSave} onClose={onClose} /></I18nProvider>);
    await waitFor(() => expect(document.querySelector('.court-picker__stage img')).not.toBeNull());
    expect(document.querySelectorAll('.court-picker__handle')).toHaveLength(4);
    fireEvent.click(screen.getByRole('button', { name: /save the court/i }));
    expect(onSave).toHaveBeenCalledWith(DEFAULT_COURT);
    expect(onClose).toHaveBeenCalled();
  });
  it('can go back to the whole picture when a court was drawn, and says when the video cannot be read', async () => {
    const onSave = vi.fn();
    render(<I18nProvider><CourtPicker initial={DEFAULT_COURT} grabFrame={() => Promise.resolve(null)} onSave={onSave} onClose={vi.fn()} /></I18nProvider>);
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: /use the whole picture/i }));
    expect(onSave).toHaveBeenCalledWith(null);
  });
  it('as the step before a search it asks for help, has no way to skip the court and saves the court to start', async () => {
    const onSave = vi.fn();
    render(<I18nProvider><CourtPicker confirm initial={DEFAULT_COURT} grabFrame={() => Promise.resolve(frame)} onSave={onSave} onClose={vi.fn()} /></I18nProvider>);
    await waitFor(() => expect(document.querySelector('.court-picker__stage img')).not.toBeNull());
    expect(screen.getByText(/I need a little help/i)).toBeTruthy();
    expect(document.querySelector('.court-picker__net')).not.toBeNull();
    expect(screen.queryByRole('button', { name: /use the whole picture/i })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /start the search/i }));
    expect(onSave).toHaveBeenCalledWith(DEFAULT_COURT);
  });
  it('can be zoomed', async () => {
    render(<I18nProvider><CourtPicker initial={null} grabFrame={() => Promise.resolve(frame)} onSave={vi.fn()} onClose={vi.fn()} /></I18nProvider>);
    await waitFor(() => expect(document.querySelector('.court-picker__stage img')).not.toBeNull());
    fireEvent.click(screen.getByRole('button', { name: /zoom in/i }));
    expect((document.querySelector('.court-picker__view') as HTMLElement).style.transform).toContain('scale(1.5)');
  });
  it('selects a corner (yellow), then a tap on the picture puts it there, also when zoomed in and moved', async () => {
    const onSave = vi.fn();
    render(<I18nProvider><CourtPicker initial={DEFAULT_COURT} grabFrame={() => Promise.resolve(frame)} onSave={onSave} onClose={vi.fn()} /></I18nProvider>);
    await waitFor(() => expect(document.querySelector('.court-picker__stage img')).not.toBeNull());
    // The view as the screen shows it: the stage (picture and margin) zoomed in and moved, which the position has to be read from.
    const view = document.querySelector('.court-picker__view') as HTMLElement;
    view.getBoundingClientRect = () => ({ left: -200, top: -100, width: 2800, height: 1575, right: 2600, bottom: 1475, x: -200, y: -100, toJSON: () => ({}) });
    const handle = document.querySelectorAll('.court-picker__handle')[0] as SVGCircleElement;
    pointer(handle, 'pointerdown', 10, 10);
    pointer(handle, 'pointerup', 10, 10);
    expect(handle.getAttribute('class')).toContain('is-selected');
    const svg = document.querySelector('.court-picker__view svg') as SVGElement;
    // The middle of the picture (the stage is 1.4 times as wide as the picture): left + width / 2 on both axes.
    pointer(svg, 'pointerdown', 1200, 687.5);
    pointer(svg, 'pointerup', 1200, 687.5);
    fireEvent.click(screen.getByRole('button', { name: /save the court/i }));
    const saved = onSave.mock.calls[0][0] as number[][];
    expect(saved[0][0]).toBeCloseTo(0.5, 1);
    expect(saved[0][1]).toBeCloseTo(0.5, 1);
    expect(saved[1]).toEqual(DEFAULT_COURT[1]);
  });
  it('looks through the video with a player once it plays here, and keeps the still picture until then', async () => {
    render(<I18nProvider><CourtPicker initial={null} videoUrl="blob:video" grabFrame={() => Promise.resolve(frame)} onSave={vi.fn()} onClose={vi.fn()} /></I18nProvider>);
    await waitFor(() => expect(document.querySelector('.court-picker__stage img')).not.toBeNull());
    // Until the video can play, the still picture is what is shown and there is no player.
    expect(screen.queryByRole('button', { name: /^play$/i })).toBeNull();
    const video = document.querySelector('.court-picker__stage video') as HTMLVideoElement;
    expect(video).not.toBeNull();
    fireEvent.loadedData(video);
    expect(document.querySelector('.court-picker__stage img')).toBeNull();
    expect(screen.getByRole('button', { name: /^play$/i })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '8x' }));
    expect(video.playbackRate).toBe(8);
    expect(screen.getByRole('button', { name: '8x' }).getAttribute('aria-pressed')).toBe('true');
  });
  it('numbers the corners on the picture and in a rectangle, and the rectangle selects them', async () => {
    render(<I18nProvider><CourtPicker initial={DEFAULT_COURT} grabFrame={() => Promise.resolve(frame)} onSave={vi.fn()} onClose={vi.fn()} /></I18nProvider>);
    await waitFor(() => expect(document.querySelector('.court-picker__stage img')).not.toBeNull());
    expect([...document.querySelectorAll('.court-picker__handle')].map((pin) => pin.textContent)).toEqual(['1', '2', '3', '4']);
    expect([...document.querySelectorAll('.court-picker__map-corner')].map((corner) => corner.textContent)).toEqual(['1', '2', '3', '4']);
    fireEvent.click(document.querySelectorAll('.court-picker__map-corner')[2]);
    expect(document.querySelectorAll('.court-picker__handle')[2].getAttribute('class')).toContain('is-selected');
    expect(document.querySelectorAll('.court-picker__map-corner')[2].getAttribute('class')).toContain('is-selected');
    expect(document.querySelectorAll('.court-picker__handle')[0].getAttribute('class')).not.toContain('is-selected');
  });
  it('keeps the court of a video on this device', () => {
    expect(loadCourt('file:a.mp4')).toBeNull();
    saveCourt('file:a.mp4', DEFAULT_COURT);
    expect(loadCourt('file:a.mp4')).toEqual(DEFAULT_COURT);
    expect(loadCourt('file:b.mp4')).toBeNull();
    saveCourt('file:a.mp4', null);
    expect(loadCourt('file:a.mp4')).toBeNull();
  });
});
