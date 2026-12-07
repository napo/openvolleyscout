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
import {
  buildStartSummary, dataSectionSummary, diagnosisSectionSummary, encountersSectionSummary, requestsSectionSummary, serversSectionSummary,
} from '../model/summary';
import type { RotationIndex, TeamId } from '../model/types';
import { ConstraintsPanel, type ConstraintEditRequest } from './ConstraintsPanel';
import { FirstServeSwitch } from './FirstServeSwitch';
import { KeyEncountersList } from './KeyEncountersList';
import { LineupToTranscribe } from './LineupToTranscribe';
import { MatchupCourt } from './MatchupCourt';
import { MatchupDiagnosis, type ProposalStatus } from './MatchupDiagnosis';
import { MatchupMessageList } from './MatchupMessageList';
import { MatchupSections, matchupSectionsStorageKey, type MatchupSection } from './MatchupSections';
import { MatchupSummaryCard } from './MatchupSummaryCard';
import { MatchupWheel } from './MatchupWheel';
import { ServerTable } from './ServerTable';
import { StartCriteriaPanel, useStartCriteriaChoice } from './StartCriteriaPanel';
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
  /**
   * When given, the switch on the wheel card ("Serve" / "Receive": how the team starts the set)
   * changes who serves first. Without it the switch only shows the first serve it was given.
   */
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
  /** Drawn between the header and the wheel: the short plan of the screen that owns the panel (the next set of a match). */
  beforeStage?: ReactNode;
  /**
   * Detail sections of the screen that owns the panel, shown with those of the panel: closed at
   * first, each with its one-line summary. Those marked `first` come before the sections of the panel.
   */
  extraSections?: ReadonlyArray<(MatchupSection & { first?: boolean }) | null | false | undefined>;
  /** The name of the screen ("analysis", "report"): its open sections are remembered under it. Without it nothing is remembered. */
  sectionsScreen?: string;
}

function mostLikelyStart(distribution: ReadonlyArray<RbWeight> | undefined): RotationIndex {
  let best: { rb0: RotationIndex; probability: number } | null = null;
  for (const entry of normalizeRbDistribution(distribution ?? [])) {
    if (best === null || entry.probability > best.probability) best = entry;
  }
  return best?.rb0 ?? 0;
}

/**
 * The matchup of two teams. First view: who the two teams are and the set length, the wheel (with
 * the switch that says whether the team starts serving or receiving) beside the court of the
 * phase, the card "why this start" and the lineup to write down. Everything else (diagnosis, key
 * encounters, requests and the six starts, who serves against whom, the data used) is a detail
 * section, closed at first. It only reads the dataset it is given: a history of matches or the
 * match in progress make no difference here.
 */
export function MatchupPanel({
  dataset, aStart: initialAStart, bStart: initialBStart, initialConstraints, firstServe, target, onFirstServeChange, onTargetChange,
  opponentStartDistribution, expectedRanking, teamAName, teamBName, extraDiagnosis, onSelectionChange, proposals: givenProposals,
  beforeStage, extraSections, sectionsScreen,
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
  const [criteriaChoice, setCriteriaChoice] = useStartCriteriaChoice(sectionsScreen);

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

  const summary = useMemo(
    () => buildStartSummary({ recommendation, evaluations: judged, shownStart: aStart, onAverage }),
    [recommendation, judged, aStart, onAverage],
  );

  const sampleBlock = (
    <>
      <ul className="matchup__sample">
        <li>{sampleLine('A')}</li>
        <li>{sampleLine('B')}</li>
      </ul>
      {(sample.A.matchesWithoutData > 0 || sample.B.matchesWithoutData > 0) && (
        <p className="matchup-notice">{t('matchupSampleMissing', { matches: text.count('matches', sample.A.matchesWithoutData + sample.B.matchesWithoutData) })}</p>
      )}
    </>
  );

  const pendingProposals = proposals.filter((proposal) => (proposalStatus[proposal.constraint.id] ?? 'proposed') === 'proposed').length;
  const extras = (extraSections ?? []).filter((section): section is MatchupSection & { first?: boolean } => Boolean(section));
  const ownSections: MatchupSection[] = noData || !analysis ? [] : [
    {
      id: 'diagnosis',
      title: t('matchupSectionDiagnosis'),
      summary: text.text(diagnosisSectionSummary(diagnosis)),
      hideCardTitle: true,
      content: (
        <>
          <MatchupDiagnosis
            diagnosis={diagnosis}
            recommendation={recommendation}
            proposals={proposals}
            parts={['recommendation', 'teams']}
            selectedStart={aStart}
            onSelectStart={setAStart}
            text={text}
            onAverage={onAverage}
            extra={extraDiagnosis}
          />
          <section className="matchup-card" aria-label={t('matchupSetTitle')}>
            <h3 className="matchup-card__title">{t('matchupSetTitle')}</h3>
            <MatchupMessageList messages={analysis.messages} text={text} />
          </section>
        </>
      ),
    },
    {
      id: 'encounters',
      title: t('matchupEncountersTitle'),
      summary: text.text(encountersSectionSummary(analysis)),
      hideCardTitle: true,
      content: <KeyEncountersList encounters={analysis.keyEncounters} text={text} />,
    },
    {
      id: 'criteria',
      title: t('matchupCriteriaTitle'),
      summary: criteriaChoice.criteria.length === 0 ? t('matchupCriteriaSummaryNone') : t('matchupCriteriaSummary', { count: criteriaChoice.criteria.length }),
      content: (
        <StartCriteriaPanel
          dataset={dataset}
          evaluations={evaluations}
          aServesFirst={aServesFirst}
          bStart={bStart}
          target={target}
          opponentStartDistribution={opponentStartDistribution}
          names={{ A: nameA, B: nameB }}
          selectedStart={aStart}
          onSelectStart={setAStart}
          text={text}
          choice={criteriaChoice}
          onChoiceChange={setCriteriaChoice}
        />
      ),
    },
    {
      id: 'requests',
      title: t('matchupSectionRequests'),
      summary: text.text(requestsSectionSummary({ active: constraints.length, suggested: pendingProposals })),
      content: (
        <>
          <MatchupDiagnosis
            diagnosis={diagnosis}
            recommendation={recommendation}
            proposals={proposals}
            parts={['proposals']}
            proposalStatus={proposalStatus}
            onAcceptProposal={acceptProposal}
            onEditProposal={editProposal}
            onDropProposal={dropProposal}
            onRestoreProposals={() => setDroppedProposals([])}
            text={text}
          />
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
        </>
      ),
    },
    {
      id: 'servers',
      title: t('matchupServerTableTitle'),
      summary: text.text(serversSectionSummary(analysis, { A: profiles.A.players, B: profiles.B.players })),
      hideCardTitle: true,
      content: <ServerTable analysis={analysis} text={text} selectedPhase={phaseIndex} onSelectPhase={setPhaseIndex} />,
    },
    {
      id: 'data',
      title: t('matchupSectionData'),
      summary: text.text(dataSectionSummary(sample, { A: nameA, B: nameB })),
      content: <><p className="matchup__intro">{t('matchupIntro', { aName: nameA, bName: nameB })}</p>{sampleBlock}</>,
    },
  ];
  const sections = [...extras.filter((section) => section.first), ...ownSections, ...extras.filter((section) => !section.first)];

  return (
    <div className="matchup" data-matchup-panel="true" data-a-start={aStart} data-b-start={bStart} data-first-serve={firstServe} data-target={target}>
      <header className="matchup__header">
        {/* Who is who, always written: the colours are those of the two hexagons of the wheel. */}
        <div className="matchup-teams" data-matchup-teams="true">
          <p className="matchup-teams__item">
            <span className="matchup-teams__label"><span className="matchup-teamkey__swatch matchup-teamkey__swatch--a" aria-hidden="true" />{t('matchupHeaderMine')}</span>
            <strong data-team-name="A">{nameA}</strong>
          </p>
          <p className="matchup-teams__item">
            <span className="matchup-teams__label"><span className="matchup-teamkey__swatch matchup-teamkey__swatch--b" aria-hidden="true" />{t('matchupHeaderOpponent')}</span>
            <strong data-team-name="B">{nameB}</strong>
          </p>
          <div className="matchup-teams__item" role="group" aria-label={t('matchupTargetLabel')} data-set-length={target}>
            <span className="matchup-teams__label">{t('matchupTargetLabel')}</span>
            {onTargetChange ? (
              <ChipSelect<MatchupTarget>
                single
                options={[{ value: 25, label: t('matchupTargetSet') }, { value: 15, label: t('matchupTargetTieBreak') }]}
                selected={target === 25 || target === 15 ? [target] : []}
                onChange={(next) => { if (next[0]) onTargetChange(next[0]); }}
              />
            ) : <strong>{t('matchupHeaderSetTo', { target })}</strong>}
          </div>
        </div>
        <p className="matchup__credit" data-matchup-credit="true">{t('matchupCredit')}</p>
        {(noData || !analysis) && sampleBlock}
      </header>

      {beforeStage}

      {noData || !analysis ? (
        <p className="matchup-notice matchup-notice--strong" data-matchup-empty="true">{t('matchupNoData')}</p>
      ) : (
        // The wheel and the court of the phase are seen together, with the summary and the lineup; on a narrow screen one goes under the other.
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
            controls={<FirstServeSwitch value={firstServe} onChange={onFirstServeChange} text={text} />}
          />
          <MatchupCourt analysis={analysis} phaseIndex={phaseIndex} onPhaseChange={setPhaseIndex} players={{ A: profiles.A.players, B: profiles.B.players }} text={text} />
          <MatchupSummaryCard summary={summary} text={text} onShowRecommended={setAStart} />
          <LineupToTranscribe profile={profiles.A} rotation={aStart} teamName={nameA} text={text} compact />
        </div>
      )}

      <MatchupSections sections={sections} storageKey={sectionsScreen ? matchupSectionsStorageKey(sectionsScreen) : undefined} label={t('matchupSectionsLabel')} />
    </div>
  );
}
