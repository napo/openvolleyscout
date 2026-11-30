// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@src/i18n';
import { en } from '@src/i18n/locales/en';
import type { OpponentReportNoteStyle } from '@src/domain/opponent-report/types';
import { NoteStyleToolbar } from './NoteStyleToolbar';

afterEach(cleanup);
let latest: OpponentReportNoteStyle | undefined;
function Harness() {
  const [style, setStyle] = useState<OpponentReportNoteStyle | undefined>();
  latest = style;
  return <NoteStyleToolbar style={style} onChange={setStyle} />;
}

describe('NoteStyleToolbar', () => {
  it('sets and clears each part of the style, with translated tooltips', () => {
    render(<I18nProvider><Harness /></I18nProvider>);
    const bold = screen.getByRole('button', { name: en.noteStyleBold });
    expect(bold.getAttribute('title')).toBe(en.noteStyleBold);
    fireEvent.click(bold);
    fireEvent.click(screen.getByRole('button', { name: en.noteStyleColorRed }));
    fireEvent.click(screen.getByRole('button', { name: en.noteStyleAlignCenter }));
    fireEvent.change(screen.getByRole('combobox', { name: en.noteStyleSize }), { target: { value: 'xlarge' } });
    expect(latest).toEqual({ bold: true, color: '#dc2626', align: 'center', size: 'xlarge' });
    expect(screen.getByRole('button', { name: en.noteStyleBold }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: en.noteStyleColorTheme }));
    fireEvent.click(screen.getByRole('button', { name: en.noteStyleAlignLeft }));
    expect(latest).toEqual({ bold: true, size: 'xlarge' });
    fireEvent.click(screen.getByRole('button', { name: en.noteStyleReset }));
    expect(latest).toBeUndefined();
  });
});
