// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@src/i18n';
import { ReportShareControl } from './ReportShareControl';

afterEach(cleanup);

const PAGE = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><text>Typed just now</text></svg>';

// The editor hands typed text over when the link is asked for, which changes the report (and its
// revision) in the middle of the click: the control must survive that and still show the link.
function Editor() {
  const [revision, setRevision] = useState(0);
  return (
    <I18nProvider>
      <ReportShareControl
        resetKey={revision}
        getContent={() => {
          setRevision((value) => value + 1);
          return { pages: [PAGE], title: 'Report', links: [] };
        }}
      />
    </I18nProvider>
  );
}

describe('report share control', () => {
  it('shows the link although the report changed while it was being made', async () => {
    render(<Editor />);
    fireEvent.click(screen.getByRole('button', { name: /Create web link/ }));
    const link = await screen.findByRole('textbox', { name: /Report link/ }) as HTMLTextAreaElement;
    expect(link.value).toContain('#');
  });

  it('clears a link made before the report changed', async () => {
    function Changing() {
      const [revision, setRevision] = useState(0);
      return (
        <I18nProvider>
          <button type="button" onClick={() => setRevision((value) => value + 1)}>edit report</button>
          <ReportShareControl resetKey={revision} getContent={() => ({ pages: [PAGE], title: 'Report', links: [] })} />
        </I18nProvider>
      );
    }
    render(<Changing />);
    fireEvent.click(screen.getByRole('button', { name: /Create web link/ }));
    await screen.findByRole('textbox', { name: /Report link/ });
    fireEvent.click(screen.getByRole('button', { name: 'edit report' }));
    expect(screen.queryByRole('textbox', { name: /Report link/ })).toBeNull();
  });
});
