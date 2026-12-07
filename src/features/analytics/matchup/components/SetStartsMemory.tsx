// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState } from 'react';
import type { TeamSide } from '@src/domain/common/enums';
import type { MatchProject } from '@src/domain/match/types';
import { getMatchTeamSnapshot } from '@src/domain/match/helpers';
import type { MatchRetrospective } from '../model/retrospective';
import type { MatchupMessage, RotationIndex } from '../model/types';
import { MatchupMessageList } from './MatchupMessageList';
import type { MatchupText } from './matchup-text';
import { useCurrentMatchView } from './useCurrentMatchView';
import { useMatchupText } from './useMatchupText';
import './matchup.css';

/** The facts of a set are the columns of the table: their sentence is not written again. */
const FACT_KEYS = new Set(['matchup.retro.set.summary', 'matchup.retro.set.summaryUnknown']);

interface SetStartsTableProps {
  retrospective: Pick<MatchRetrospective, 'sets' | 'messages'> & Partial<Pick<MatchRetrospective, 'notes'>>;
  text: MatchupText;
}

/**
 * The completed sets of a match: for each one a row of facts (how the two teams started, who
 * served first, the score) and, right under it over the whole width, what the numbers of the
 * match suggest after the fact (a hypothesis, never a verdict). On a phone each set becomes a
 * small card (matchup.css), so nothing is cut and nothing scrolls sideways.
 * Read-only: it has no control at all.
 */
export function SetStartsTable({ retrospective, text }: SetStartsTableProps) {
  const { t } = text;
  if (retrospective.sets.length === 0) {
    return <MatchupMessageList messages={retrospective.messages} text={text} emptyText={t('matchupMsg_retro_noSets')} />;
  }
  const startLabel = (start: RotationIndex | null): string => (start === null ? t('matchupMemoryUnknown') : text.rotationOf(start));
  const labels = {
    startA: t('matchupStartOf', { team: text.teamName('A') }),
    startB: t('matchupStartOf', { team: text.teamName('B') }),
    firstServe: t('matchupFirstServeLabel'),
    score: t('matchupMemoryColScore'),
    idea: t('matchupMemoryColIdea'),
  };
  return (
    <div className="matchup-memory__sets">
      <table className="matchup-table matchup-memory__table" data-set-starts="true">
        <thead>
          <tr>
            <th scope="col">{t('matchupMemoryColSet')}</th>
            <th scope="col">{labels.startA}</th>
            <th scope="col">{labels.startB}</th>
            <th scope="col">{labels.firstServe}</th>
            <th scope="col">{labels.score}</th>
          </tr>
        </thead>
        {retrospective.sets.map((entry) => {
            const { set } = entry;
            const ideas: MatchupMessage[] = entry.messages.filter((message) => !FACT_KEYS.has(message.key));
            const result = set.winner === 'A' ? t('matchupMemoryWon') : set.winner === 'B' ? t('matchupMemoryLost') : '';
            return (
              <tbody key={set.setNumber} className="matchup-memory__set">
                <tr data-set-number={set.setNumber} data-set-verdict={entry.verdict}>
                  <th scope="row"><span className="matchup-memory__set-word">{t('matchupMemoryColSet')} </span>{set.setNumber}</th>
                  <td data-label={labels.startA}>{startLabel(set.start.A)}</td>
                  <td data-label={labels.startB}>{startLabel(set.start.B)}</td>
                  <td data-label={labels.firstServe}>{set.firstServe ? text.teamName(set.firstServe) : t('matchupMemoryUnknown')}</td>
                  <td data-label={labels.score}>{`${set.score.A}-${set.score.B}`}{result ? ` (${result})` : ''}</td>
                </tr>
                <tr className="matchup-memory__idea-row" data-set-idea={set.setNumber}>
                  <td colSpan={5} className="matchup-memory__idea" aria-label={labels.idea}>
                    {ideas.length > 0
                      ? ideas.map((message, index) => <p key={`${message.key}-${index}`} data-message-key={message.key}>{text.text(message)}</p>)
                      : <p className="matchup-muted">{t('matchupMemoryNoIdea')}</p>}
                  </td>
                </tr>
              </tbody>
            );
        })}
      </table>
      {retrospective.notes && retrospective.notes.length > 0 ? (
        <div className="matchup-memory__notes" data-set-starts-notes="true">
          {retrospective.notes.map((message, index) => <p key={`${message.key}-${index}`} className="matchup-muted" data-message-key={message.key}>{text.text(message)}</p>)}
        </div>
      ) : null}
    </div>
  );
}

interface SetStartsMemoryProps {
  project: MatchProject;
  /** The side of the team that is studied. */
  side: TeamSide;
  /** Opens the card at once (default: closed, and nothing is computed until it is opened). */
  defaultOpen?: boolean;
}

/**
 * "The starts, set by set": the read-only memory card of one match in the team data study. The
 * match is read only when the card is opened.
 */
export function SetStartsMemory({ project, side, defaultOpen = false }: SetStartsMemoryProps) {
  const [opened, setOpened] = useState(defaultOpen);
  const { view, computing, failed } = useCurrentMatchView(project, side, opened);
  const text = useMatchupText({
    names: {
      A: view?.current.dataset.names.A ?? getMatchTeamSnapshot(project, side).name,
      B: view?.current.dataset.names.B ?? getMatchTeamSnapshot(project, side === 'home' ? 'away' : 'home').name,
    },
    players: { A: view?.current.dataset.profiles.A.players, B: view?.current.dataset.profiles.B.players },
  });
  const { t } = text;
  return (
    <details
      className="matchup-card matchup-memory"
      data-set-starts-memory="true"
      open={defaultOpen || undefined}
      // Once opened the card stays computed: closing it only hides it.
      onToggle={(event) => { if (event.currentTarget.open) setOpened(true); }}
    >
      <summary className="matchup-card__title matchup-memory__summary">{t('matchupMemoryTitle')}</summary>
      <p className="matchup-card__help">{t('matchupMemoryHelp')}</p>
      {computing ? <p role="status" data-matchup-computing="true">{t('matchupNowComputing')}</p> : null}
      {failed ? <p role="alert">{t('matchupNowError')}</p> : null}
      {view ? <>
        <SetStartsTable retrospective={view.retrospective} text={text} />
        {view.current.history.unfinishedSetNumbers.map((setNumber) => (
          <p key={setNumber} className="matchup-muted">{t('matchupNowSetInProgress', { setNumber })}</p>
        ))}
      </> : null}
    </details>
  );
}
