// SPDX-License-Identifier: AGPL-3.0-or-later
import { useId, type ReactNode } from 'react';
import './team-select-box.css';

interface TeamSelectBoxProps {
  /** The visible name of the choice (for example "Team" or "Opponent"). */
  label: string;
  /**
   * The id of the control inside the box (a select or an input). When given, the label is a
   * real <label for>; otherwise the box is a named group, right for chips or buttons.
   */
  controlId?: string;
  /** The choice itself: a select, an input, a chip group. */
  children: ReactNode;
  /** A line under the control that says what is chosen now (for example the list the team uses). */
  current?: ReactNode;
  /** A short help text under the control. */
  hint?: ReactNode;
  /** A lighter box for dense form rows: thinner border, normal label size. */
  compact?: boolean;
  className?: string;
}

/**
 * The highlighted box around the choice of the team (or of the main thing a page works on),
 * the same everywhere in the app.
 */
export function TeamSelectBox({ label, controlId, children, current, hint, compact = false, className }: TeamSelectBoxProps) {
  const labelId = useId();
  const classes = ['team-select-box', compact ? 'team-select-box--compact' : '', className ?? ''].filter(Boolean).join(' ');
  return (
    <div
      className={classes}
      role={controlId ? undefined : 'group'}
      aria-labelledby={controlId ? undefined : labelId}
    >
      <div className="team-select-box__field">
        {controlId
          ? <label id={labelId} className="team-select-box__label" htmlFor={controlId}>{label}</label>
          : <span id={labelId} className="team-select-box__label">{label}</span>}
        <div className="team-select-box__control">{children}</div>
      </div>
      {current ? <p className="team-select-box__current">{current}</p> : null}
      {hint ? <p className="team-select-box__hint">{hint}</p> : null}
    </div>
  );
}
