// SPDX-License-Identifier: AGPL-3.0-or-later
import { useCallback, useState } from 'react';
import type { MouseEvent, ReactNode, SyntheticEvent } from 'react';
import { usePrinting } from './use-printing';

/** One detail section of a Matchup screen: closed at first, with a one-line summary in its header. */
export interface MatchupSection {
  /** Stable name of the section: it is what is remembered when the user opens it. */
  id: string;
  title: string;
  /** One line that says what is inside, read without opening the section. */
  summary?: string | null;
  content: ReactNode;
  /** The content is one card with the same title as the section: its own title is not shown twice. */
  hideCardTitle?: boolean;
  /** Extra attributes of the section element (data-* marks of the screen that owns it, an aria-label). */
  attrs?: Record<string, string>;
}

interface MatchupSectionsProps {
  sections: ReadonlyArray<MatchupSection | null | false | undefined>;
  /** Where the open sections are remembered (localStorage): one key for each screen. Without it nothing is remembered. */
  storageKey?: string;
  /** Accessible name of the list. */
  label: string;
}

/** The localStorage key of the open sections of one screen ("analysis", "report"). */
export const matchupSectionsStorageKey = (screen: string): string => `openvolleyscout.matchup.sections.${screen}`;

/** The ids of the sections the user left open; empty when nothing is stored or the stored value is not a list of names. */
export function readOpenSections(storageKey: string | undefined): string[] {
  if (!storageKey) return [];
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(storageKey) ?? '[]');
    return Array.isArray(stored) ? stored.filter((entry): entry is string => typeof entry === 'string') : [];
  } catch {
    return [];
  }
}

function writeOpenSections(storageKey: string | undefined, ids: readonly string[]): void {
  if (!storageKey) return;
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(ids));
  } catch {
    // A full or blocked storage only means the choice is not remembered.
  }
}

/**
 * The detail sections of a Matchup screen, one under the other: native details / summary, so they
 * open with a tap, with Enter and with Space. All closed until the user opens one; the sections
 * left open are remembered for the next visit. On paper every section is printed open: a closed
 * one would print its header only (the open ones that are remembered do not change).
 */
export function MatchupSections({ sections, storageKey, label }: MatchupSectionsProps) {
  const [open, setOpen] = useState<string[]>(() => readOpenSections(storageKey));
  const printing = usePrinting();

  const setSection = useCallback((id: string, isOpen: boolean) => {
    setOpen((current) => {
      if (current.includes(id) === isOpen) return current;
      const next = isOpen ? [...current, id] : current.filter((entry) => entry !== id);
      writeOpenSections(storageKey, next);
      return next;
    });
  }, [storageKey]);

  const shown = sections.filter((section): section is MatchupSection => Boolean(section));
  if (shown.length === 0) return null;

  return (
    <div className="matchup-sections" role="group" aria-label={label} data-matchup-sections="true">
      {shown.map((section) => {
        const isOpen = open.includes(section.id);
        // The header is toggled here, so the open state is the one that is remembered.
        const handleClick = (event: MouseEvent<HTMLElement>) => {
          event.preventDefault();
          setSection(section.id, !isOpen);
        };
        // The browser can open a section by itself (find in page): the state follows it.
        // While printing every section is open for the paper only: that is not a choice to remember.
        const handleToggle = (event: SyntheticEvent<HTMLDetailsElement>) => {
          if (!printing) setSection(section.id, event.currentTarget.open);
        };
        return (
          <details
            key={section.id}
            className={`matchup-section${section.hideCardTitle ? ' matchup-section--card-title-hidden' : ''}`}
            open={isOpen || printing}
            onToggle={handleToggle}
            data-section={section.id}
            {...section.attrs}
          >
            <summary className="matchup-section__header" onClick={handleClick} data-section-header={section.id}>
              <span className="matchup-section__title">{section.title}</span>
              {section.summary ? <span className="matchup-section__summary" data-section-summary={section.id}>{section.summary}</span> : null}
            </summary>
            <div className="matchup-section__body">{section.content}</div>
          </details>
        );
      })}
    </div>
  );
}
