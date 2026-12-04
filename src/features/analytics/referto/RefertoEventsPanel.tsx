// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMemo, useState } from 'react';
import type { TeamSide } from '@src/domain/common/enums';
import type { MatchProject } from '@src/domain/match/types';
import { useTranslation } from '@src/i18n';
import {
  emptyEndings, findRuns, setClosings, substitutionEffects, summarizeRuns, summarizeTimeouts, timeoutEffects,
  type ClosingSet, type Run, type Stretch, type SubstitutionEffect, type TimeoutEffect,
} from './referto-events-analysis';
import { POINT_ENDINGS } from './referto-point-endings';
import { Chip, Delta, EndingsBar, EndingsLegend, ENDING_LABEL, HeatCell, PercentBar, share } from './referto-visual';
import { RefertoFlowChart } from './RefertoFlowChart';
import { refertoFormations } from './referto-formations';
import type { CourtSlot } from '@src/vendor/referto/court-stats.js';
import { buildTimelines, type SetTimeline, type Team } from './referto-timeline';

export type RefertoEventsView = 'flow' | 'timeouts' | 'runs' | 'closing' | 'formations';

const percent = (part: number, total: number): string => (total > 0 ? `${Math.round((part / total) * 100)}%` : '-');
const stretchBar = (stretch: Stretch) => <PercentBar part={stretch.won} total={stretch.rallies} tone="good" />;
const stretchShare = (stretch: Stretch): number | null => share(stretch.won, stretch.rallies);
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
  const runs = useMemo(() => matches.map((match) => {
    const jerseys = new Map([...match.project.homeSelection.roster, ...match.project.awaySelection.roster].map((player) => [player.id, player.jerseyNumber]));
    return findRuns(match.timelines, undefined, (touch) => (touch.playerId ? jerseys.get(touch.playerId) : undefined));
  }), [matches]);
  const closings = useMemo(() => matches.map((match) => setClosings(match.timelines)), [matches]);

  const formationData = useMemo(() => matches.map((match) => refertoFormations(match.project, match.side)), [matches]);

  if (matches.length === 0) return <p className="referto-analysis__note">{t('refertoNoData')}</p>;

  const teamName = (team: Team) => t(team === 'own' ? 'refertoOurs' : 'refertoTheirs');

  const lastPoint = (run: Run): string => {
    const { ending, player, team } = run.last;
    if (!ending) return '-';
    const how = t(ENDING_LABEL[ending]).toLowerCase();
    if (player !== null && team) return t('refertoLastPlayer', { number: player, team: teamName(team), how });
    return t('refertoLastGeneric', { team: teamName(team ?? (run.team === 'own' ? 'other' : 'own')) });
  };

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

  if (view === 'formations') {
    const slot = (entry: CourtSlot): string => (entry.libero ? `L${entry.number ?? '?'}${entry.replaced ? ` / ${entry.replaced}` : ''}` : entry.number ? String(entry.number) : '-');
    return (
      <div className="referto-analysis__block">
        {matches.map((match, index) => {
          const data = formationData[index];
          return (
            <div key={match.project.metadata.id}>
              {many ? <h3>{label(match)}</h3> : null}
              {!data ? <p className="referto-analysis__note">{t('refertoFormNone')}</p> : (
                <>
                  <h3>{t('refertoFormTitle')}</h3>
                  <p className="referto-analysis__note">{t('refertoFormHint')}</p>
                  <table className="referto-analysis__table">
                    <thead><tr>
                      {[1, 2, 3, 4, 5, 6].map((position) => <th key={position}>P{position}</th>)}
                      <th>{t('refertoFormSetter')}</th><th>{t('refertoFormRallies')}</th><th>{t('refertoFormWon')}</th>
                    </tr></thead>
                    <tbody>
                      {data.formations.map((group) => (
                        <tr key={group.key}>
                          {group.positions.map((number, position) => <td key={position}>{number ?? '-'}</td>)}
                          <td>{group.setter ?? '-'}</td>
                          <td>{group.rallies}</td>
                          <td><PercentBar part={group.won} total={group.rallies} tone="good" /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <h3>{t('refertoFormCourtTitle')}</h3>
                  <p className="referto-analysis__note">{t('refertoFormCourtHint')}</p>
                  <table className="referto-analysis__table">
                    <thead><tr>
                      {[1, 2, 3, 4, 5, 6].map((position) => <th key={position}>P{position}</th>)}
                      <th>{t('refertoFormServer')}</th><th>{t('refertoFormRallies')}</th><th>{t('refertoFormWon')}</th>
                    </tr></thead>
                    <tbody>
                      {data.courts.map((group) => (
                        <tr key={group.key}>
                          {group.positions.map((entry, position) => <td key={position}>{slot(entry)}{entry.libero && !entry.certain ? '?' : ''}</td>)}
                          <td>{group.server ?? '-'}</td>
                          <td>{group.rallies}</td>
                          <td><PercentBar part={group.won} total={group.rallies} tone="good" /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <h3>{t('refertoDcTitle')}</h3>
                  <p className="referto-analysis__note">{t('refertoDcHint')}</p>
                  {data.doubleChanges.length === 0 ? <p className="referto-analysis__note">{t('refertoDcNone')}</p> : (
                    <table className="referto-analysis__table">
                      <thead><tr>
                        <th>{t('refertoColSet')}</th><th /><th>{t('refertoDcPlayers')}</th><th>{t('refertoDcFrom')}</th><th>{t('refertoDcTo')}</th>
                        <th>{t('refertoFormRallies')}</th><th>{t('refertoFormWon')}</th>
                      </tr></thead>
                      <tbody>
                        {data.doubleChanges.map((stretch, row) => (
                          <tr key={row}>
                            <td>{stretch.set}</td>
                            <td><Chip tone={stretch.team === 'own' ? 'good' : 'neutral'}>{teamName(stretch.team)}</Chip></td>
                            <td>{stretch.players.join(', ')}</td>
                            <td>{score(stretch.from)}</td>
                            <td>{score(stretch.to)}</td>
                            <td>{stretch.rallies}</td>
                            <td><PercentBar part={stretch.won} total={stretch.rallies} tone="good" /></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </>
              )}
            </div>
          );
        })}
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
                <td>{summary[team].stoppingARun ? <PercentBar part={summary[team].runStopped} total={summary[team].stoppingARun} tone="good" /> : '-'}</td>
                <td>{stretchBar(summary[team].before)}</td>
                <td>{stretchBar(summary[team].next)} <Delta before={stretchShare(summary[team].before)} after={stretchShare(summary[team].next)} unit=" pt" /></td>
                <td>{errorsText(summary[team].scoutedBefore)}</td>
                <td>{errorsText(summary[team].scoutedNext)} <Delta before={share(summary[team].scoutedBefore.ownErrors, summary[team].scoutedBefore.rallies)} after={share(summary[team].scoutedNext.ownErrors, summary[team].scoutedNext.rallies)} better="lower" unit=" pt" /></td>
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
                  <td>{effect.setNumber}</td><td><Chip tone={effect.team}>{teamName(effect.team)}</Chip></td><td>{score(effect.score)}</td>
                  <HeatCell value={Math.max(effect.behindBy, 0)} max={8} tone="bad">{effect.behindBy}</HeatCell>
                  <HeatCell value={effect.opponentRun} max={6} tone="bad">{effect.opponentRun || '-'}</HeatCell>
                  <td>{stretchBar(effect.before)}</td>
                  <td>{stretchBar(effect.next)} <Delta before={stretchShare(effect.before)} after={stretchShare(effect.next)} unit=" pt" /></td>
                  <td>{effect.wonNext === null ? '-' : <Chip tone={effect.wonNext ? 'good' : 'bad'}>{effect.wonNext ? '✓' : '✗'}</Chip>}</td>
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
                  <td>{effect.setNumber}</td><td><Chip tone={effect.team}>{teamName(effect.team)}</Chip></td><td>{score(effect.score)}</td>
                  <td>{t('refertoChangeText', { playerIn: effect.playerIn, playerOut: effect.playerOut })}{effect.returning ? ` (${t('refertoReturning')})` : ''}</td>
                  <td>{stretchBar(effect.before)}</td>
                  <td>{stretchBar(effect.next)} <Delta before={stretchShare(effect.before)} after={stretchShare(effect.next)} unit=" pt" /></td>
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
        <EndingsLegend />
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
                <th scope="row"><Chip tone={team}>{teamName(team)}</Chip></th>
                <HeatCell value={summary[team].count} max={Math.max(summary.own.count, summary.other.count, 1)} tone={team === 'own' ? 'good' : 'bad'} />
                <HeatCell value={summary[team].longest} max={Math.max(summary.own.longest, summary.other.longest, 1)} tone={team === 'own' ? 'good' : 'bad'}>{summary[team].longest || '-'}</HeatCell>
                <HeatCell value={summary[team].points} max={Math.max(summary.own.points, summary.other.points, 1)} tone={team === 'own' ? 'good' : 'bad'} />
                <td>{summary[team].stoppedByTimeout}</td>
                <td className="referto-analysis__wrap">{summary[team].scoutedRuns > 0 ? <EndingsBar counts={summary[team].endings} /> : t('refertoRunNoScout')}</td>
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
                <th>{t('refertoColPhase')}</th><th>{t('refertoColRotations')}</th><th>{t('refertoColServers')}</th><th>{t('refertoColLastPoint')}</th><th>{t('refertoColHowEnded')}</th>
              </tr>
            </thead>
            <tbody>
              {matches.flatMap((match, matchIndex) => runs[matchIndex].map((run: Run) => (
                <tr key={`${match.project.metadata.id}-${run.setNumber}-${run.start}`}>
                  {many ? <td>{label(match)}</td> : null}
                  <td>{run.setNumber}</td><td><Chip tone={run.team}>{teamName(run.team)}</Chip></td>
                  <HeatCell value={run.length} max={8} tone={run.team === 'own' ? 'good' : 'bad'} />
                  <td>{score(run.from)} → {score(run.to)}</td>
                  <td>{run.phases.BP > 0 ? `${t('refertoPhaseBp')} ${run.phases.BP}` : ''}{run.phases.BP > 0 && run.phases.CP > 0 ? ', ' : ''}{run.phases.CP > 0 ? `${t('refertoPhaseCp')} ${run.phases.CP}` : ''}</td>
                  <td>{Object.entries(run.rotations).map(([rotation, count]) => `P${rotation}×${count}`).join(' ') || '-'}</td>
                  <td>{run.servers.map((server) => `#${server.number}×${server.rallies}`).join(' ') || '-'}</td>
                  <td>{lastPoint(run)}</td>
                  <td className="referto-analysis__wrap">
                    {run.scouted ? <EndingsBar counts={run.endings} /> : <span className="referto-muted">{t('refertoRunNoScout')}</span>}
                    {run.timeoutDuring ? <> <Chip tone="neutral">{t('refertoRunTimeoutDuring')}</Chip></> : null}{run.timeoutAfter ? <> <Chip tone="neutral">{t('refertoRunTimeoutAfter')}</Chip></> : null}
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
              <td>{closing.setNumber}</td><td>{closing.from}</td><td>{closing.rallies}</td>
              <td>
                <span className="referto-split" title={`${closing.ownWon} - ${closing.otherWon}`}>
                  {closing.ownWon > 0 ? <span className="referto-split__own" style={{ flexGrow: closing.ownWon }}>{closing.ownWon}</span> : null}
                  {closing.otherWon > 0 ? <span className="referto-split__other" style={{ flexGrow: closing.otherWon }}>{closing.otherWon}</span> : null}
                </span>
              </td>
              <td><PercentBar part={closing.bp.won} total={closing.bp.rallies} tone="good" /></td>
              <td><PercentBar part={closing.cp.won} total={closing.cp.rallies} tone="good" /></td>
              <td>{closing.scouted
                ? <>{percent(closing.ownErrors, closing.rallies)} / {percent(closing.earlier.ownErrors, closing.earlier.rallies)} <Delta before={share(closing.earlier.ownErrors, closing.earlier.rallies)} after={share(closing.ownErrors, closing.rallies)} better="lower" unit=" pt" /></>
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
        <>
        <h4>{t('refertoClosingEndings')}</h4>
        <EndingsLegend />
        <table className="referto-analysis__table">
          <tbody>
            {([['refertoWon', totalWon], ['refertoLost', totalLost]] as const).map(([key, counts]) => (
              <tr key={key}><th scope="row">{t(key)}</th><td className="referto-analysis__wrap" style={{ width: '100%' }}><EndingsBar counts={counts} /></td></tr>
            ))}
          </tbody>
        </table>
        </>
      ) : <p className="referto-analysis__note">{t('refertoNotAllScouted')}</p>}
    </div>
  );
}
