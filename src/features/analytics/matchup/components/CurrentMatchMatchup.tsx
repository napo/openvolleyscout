// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMemo, useState } from 'react';
import { ChipSelect } from '@src/components/filter-chips/FilterChips';
import type { TeamSide } from '@src/domain/common/enums';
import { getMatchTeamSnapshot } from '@src/domain/match/helpers';
import type { MatchProject } from '@src/domain/match/types';
import { defaultOwnSide } from '../model/current-match-view';
import { nextSetNumberOf, nextSetPlan, type NextSetCase } from '../model/next-set';
import type { StartVariation } from '../model/reference-incastro';
import { isStreakMessage } from '../model/serving-streaks';
import { lastSetSectionSummary, nextSetSectionSummary, planStripMessages, reviewSectionSummary, setStartsSectionSummary, streaksSectionSummary } from '../model/summary';
import type { MatchupMessage, TeamId } from '../model/types';
import { FirstServeSwitch } from './FirstServeSwitch';
import { MatchupMessageList } from './MatchupMessageList';
import { MatchupPanel } from './MatchupPanel';
import { MatchupSections, matchupSectionsStorageKey, type MatchupSection } from './MatchupSections';
import { SetStartsTable } from './SetStartsMemory';
import type { MatchupText } from './matchup-text';
import { useCurrentMatchView } from './useCurrentMatchView';
import { useMatchupText } from './useMatchupText';
import './matchup.css';

interface CurrentMatchMatchupProps {
  /** The match on screen: in progress or finished. Only its completed sets are read. */
  project: MatchProject;
  /** The side of the user's team when the tab opens. Default: the team scouted athlete by athlete, else home. */
  initialSide?: TeamSide;
}

const otherSide = (side: TeamSide): TeamSide => (side === 'home' ? 'away' : 'home');

/** What changes for the user's team with each start of the other team, for one first serve. */
function SensitivityTable({ plan, text }: { plan: NextSetCase; text: MatchupText }) {
  const { t } = text;
  const nameB = text.teamName('B');
  return (
    <div className="matchup-now__sensitivity" data-sensitivity={plan.aServesFirst ? 'A' : 'B'}>
      <h4 className="matchup-card__subtitle">{t('matchupNowSensitivityTitle', { team: nameB })}</h4>
      <p className="matchup-card__help">{t('matchupNowSensitivityHelp', { team: nameB })}</p>
      <div className="matchup-table-scroll">
        <table className="matchup-table">
          <thead>
            <tr>
              <th scope="col">{t('matchupNowColOpponentStart')}</th>
              <th scope="col">{t('matchupNowColLikely')}</th>
              <th scope="col">{t('matchupNowColBestStart')}</th>
              <th scope="col">{t('matchupNowColWins')}</th>
            </tr>
          </thead>
          <tbody>
            {plan.sensitivity.map((row) => (
              <tr key={row.rb0} data-b-start={row.rb0} data-changes-best={String(row.changesBest)} className={row.isRepeat ? 'is-selected' : undefined}>
                <th scope="row">
                  {text.rotationOf(row.rb0)}
                  {row.isRepeat
                    ? <span className="matchup-badge">{t('matchupNowSameAsLast')}</span>
                    : row.setsSeen > 0 ? <span className="matchup-badge">{t('matchupNowAlreadyUsed')}</span> : null}
                </th>
                <td>{t('matchupStartLikelihood', { sets: text.formatNumber(row.probability * 100, 0) })}</td>
                <td>{text.rotationOf(row.bestRa0)}</td>
                <td data-wins="true">{text.formatNumber(row.bestWinProbA * 100, 1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** One other start the team could have chosen in the last set, with what would change on court. */
function VariationItem({ variation, text }: { variation: StartVariation; text: MatchupText }) {
  const { t } = text;
  const messagesOf = (encounters: StartVariation['appearing']): MatchupMessage[] => encounters.map((encounter) => encounter.message);
  const hasDetails = variation.appearing.length > 0 || variation.disappearing.length > 0;
  return (
    <li className="matchup-now__variation" data-variation={variation.ra0} data-variation-verdict={variation.verdict}>
      <MatchupMessageList messages={[variation.message]} text={text} />
      {hasDetails && (
        <details>
          <summary>{t('matchupNowVariationDetails', { start: text.rotationOf(variation.ra0) })}</summary>
          {variation.appearing.length > 0 && <>
            <p className="matchup-muted">{t('matchupNowVariationAppearing')}</p>
            <MatchupMessageList messages={messagesOf(variation.appearing)} text={text} />
          </>}
          {variation.disappearing.length > 0 && <>
            <p className="matchup-muted">{t('matchupNowVariationDisappearing')}</p>
            <MatchupMessageList messages={messagesOf(variation.disappearing)} text={text} />
          </>}
        </details>
      )}
    </li>
  );
}

/** The name of this screen for the detail sections the user left open. */
const SECTIONS_SCREEN = 'analysis';

/**
 * The Matchup of the match on screen, on its completed sets only. First view: the plan of the next
 * set in one or two lines (who serves first, the guess about the start of the other team) above
 * the shared Matchup panel. The rest is a detail section, closed at first: what changes if the
 * other team starts differently, the last set played with its other possible starts, what went
 * well and badly rotation by rotation, the look back set by set, the points in a row on one
 * serve. Thin container: every number and every sentence comes from the module.
 */
export function CurrentMatchMatchup({ project, initialSide }: CurrentMatchMatchupProps) {
  const [side, setSide] = useState<TeamSide>(() => initialSide ?? defaultOwnSide(project));
  // The choice of the user for the first serve, with the set it was made for; null = the rule decides.
  const [firstServeChosen, setFirstServeChosen] = useState<{ setNumber: number; team: TeamId } | null>(null);
  const { view, computing, failed } = useCurrentMatchView(project, side);

  const sideNames = useMemo(() => ({
    home: getMatchTeamSnapshot(project, 'home').name,
    away: getMatchTeamSnapshot(project, 'away').name,
  }), [project]);
  const dataset = view?.current.dataset ?? null;
  const text = useMatchupText({
    names: { A: dataset?.names.A ?? sideNames[side], B: dataset?.names.B ?? sideNames[otherSide(side)] },
    players: { A: dataset?.profiles.A.players, B: dataset?.profiles.B.players },
  });
  const { t } = text;

  const history = view?.current.history ?? null;
  const hasSets = Boolean(history && history.sets.length > 0);
  const bothTeams = Boolean(view && view.teamsWithoutData.length === 0);
  // A choice holds for the set it was made for: once that set is completed, the rule of the new set decides again.
  const nextSetNumber = history ? nextSetNumberOf(history) : null;
  const firstServeChoice = firstServeChosen && firstServeChosen.setNumber === nextSetNumber ? firstServeChosen.team : null;
  const setFirstServeChoice = (team: TeamId | null) => {
    setFirstServeChosen(team !== null && nextSetNumber !== null ? { setNumber: nextSetNumber, team } : null);
  };
  const plan = useMemo(
    () => (view && hasSets && bothTeams ? nextSetPlan(view.current.history, { dataset: view.current.dataset, firstServe: firstServeChoice }) : null),
    [view, hasSets, bothTeams, firstServeChoice],
  );

  const chooseSide = (next: TeamSide) => {
    if (next === side) return;
    setSide(next);
    // The choice named a team: with the teams swapped it is asked again.
    setFirstServeChoice(null);
  };

  const firstServe = plan?.firstServe ?? null;
  const opponent = plan?.opponent ?? null;
  // With a start the other team may not repeat, the panel judges the starts on average over its likely starts.
  const repeatIsSafe = Boolean(opponent && opponent.repeat !== null && !opponent.opponentChangedBefore);

  const review = view?.retrospective ?? null;
  // The points in a row on one serve have their own lists: here only the sentences of the rotations.
  const wentWell = review ? review.wentWell.flatMap((rotation) => rotation.pros).filter((message) => !isStreakMessage(message)) : [];
  const wentBadly = review ? review.wentBadly.flatMap((rotation) => rotation.cons).filter((message) => !isStreakMessage(message)) : [];
  const nextSetTitle = plan ? (plan.matchOver ? t('matchupNowMatchOverTitle') : t('matchupNowNextSetTitle', { setNumber: plan.setNumber })) : '';
  const reviewWarnings = review ? review.rotations.flatMap((rotation) => rotation.warnings) : [];
  const reference = view?.reference ?? null;

  const chooseFirstServe = (team: TeamId) => setFirstServeChoice(firstServe && team === firstServe.byRule ? null : team);

  // The plan of the next set in one or two lines, above the wheel.
  const planStrip = plan && firstServe ? (
    <div className="matchup-plan" role="group" aria-label={nextSetTitle} data-plan-strip={plan.matchOver ? 'none' : plan.setNumber}>
      <p className="matchup-plan__title">{nextSetTitle}</p>
      <ul className="matchup-plan__lines">
        {planStripMessages(plan).map((message, index) => (
          <li key={`${message.key}-${index}`} data-plan-line={message.key}>{text.text(message)}</li>
        ))}
      </ul>
      {/* With no first serve yet there is no wheel: the switch is here until the coach chooses. */}
      {firstServe.team === null ? <FirstServeSwitch value={null} onChange={chooseFirstServe} text={text} /> : null}
      {firstServe.overridesRule ? (
        <button type="button" className="matchup-link-button" data-back-to-rule="true" onClick={() => setFirstServeChoice(null)}>{t('matchupNowBackToRule')}</button>
      ) : null}
    </div>
  ) : null;

  const nextSetSummary = plan ? nextSetSectionSummary(plan) : null;
  const hasRuns = Boolean(review && review.runsFor.length + review.runsAgainst.length > 0);
  const sections: Array<(MatchupSection & { first?: boolean }) | null> = [
    plan && firstServe && opponent ? {
      id: 'next-set',
      first: true,
      title: nextSetTitle,
      summary: nextSetSummary ? text.text(nextSetSummary) : null,
      hideCardTitle: true,
      content: (
        <section className="matchup-card" data-next-set={plan.matchOver ? 'none' : plan.setNumber} data-match-over={String(plan.matchOver)} data-tie-break={String(plan.tieBreak)} data-set-target={plan.target} aria-label={nextSetTitle}>
          <h3 className="matchup-card__title">{nextSetTitle}</h3>
          {plan.matchOver ? <p className="matchup-card__help">{t('matchupNowMatchOverHint')}</p> : null}
          <MatchupMessageList messages={plan.messages} text={text} />
          {plan.active ? <SensitivityTable plan={plan.active} text={text} /> : (
            <div className="matchup-now__cases">
              {(['A', 'B'] as const).map((team) => {
                const servesFirst = plan.cases[team];
                return servesFirst ? (
                  <div key={team} className="matchup-now__case" data-first-serve-case={team}>
                    <h4 className="matchup-card__subtitle">{t('matchupNowIfServesFirst', { team: text.teamName(team) })}</h4>
                    <MatchupMessageList messages={servesFirst.messages} text={text} />
                    <SensitivityTable plan={servesFirst} text={text} />
                  </div>
                ) : null;
              })}
            </div>
          )}
        </section>
      ),
    } : null,
    hasSets && bothTeams && reference ? {
      id: 'last-set',
      title: t('matchupNowReferenceTitle'),
      summary: text.text(lastSetSectionSummary(reference)),
      hideCardTitle: true,
      content: (
        <section className="matchup-card" data-reference={reference.status} aria-label={t('matchupNowReferenceTitle')}>
          <h3 className="matchup-card__title">{t('matchupNowReferenceTitle')}</h3>
          <MatchupMessageList messages={reference.messages.slice(0, 1)} text={text} />
          <MatchupMessageList messages={reference.warnings} text={text} />
          {reference.variations.length > 0 ? <>
            <h4 className="matchup-card__subtitle">{t('matchupNowVariationsTitle')}</h4>
            <ul className="matchup-now__variations">
              {reference.variations.map((variation) => <VariationItem key={variation.ra0} variation={variation} text={text} />)}
            </ul>
          </> : null}
        </section>
      ),
    } : null,
    hasSets && bothTeams && review ? {
      id: 'review',
      title: t('matchupNowReviewTitle'),
      summary: text.text(reviewSectionSummary(review)),
      hideCardTitle: true,
      content: (
        <section className="matchup-card" data-review="true" aria-label={t('matchupNowReviewTitle')}>
          <h3 className="matchup-card__title">{t('matchupNowReviewTitle')}</h3>
          <p className="matchup-card__help">{t('matchupNowReviewHelp')}</p>
          <div className="matchup-now__cases">
            <div data-review-well="true">
              <h4 className="matchup-card__subtitle">{t('matchupNowWentWell')}</h4>
              <MatchupMessageList messages={wentWell} text={text} emptyText={t('matchupNowNothingToSay')} />
            </div>
            <div data-review-badly="true">
              <h4 className="matchup-card__subtitle">{t('matchupNowWentBadly')}</h4>
              <MatchupMessageList messages={wentBadly} text={text} emptyText={t('matchupNowNothingToSay')} />
            </div>
          </div>
          <MatchupMessageList messages={reviewWarnings} text={text} />
        </section>
      ),
    } : null,
    hasSets && review ? {
      id: 'set-starts',
      title: t('matchupMemoryTitle'),
      summary: text.text(setStartsSectionSummary(review)),
      hideCardTitle: true,
      content: (
        <section className="matchup-card" data-set-starts-card="true" aria-label={t('matchupMemoryTitle')}>
          <h3 className="matchup-card__title">{t('matchupMemoryTitle')}</h3>
          <p className="matchup-card__help">{t('matchupMemoryHelp')}</p>
          <SetStartsTable retrospective={review} text={text} />
        </section>
      ),
    } : null,
    hasSets && bothTeams && review ? {
      id: 'streaks',
      title: t('matchupSectionStreaks'),
      summary: text.text(streaksSectionSummary(review)),
      content: (
        <section className="matchup-card" data-streaks="true" aria-label={t('matchupSectionStreaks')}>
          {hasRuns ? (
            <div className="matchup-now__cases">
              {review.runsFor.length > 0 ? (
                <div className="matchup-now__runs" data-runs="for">
                  <h4 className="matchup-now__runs-title">{t('matchupNowRunsFor')}</h4>
                  <MatchupMessageList messages={review.runsFor} text={text} />
                </div>
              ) : null}
              {review.runsAgainst.length > 0 ? (
                <div className="matchup-now__runs" data-runs="against">
                  <h4 className="matchup-now__runs-title">{t('matchupNowRunsAgainst')}</h4>
                  <MatchupMessageList messages={review.runsAgainst} text={text} />
                </div>
              ) : null}
            </div>
          ) : <p className="matchup-muted">{text.text(streaksSectionSummary(review))}</p>}
        </section>
      ),
    } : null,
  ];
  // Without the shared panel (one team without data, first serve still to choose) the sections stand on their own.
  const sectionList = <MatchupSections sections={sections} storageKey={matchupSectionsStorageKey(SECTIONS_SCREEN)} label={t('matchupSectionsLabel')} />;

  return (
    <div className="matchup matchup-now" data-current-matchup="true" data-side={side}>
      <header className="matchup__header">
        <p className="matchup__intro">{t('matchupNowIntro')}</p>
        <div className="matchup__settings">
          <div className="matchup-field" role="group" aria-label={t('matchupNowOwnTeamLabel')} data-own-team-choice="true">
            <span>{t('matchupNowOwnTeamLabel')}</span>
            <ChipSelect<TeamSide>
              single
              options={[{ value: 'home', label: sideNames.home }, { value: 'away', label: sideNames.away }]}
              selected={[side]}
              onChange={(next) => { if (next[0]) chooseSide(next[0]); }}
            />
          </div>
        </div>
      </header>

      {computing ? <p role="status" data-matchup-computing="true">{t('matchupNowComputing')}</p> : null}
      {failed ? <p role="alert">{t('matchupNowError')}</p> : null}

      {view && history ? <>
        <div className="matchup-now__basis" data-matchup-basis="true">
          {hasSets
            ? <MatchupMessageList messages={view.current.messages} text={text} />
            : <p className="matchup-notice matchup-notice--strong" data-matchup-no-sets="true">{view.current.messages.map((message) => text.text(message)).join(' ')}</p>}
          {history.unfinishedSetNumbers.map((setNumber) => (
            <p key={setNumber} className="matchup-notice" data-set-in-progress={setNumber}>{t('matchupNowSetInProgress', { setNumber })}</p>
          ))}
          {history.sets.length === 1 ? <p className="matchup-notice" data-one-set="true">{t('matchupNowOneSetOnly')}</p> : null}
          {hasSets && view.teamsWithoutData.map((team) => (
            <p key={team} className="matchup-notice matchup-notice--strong" data-team-without-data={team}>{t('matchupNowOneTeamOnly', { team: text.teamName(team) })}</p>
          ))}
        </div>

        {plan && firstServe && opponent && dataset ? <>
          <h3 className="matchup-now__panel-title">{plan.matchOver ? t('matchupNowPanelTitleMatchOver') : t('matchupNowPanelTitle')}</h3>
          {firstServe.team ? (
            <MatchupPanel
              // Another side or one more completed set: the panel starts again from the new numbers. Another
              // first serve is only a new prop: the requests and the start the coach picked are kept.
              key={view.key}
              dataset={dataset}
              firstServe={firstServe.team}
              // Choosing what the rule says is the same as leaving the rule.
              onFirstServeChange={chooseFirstServe}
              // The same set length as the plan above: the format of the match, not a fixed 25 or 15.
              target={plan.target}
              bStart={repeatIsSafe && opponent.repeat !== null ? opponent.repeat : undefined}
              opponentStartDistribution={opponent.distribution}
              expectedRanking={repeatIsSafe ? undefined : plan.active?.ranking}
              proposals={view.proposals}
              beforeStage={planStrip}
              extraSections={sections}
              sectionsScreen={SECTIONS_SCREEN}
            />
          ) : <>
            {planStrip}
            <p className="matchup-notice" data-choose-first-serve="true">{t('matchupNowChooseFirstServe')}</p>
            {sectionList}
          </>}
        </> : sectionList}
      </> : null}
    </div>
  );
}
