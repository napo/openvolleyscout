// SPDX-License-Identifier: AGPL-3.0-or-later
import { useId, useState, type ReactNode } from 'react';
import './phone-fold.css';

/**
 * A block of controls that on a phone closes into one row, so the data starts near the top of the
 * screen; on tablets and computers it is always open and the row is not drawn (see phone-fold.css).
 * What is marked in the page as always useful (the team chosen, the filters in use) stays visible.
 */
export function PhoneFold({ label, children, className = '', defaultOpen = false }: { label: string; children: ReactNode; className?: string; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  const bodyId = useId();
  return (
    <div className={`phone-fold${open ? ' is-open' : ''}${className ? ` ${className}` : ''}`}>
      <button
        type="button"
        className="phone-fold__toggle"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => setOpen((value) => !value)}
      >
        <span>{label}</span>
        <span className="phone-fold__caret" aria-hidden="true">{open ? '▴' : '▾'}</span>
      </button>
      <div id={bodyId} className="phone-fold__body">{children}</div>
    </div>
  );
}
