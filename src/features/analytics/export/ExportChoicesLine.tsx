// SPDX-License-Identifier: AGPL-3.0-or-later
import { useStatsCapture } from './stats-capture-context';
import './export-choices.css';

/** One choice made on a tab, written in its exported files ("Scale: Fixed scale"). */
export interface ExportChoice {
  /** The name of the control; empty to write the value alone. */
  label: string;
  /** What is chosen; an empty value leaves the choice out. */
  value: string;
}

/** The choices as one line: "Label: value · Label: value". */
export function formatExportChoices(choices: readonly ExportChoice[]): string {
  return choices
    .filter((choice) => choice.value.trim() !== '')
    .map((choice) => (choice.label ? `${choice.label}: ${choice.value}` : choice.value))
    .join(' · ');
}

/**
 * The choices of a switch, a menu or a list of checkboxes, written as text while a file is being
 * made (the controls themselves are left out of the files). Nothing on screen otherwise.
 */
export function ExportChoicesLine({ choices }: { choices: readonly ExportChoice[] }) {
  const capturing = useStatsCapture();
  const text = formatExportChoices(choices);
  if (!capturing || !text) return null;
  return <p className="export-choices" data-export-choices="true">{text}</p>;
}
