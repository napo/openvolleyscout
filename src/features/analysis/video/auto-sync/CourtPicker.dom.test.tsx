// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nProvider } from '@src/i18n';
import { loadCourt, saveCourt } from './candidate-store';
import { CourtPicker } from './CourtPicker';
import { DEFAULT_COURT } from './court';

afterEach(() => { cleanup(); window.localStorage.clear(); });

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
  it('can be enlarged and zoomed', async () => {
    render(<I18nProvider><CourtPicker initial={null} grabFrame={() => Promise.resolve(frame)} onSave={vi.fn()} onClose={vi.fn()} /></I18nProvider>);
    await waitFor(() => expect(document.querySelector('.court-picker__stage img')).not.toBeNull());
    fireEvent.click(screen.getByRole('button', { name: /larger window/i }));
    expect(document.querySelector('.court-picker--large')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /zoom in/i }));
    expect((document.querySelector('.court-picker__view') as HTMLElement).style.transform).toContain('scale(1.5)');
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
