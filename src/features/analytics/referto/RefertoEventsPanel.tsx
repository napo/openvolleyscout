// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMemo, useState } from 'react';
import type { TeamSide } from '@src/domain/common/enums';
import type { MatchProject } from '@src/domain/match/types';
import { useTranslation, type TranslationKey } from '@src/i18n';
import {
  emptyEndings, findRuns, setClosings, substitutionEffects, summarizeRuns, summarizeTimeouts, timeoutEffects,
  type ClosingSet, type EndingCounts, type Run, type Stretch, type SubstitutionEffect, type TimeoutEffect,
} from './referto-events-analysis';
import { POINT_ENDINGS, type PointEnding } from './referto-point-endings';
import { RefertoFlowChart } from './RefertoFlowChart';
import { buildTimelines, type SetTimeline, type Team } from './referto-timeline';

const ENDING_LABEL: Record<PointEnding, TranslationKey> = {
  ace: 'refertoEndingAce',
  attack: 'refertoEndingAttack',
  block: 'refertoEndingBlock',
  serve_error: 'refertoEndingServeError',
  receive_error: 'refertoEndingReceiveError',
  attack_error: 'refertoEndingAttackError',
  other_error: 'refertoEndingOther',
  unknown: 'refertoEndingUnknown',
};

export type RefertoEventsView = 'flow' | 'timeouts' | 'runs' | 'closing';

const percent = (part: number, total: number): string => (total > 0 ? `${Math.round((part / total) * 100)}%` : '-');
const stretchText = (stretch: Stretch): string => (stretch.rallies > 0 ? `${stretch.won}/${stretch.rallies} (${percent(stretch.won, stretch.rallies)})` : '-');
const errorsText = (stretch: Stretch): string => (stretch.rallies > 0 ? `${stretch.ownErrors}/${stretch.rallies}` : '-');
const score = (value: { own: number; other: number }): string => `${value.own}-${value.other}`;

interface MatchTimelines {
  project: MatchProject;
  side: TeamSide;
  timelines: SetTimeline[];
}

/** Time-outs and substitutions, runs and the closing of the sets: the scoresheet's events with the scouting of the same rallies. */
export function RefertoEventsPanel({ projects, sideOf, view }: {
  projects: readonly MatchProject[];
  sideOf: (project: MatchProject) => TeamSide;
  view: RefertoEventsView;
}) {
  const { t } = useTranslation();
  const matches = useMemo(() => projects.flatMap((project): MatchTimelines[] => {
    const side = sideOf(project);
    const timelines = project.referto ? buildTimelines(project, side) : null;
    return timelines ? [{ project, side, timelines }] : [];
  }), [projects, sideOf]);
  const many = matches.length > 1;
  const [flowMatch, setFlowMatch] = useState(0);
  const [flowSet, setFlowSet] = useState(1);
  const label = (match: MatchTimelines): string => `${match.project.homeTeam.name} - ${match.project.awayTeam.name}`;

  const timeouts = useMemo(() => matches.map((match) => timeoutEffects(match.timelines)), [matches]);
  const substitutions = useMemo(() => matches.map((match) => {
    const selection = match.project[match.side === 'home' ? 'homeSelection' : 'awaySelection'];
    const jerseys = new Map(selection.roster.map((player) => [player.id, player.jerseyNumber]));
    return substitutionEffects(match.timelines, (touch) => (touch.playerId ? jerseys.get(touch.playerId) : undefined));
  }), [matches]);
  const runs = useMemo(() => matches.map((match) => findRuns(match.timelines)), [matches]);
  const closings = useMemo(() => matches.map((match) => setClosings(match.timelines)), [matches]);

  if (matches.length === 0) return <p className="referto-analysis__note">{t('refertoNoData')}</p>;

  const teamName = (team: Team) => t(team === 'own' ? 'refertoOurs' : 'refertoTheirs');
  const endingsText = (endings: EndingCounts): string => POINT_ENDINGS.filter((ending) => endings[ending] > 0).map((ending) => `${endings[ending]} ${t(ENDING_LABEL[ending]).toLowerCase()}`).join(', ');

  if (view === 'flow') {
    const match = matches[Math.min(flowMatch, matches.length - 1)];
    const timeline = match.timelines.find((candidate) => candidate.setNumber === flowSet) ?? match.timelines[0];
    return (
      <div className="referto-analysis__block">
        <h3>{t('refertoFlowTitle')}</h3>
        <p className="referto-analysis__note">{t('refertoFlowHint')}</p>
        <div className="referto-analysis__chooser">
          {many ? (
            <label>{t('refertoColMatch')}{' '}
              <select value={flowMatch} onChange={(event) => { setFlowMatch(Number(event.target.value)); setFlowSet(1); }}>
                {matches.map((entry, index) => <option key={entry.project.metadata.id} value={index}>{label(entry)}</option>)}
              </select>
            </label>
          ) : null}
          <label>{t('refertoColSet')}{' '}
            <select value={timeline.setNumber} onChange={(event) => setFlowSet(Number(event.target.value))}>
              {match.timelines.map((entry) => <option key={entry.setNumber} value={entry.setNumber}>{entry.setNumber}</option>)}
            </select>
          </label>
        </div>
        <RefertoFlowChart key={`${match.project.metadata.id}-${timeline.setNumber}`} timeline={timeline} />
      </div>
    );
  }

  if (view === 'timeouts') {
    const all = timeouts.flat();
    const summary = summarizeTimeouts(all);
    const subs = substitutions.flat();
    return (
      <div className="referto-analysis__block">
        <h3>{t('refertoTimeoutsTitle')}</h3>
        <p className="referto-analysis__note">{t('refertoTimeoutsHint')}</p>
        <table className="referto-analysis__table">
          <thead>
            <tr>
              <th>{t('refertoColTeam')}</th><th>{t('refertoColCalls')}</th><th>{t('refertoColAfterRun')}</th><th>{t('refertoColRunStopped')}</th>
              <th>{t('refertoColBefore5')}</th><th>{t('refertoColNext5')}</th><th>{t('refertoColErrBefore')}</th><th>{t('refertoColErrNext')}</th>
            </tr>
          </thead>
          <tbody>
            {(['own', 'other'] as const).map((team) => (
              <tr key={team}>
                <th scope="row">{teamName(team)}</th>
                <td>{summary[team].calls}</td>
                <td>{summary[team].stoppingARun}</td>
                <td>{summary[team].stoppingARun ? `${summary[team].runStopped}/${summary[team].stoppingARun}` : '-'}</td>
                <td>{stretchText(summary[team].before)}</td>
                <td>{stretchText(summary[team].next)}</td>
                <td>{errorsText(summary[team].scoutedBefore)}</td>
                <td>{errorsText(summary[team].scoutedNext)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {all.length > 0 ? (
          <table className="referto-analysis__table">
            <caption>{t('refertoTimeoutList')}</caption>
            <thead>
              <tr>
                {many ? <th>{t('match')}</th> : null}
                <th>{t('refertoColSet')}</th><th>{t('refertoColTeam')}</th><th>{t('refertoColScore')}</th><th>{t('refertoColBehind')}</th><th>{t('refertoColRun')}</th>
                <th>{t('refertoColBefore5')}</th><th>{t('refertoColNext5')}</th><th>{t('refertoColWonNext')}</th>
              </tr>
            </thead>
            <tbody>
              {matches.flatMap((match, matchIndex) => timeouts[matchIndex].map((effect: TimeoutEffect) => (
                <tr key={`${match.project.metadata.id}-${effect.setNumber}-${effect.team}-${effect.after}`}>
                  {many ? <td>{label(match)}</td> : null}
                  <td>{effect.setNumber}</td><td>{teamName(effect.team)}</td><td>{score(effect.score)}</td>
                  <td>{effect.behindBy}</td><td>{effect.opponentRun || '-'}</td>
                  <td>{stretchText(effect.before)}</td><td>{stretchText(effect.next)}</td>
                  <td>{effect.wonNext === null ? '-' : effect.wonNext ? '✓' : '✗'}</td>
                </tr>
              )))}
            </tbody>
          </table>
        ) : <p className="referto-analysis__note">{t('refertoNoTimeouts')}</p>}

        <h3>{t('refertoSubsTitle')}</h3>
        <p className="referto-analysis__note">{t('refertoSubsHint')}</p>
        {subs.length > 0 ? (
          <table className="referto-analysis__table">
            <thead>
              <tr>
                {many ? <th>{t('match')}</th> : null}
                <th>{t('refertoColSet')}</th><th>{t('refertoColTeam')}</th><th>{t('refertoColScore')}</th><th>{t('refertoColChange')}</th>
                <th>{t('refertoColBefore5')}</th><th>{t('refertoColNext5')}</th><th>{t('refertoColStint')}</th>
              </tr>
            </thead>
            <tbody>
              {matches.flatMap((match, matchIndex) => substitutions[matchIndex].map((effect: SubstitutionEffect) => (
                <tr key={`${match.project.metadata.id}-${effect.setNumber}-${effect.team}-${effect.after}-${effect.playerIn}`}>
                  {many ? <td>{label(match)}</td> : null}
                  <td>{effect.setNumber}</td><td>{teamName(effect.team)}</td><td>{score(effect.score)}</td>
                  <td>{t('refertoChangeText', { playerIn: effect.playerIn, playerOut: effect.playerOut })}{effect.returning ? ` (${t('refertoReturning')})` : ''}</td>
                  <td>{stretchText(effect.before)}</td><td>{stretchText(effect.next)}</td>
                  <td>{effect.stint
                    ? t('refertoStintText', {
                      rallies: effect.stint.rallies, kills: effect.stint.kills, errors: effect.stint.attackErrors, attacks: effect.stint.attacks,
                      good: effect.stint.goodReceptions, receptions: effect.stint.receptions,
                    })
                    : '-'}</td>
                </tr>
              )))}
            </tbody>
          </table>
        ) : <p className="referto-analysis__note">{t('refertoNoSubs')}</p>}
        {matches.some((match) => match.timelines.some((timeline) => !timeline.scouted)) ? <p className="referto-analysis__note">{t('refertoNotAllScouted')}</p> : null}
      </div>
    );
  }

  if (view === 'runs') {
    const all = runs.flat();
    const summary = summarizeRuns(all);
    return (
      <div className="referto-analysis__block">
        <h3>{t('refertoRunsTitle')}</h3>
        <p className="referto-analysis__note">{t('refertoRunsHint')}</p>
        <table className="referto-analysis__table">
          <thead>
            <tr>
              <th>{t('refertoColRunTeam')}</th><th>{t('refertoColRuns')}</th><th>{t('refertoColLongest')}</th><th>{t('refertoColPoints')}</th>
              <th>{t('refertoColTimeoutRuns')}</th><th>{t('refertoColHowEnded')}</th>
            </tr>
          </thead>
          <tbody>
            {(['own', 'other'] as const).map((team) => (
              <tr key={team}>
                <th scope="row">{teamName(team)}</th>
                <td>{summary[team].count}</td><td>{summary[team].longest || '-'}</td><td>{summary[team].points}</td>
                <td>{summary[team].stoppedByTimeout}</td>
                <td className="referto-analysis__wrap">{summary[team].scoutedRuns > 0 ? endingsText(summary[team].endings) : t('refertoRunNoScout')}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {all.length > 0 ? (
          <table className="referto-analysis__table">
            <thead>
              <tr>
                {many ? <th>{t('match')}</th> : null}
                <th>{t('refertoColSet')}</th><th>{t('refertoColRunTeam')}</th><th>{t('refertoColLength')}</th><th>{t('refertoColFromTo')}</th>
                <th>{t('refertoColPhase')}</th><th>{t('refertoColRotations')}</th><th>{t('refertoColServers')}</th><th>{t('refertoColHowEnded')}</th>
              </tr>
            </thead>
            <tbody>
              {matches.flatMap((match, matchIndex) => runs[matchIndex].map((run: Run) => (
                <tr key={`${match.project.metadata.id}-${run.setNumber}-${run.start}`}>
                  {many ? <td>{label(match)}</td> : null}
                  <td>{run.setNumber}</td><td>{teamName(run.team)}</td><td>{run.length}</td>
                  <td>{score(run.from)} → {score(run.to)}</td>
                  <td>{run.phases.BP > 0 ? `${t('refertoPhaseBp')} ${run.phases.BP}` : ''}{run.phases.BP > 0 && run.phases.CP > 0 ? ', ' : ''}{run.phases.CP > 0 ? `${t('refertoPhaseCp')} ${run.phases.CP}` : ''}</td>
                  <td>{Object.entries(run.rotations).map(([rotation, count]) => `P${rotation}×${count}`).join(' ') || '-'}</td>
                  <td>{run.servers.map((server) => `#${server.number}×${server.rallies}`).join(' ') || '-'}</td>
                  <td className="referto-analysis__wrap">
                    {run.scouted ? endingsText(run.endings) : t('refertoRunNoScout')}
                    {run.timeoutDuring ? ` · ${t('refertoRunTimeoutDuring')}` : ''}{run.timeoutAfter ? ` · ${t('refertoRunTimeoutAfter')}` : ''}
                  </td>
                </tr>
              )))}
            </tbody>
          </table>
        ) : <p className="referto-analysis__note">{t('refertoNoRuns')}</p>}
      </div>
    );
  }

  const rows = matches.flatMap((match, matchIndex) => closings[matchIndex].map((closing: ClosingSet) => ({ match, closing })));
  const totalWon = emptyEndings();
  const totalLost = emptyEndings();
  for (const { closing } of rows) for (const ending of POINT_ENDINGS) { totalWon[ending] += closing.won[ending]; totalLost[ending] += closing.lost[ending]; }
  const scoutedRows = rows.filter(({ closing }) => closing.scouted);
  return (
    <div className="referto-analysis__block">
      <h3>{t('refertoClosingTitle')}</h3>
      <p className="referto-analysis__note">{t('refertoClosingHint')}</p>
      <table className="referto-analysis__table">
        <thead>
          <tr>
            {many ? <th>{t('match')}</th> : null}
            <th>{t('refertoColSet')}</th><th>{t('refertoColFrom')}</th><th>{t('refertoColRallies')}</th><th>{t('refertoColWonLost')}</th>
            <th>{t('refertoPhaseBp')}</th><th>{t('refertoPhaseCp')}</th><th>{t('refertoColErrorsRate')}</th><th>{t('refertoColLast')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ match, closing }) => (
            <tr key={`${match.project.metadata.id}-${closing.setNumber}`}>
              {many ? <td>{label(match)}</td> : null}
              <td>{closing.setNumber}</td><td>{closing.from}</td><td>{closing.rallies}</td><td>{closing.ownWon} - {closing.otherWon}</td>
              <td>{closing.bp.rallies ? `${closing.bp.won}/${closing.bp.rallies}` : '-'}</td>
              <td>{closing.cp.rallies ? `${closing.cp.won}/${closing.cp.rallies}` : '-'}</td>
              <td>{closing.scouted
                ? `${percent(closing.ownErrors, closing.rallies)} / ${percent(closing.earlier.ownErrors, closing.earlier.rallies)}`
                : '-'}</td>
              <td>{closing.lastPoint
                ? t('refertoLastText', {
                  team: teamName(closing.lastPoint.winner),
                  how: closing.lastPoint.ending ? t(ENDING_LABEL[closing.lastPoint.ending]).toLowerCase() : t('refertoRunNoScout'),
                })
                : '-'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {scoutedRows.length > 0 ? (
        <table className="referto-analysis__table">
          <caption>{t('refertoClosingEndings')}</caption>
          <thead>
            <tr><th />{POINT_ENDINGS.map((ending) => <th key={ending}>{t(ENDING_LABEL[ending])}</th>)}</tr>
          </thead>
          <tbody>
            {([['refertoWon', totalWon], ['refertoLost', totalLost]] as const).map(([key, counts]) => (
              <tr key={key}><th scope="row">{t(key)}</th>{POINT_ENDINGS.map((ending) => <td key={ending}>{counts[ending]}</td>)}</tr>
            ))}
          </tbody>
        </table>
      ) : <p className="referto-analysis__note">{t('refertoNotAllScouted')}</p>}
    </div>
  );
}
