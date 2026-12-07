// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { ChipSelect } from '@src/components/filter-chips/FilterChips';
import { evaluateStarts, normalizeRbDistribution } from '../model/constraints';
import type { Constraint, RbWeight, StartEvaluation, StartRanking } from '../model/constraints';
import type { MatchupDataset } from '../model/dataset';
import { buildRecommendation, buildTeamDiagnosis, proposeAvoidConstraints } from '../model/diagnosis';
import type { AvoidProposal } from '../model/diagnosis';
import { evaluationsOnAverage } from '../model/expected-starts';
import type { RotationIndex, TeamId } from '../model/types';
import { ConstraintsPanel, type ConstraintEditRequest } from './ConstraintsPanel';
import { KeyEncountersList } from './KeyEncountersList';
import { LineupToTranscribe } from './LineupToTranscribe';
import { MatchupCourt } from './MatchupCourt';
import { MatchupDiagnosis, type ProposalStatus } from './MatchupDiagnosis';
import { MatchupMessageList } from './MatchupMessageList';
import { MatchupWheel } from './MatchupWheel';
import { ServerTable } from './ServerTable';
import { useMatchupText } from './useMatchupText';
import './matchup.css';

export type MatchupTarget = 25 | 15;

/** What the coach chose in the panel: this is what a report saves. */
export interface MatchupSelection {
  aStart: RotationIndex;
  /**
   * True when the coach picked the start of the team (wheel, lists, "show this start"); false
   * while the panel is still showing the recommended one. Only a picked start is worth saving.
   */
  aStartChosen: boolean;
  bStart: RotationIndex;
  firstServe: TeamId;
  /** Points the set is played to: 25 or 15 in a report, the format of the match in the Matchup of one match. */
  target: number;
  constraints: Constraint[];
}

export interface MatchupPanelProps {
  /** Profiles, parameters and systems of the two teams (buildMatchupDataset). The panel does not know where they come from. */
  dataset: MatchupDataset;
  /**
   * Start of the team that chooses, when the panel opens: a start the coach picked before.
   * Default: the start the diagnosis recommends, followed until the coach picks one.
   */
  aStart?: RotationIndex;
  /** Start of the other team, when the panel opens. Default: the most likely one of `opponentStartDistribution`, else P1. */
  bStart?: RotationIndex;
  /** The requests of the coach, when the panel opens. */
  initialConstraints?: readonly Constraint[];
  firstServe: TeamId;
  /** Points the set is played to. Any length: a match can be set up with its own set and tie-break targets. */
  target: number;
  /** When given, the panel shows the choice of who serves first. */
  onFirstServeChange?: (firstServe: TeamId) => void;
  /** When given, the panel shows the choice between a set to 25 and a tie-break to 15. */
  onTargetChange?: (target: MatchupTarget) => void;
  /** How likely each start of the other team is (any scale); written beside its starts. */
  opponentStartDistribution?: ReadonlyArray<RbWeight>;
  /**
   * Give it when the start of the other team is NOT known: the six starts of the team ranked on
   * average over the usual starts of the other team, for the current first serve and set length
   * (rankStartsAgainstDistribution). The diagnosis then recommends the first start of this
   * ranking, not the best one against the single start shown on the wheel. Leave it out when the
   * coach fixed the start of the other team.
   */
  expectedRanking?: readonly StartRanking[];
  /** Names shown for the two teams. Default: the names of the dataset. */
  teamAName?: string;
  teamBName?: string;
  /**
   * The requests proposed to the coach, when the caller has its own list (the current match adds
   * those read from the serving runs). Default: the proposals of the profiles (proposeAvoidConstraints).
   */
  proposals?: readonly AvoidProposal[];
  /** Extra blocks drawn at the end of the diagnosis. */
  extraDiagnosis?: ReactNode;
  /** Called after every choice of the coach (not when the panel opens). */
  onSelectionChange?: (selection: MatchupSelection) => void;
}

function mostLikelyStart(distribution: ReadonlyArray<RbWeight> | undefined): RotationIndex {
  let best: { rb0: RotationIndex; probability: number } | null = null;
  for (const entry of normalizeRbDistribution(distribution ?? [])) {
    if (best === null || entry.probability > best.probability) best = entry;
  }
  return best?.rb0 ?? 0;
}

/**
 * The matchup of two teams: diagnosis on top, then the wheel with the key encounters, the
 * requests and "who serves against whom" on one side and the court of the 12 phases on the other,
 * then the lineup to write down. It only reads the dataset it is given: a history of matches or
 * the match in progress make no difference here.
 */
export function MatchupPanel({
  dataset, aStart: initialAStart, bStart: initialBStart, initialConstraints, firstServe, target, onFirstServeChange, onTargetChange,
  opponentStartDistribution, expectedRanking, teamAName, teamBName, extraDiagnosis, onSelectionChange, proposals: givenProposals,
}: MatchupPanelProps) {
  const nameA = teamAName ?? dataset.names.A;
  const nameB = teamBName ?? dataset.names.B;
  const profiles = dataset.profiles;
  const text = useMatchupText({ names: { A: nameA, B: nameB }, players: { A: profiles.A.players, B: profiles.B.players } });
  const { t } = text;
  const aServesFirst = firstServe === 'A';

  const [bStart, setBStart] = useState<RotationIndex>(() => initialBStart ?? mostLikelyStart(opponentStartDistribution));
  const [constraints, setConstraints] = useState<Constraint[]>(() => [...(initialConstraints ?? [])]);
  const [droppedProposals, setDroppedProposals] = useState<string[]>([]);
  const [editRequest, setEditRequest] = useState<ConstraintEditRequest | null>(null);
  const [phaseIndex, setPhaseIndex] = useState(0);

  const evaluations = useMemo<StartEvaluation[]>(() => evaluateStarts({
    A: profiles.A,
    B: profiles.B,
    rb0: bStart,
    aServesFirst,
    constraints,
    params: dataset.params,
    schemes: { ...(dataset.schemes.A ? { A: dataset.schemes.A } : {}), ...(dataset.schemes.B ? { B: dataset.schemes.B } : {}) },
    target,
    names: { A: nameA, B: nameB },
  }), [profiles, dataset.params, dataset.schemes, bStart, aServesFirst, constraints, target, nameA, nameB]);

  // With the start of the other team unknown the starts are compared on average over its usual starts.
  const onAverage = Boolean(expectedRanking && expectedRanking.length > 0);
  const judged = useMemo(() => evaluationsOnAverage(evaluations, expectedRanking), [evaluations, expectedRanking]);
  const recommendation = useMemo(
    () => buildRecommendation({ evaluations: judged, params: dataset.params, profileA: profiles.A, profileB: profiles.B }),
    [judged, dataset.params, profiles],
  );
  const diagnosis = useMemo(() => ({
    A: buildTeamDiagnosis('A', profiles.A, dataset.params),
    B: buildTeamDiagnosis('B', profiles.B, dataset.params),
  }), [profiles, dataset.params]);
  const proposals = useMemo<readonly AvoidProposal[]>(
    () => givenProposals ?? proposeAvoidConstraints({ A: profiles.A, B: profiles.B, params: dataset.params }),
    [givenProposals, profiles, dataset.params],
  );

  // The start of the team that chooses: the one the coach picked, else the recommended one.
  const [aStart, setShownAStart] = useState<RotationIndex>(() => initialAStart ?? recommendation.recommended?.ra0 ?? 0);
  const [aStartChosen, setAStartChosen] = useState(initialAStart !== undefined);
  const setAStart = (start: RotationIndex) => {
    setShownAStart(start);
    setAStartChosen(true);
  };
  // Until the coach picks a start, another first serve or set length shows its own recommended start.
  const recommendedStart = recommendation.recommended?.ra0;
  const followed = useRef({ firstServe, target });
  useEffect(() => {
    if (followed.current.firstServe === firstServe && followed.current.target === target) return;
    followed.current = { firstServe, target };
    if (!aStartChosen && recommendedStart !== undefined) setShownAStart(recommendedStart);
  }, [firstServe, target, aStartChosen, recommendedStart]);

  const analysis = (evaluations.find((evaluation) => evaluation.ra0 === aStart) ?? evaluations[0])?.analysis ?? null;

  // A new matchup (other starts, other first serve, other set length) is read from its first phase.
  useEffect(() => { setPhaseIndex(0); }, [aStart, bStart, firstServe, target]);

  const onSelectionChangeRef = useRef(onSelectionChange);
  onSelectionChangeRef.current = onSelectionChange;
  const opened = useRef(false);
  useEffect(() => {
    if (!opened.current) { opened.current = true; return; }
    onSelectionChangeRef.current?.({ aStart, aStartChosen, bStart, firstServe, target, constraints });
  }, [aStart, aStartChosen, bStart, firstServe, target, constraints]);

  const proposalStatus = useMemo(() => {
    const status: Record<string, ProposalStatus> = {};
    for (const proposal of proposals) {
      const id = proposal.constraint.id;
      status[id] = constraints.some((constraint) => constraint.id === id) ? 'accepted' : droppedProposals.includes(id) ? 'dropped' : 'proposed';
    }
    return status;
  }, [proposals, constraints, droppedProposals]);

  const likelihood = useMemo(() => normalizeRbDistribution(opponentStartDistribution ?? []), [opponentStartDistribution]);
  const bStartHint = likelihood.length === 0 ? undefined : (start: RotationIndex): string | null => {
    const entry = likelihood.find((item) => item.rb0 === start);
    return entry ? t('matchupStartLikelihood', { sets: text.formatNumber(entry.probability * 100, 0) }) : null;
  };

  const acceptProposal = (proposal: AvoidProposal) => {
    setConstraints((current) => (current.some((constraint) => constraint.id === proposal.constraint.id) ? current : [...current, proposal.constraint]));
  };
  const editProposal = (proposal: AvoidProposal) => {
    setEditRequest((current) => ({ constraint: proposal.constraint, token: (current?.token ?? 0) + 1 }));
  };
  const dropProposal = (proposal: AvoidProposal) => {
    setDroppedProposals((current) => (current.includes(proposal.constraint.id) ? current : [...current, proposal.constraint.id]));
  };

  const sample = dataset.sample;
  const noData = sample.A.rallies === 0 || sample.B.rallies === 0 || analysis === null;
  const sampleLine = (team: TeamId): string => t('matchupSampleLine', {
    team: text.teamName(team),
    matches: text.count('matches', sample[team].matches),
    sets: text.count('sets', sample[team].sets),
    rallies: text.count('rallies', sample[team].rallies),
  });

  const settings = (
    <div className="matchup__settings">
      {onFirstServeChange && (
        <div className="matchup-field" role="group" aria-label={t('matchupFirstServeLabel')}>
          <span>{t('matchupFirstServeLabel')}</span>
          <ChipSelect<TeamId>
            single
            options={[{ value: 'A', label: nameA }, { value: 'B', label: nameB }]}
            selected={[firstServe]}
            onChange={(next) => { if (next[0]) onFirstServeChange(next[0]); }}
          />
        </div>
      )}
      {onTargetChange && (
        <div className="matchup-field" role="group" aria-label={t('matchupTargetLabel')}>
          <span>{t('matchupTargetLabel')}</span>
          <ChipSelect<MatchupTarget>
            single
            options={[{ value: 25, label: t('matchupTargetSet') }, { value: 15, label: t('matchupTargetTieBreak') }]}
            selected={target === 25 || target === 15 ? [target] : []}
            onChange={(next) => { if (next[0]) onTargetChange(next[0]); }}
          />
        </div>
      )}
    </div>
  );

  return (
    <div className="matchup" data-matchup-panel="true" data-a-start={aStart} data-b-start={bStart} data-first-serve={firstServe} data-target={target}>
      <header className="matchup__header">
        <p className="matchup__intro">{t('matchupIntro', { aName: nameA, bName: nameB })}</p>
        <ul className="matchup__sample">
          <li>{sampleLine('A')}</li>
          <li>{sampleLine('B')}</li>
        </ul>
        {(sample.A.matchesWithoutData > 0 || sample.B.matchesWithoutData > 0) && (
          <p className="matchup-notice">{t('matchupSampleMissing', { matches: text.count('matches', sample.A.matchesWithoutData + sample.B.matchesWithoutData) })}</p>
        )}
        {(onFirstServeChange || onTargetChange) && settings}
      </header>

      {noData || !analysis ? (
        <p className="matchup-notice matchup-notice--strong" data-matchup-empty="true">{t('matchupNoData')}</p>
      ) : (
        <>
          <MatchupDiagnosis
            diagnosis={diagnosis}
            recommendation={recommendation}
            proposals={proposals}
            proposalStatus={proposalStatus}
            onAcceptProposal={acceptProposal}
            onEditProposal={editProposal}
            onDropProposal={dropProposal}
            onRestoreProposals={() => setDroppedProposals([])}
            selectedStart={aStart}
            onSelectStart={setAStart}
            text={text}
            onAverage={onAverage}
            extra={extraDiagnosis}
          />
          {/* The wheel and the court of the phase are seen together; on a narrow screen the court goes under the wheel. */}
          <div className="matchup__stage">
            <MatchupWheel
              analysis={analysis}
              aStart={aStart}
              bStart={bStart}
              selectedPhase={phaseIndex}
              text={text}
              onAStartChange={setAStart}
              onBStartChange={setBStart}
              onSelectPhase={setPhaseIndex}
              bStartHint={bStartHint}
            />
            <MatchupCourt analysis={analysis} phaseIndex={phaseIndex} onPhaseChange={setPhaseIndex} players={{ A: profiles.A.players, B: profiles.B.players }} text={text} />
          </div>
          <div className="matchup__columns">
            <div className="matchup__column">
              <KeyEncountersList encounters={analysis.keyEncounters} text={text} />
              <ConstraintsPanel
                constraints={constraints}
                onChange={setConstraints}
                evaluations={evaluations}
                profiles={profiles}
                selectedStart={aStart}
                onSelectStart={setAStart}
                text={text}
                editRequest={editRequest}
              />
              <ServerTable analysis={analysis} text={text} selectedPhase={phaseIndex} onSelectPhase={setPhaseIndex} />
            </div>
            <div className="matchup__column">
              <section className="matchup-card" aria-label={t('matchupSetTitle')}>
                <h3 className="matchup-card__title">{t('matchupSetTitle')}</h3>
                <MatchupMessageList messages={analysis.messages} text={text} />
              </section>
            </div>
          </div>
          <LineupToTranscribe profile={profiles.A} rotation={aStart} teamName={nameA} text={text} />
        </>
      )}
    </div>
  );
}
