// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ReactNode } from 'react';
import type { AvoidProposal, Recommendation, RecommendedStart, TeamDiagnosis } from '../model/diagnosis';
import { isRealStrength } from '../model/summary';
import type { MatchupMessage, RotationIndex, TeamId } from '../model/types';
import { MatchupMessageList } from './MatchupMessageList';
import { describeConstraint } from './constraint-text';
import type { MatchupText } from './matchup-text';

export type ProposalStatus = 'proposed' | 'accepted' | 'dropped';

/** The blocks of the diagnosis: the recommended start with its reasons, the suggested requests, the strong and weak points of the two teams. */
export type DiagnosisPart = 'recommendation' | 'proposals' | 'teams';
const ALL_PARTS: readonly DiagnosisPart[] = ['recommendation', 'proposals', 'teams'];

interface MatchupDiagnosisProps {
  diagnosis: { A: TeamDiagnosis; B: TeamDiagnosis };
  recommendation: Recommendation;
  proposals: readonly AvoidProposal[];
  /** What the coach did with each proposal, by the id of its constraint; 'proposed' when missing. */
  proposalStatus?: Readonly<Record<string, ProposalStatus>>;
  onAcceptProposal?: (proposal: AvoidProposal) => void;
  onEditProposal?: (proposal: AvoidProposal) => void;
  onDropProposal?: (proposal: AvoidProposal) => void;
  /** Puts the dropped proposals back in the list. */
  onRestoreProposals?: () => void;
  selectedStart?: RotationIndex;
  onSelectStart?: (start: RotationIndex) => void;
  text: MatchupText;
  /** True when the starts are compared on average over the usual starts of the other team: the diagnosis says so. */
  onAverage?: boolean;
  /** Extra blocks of the caller, drawn at the end of the diagnosis (for example the opponent's usual starts). */
  extra?: ReactNode;
  /** The blocks to draw, when a screen shows them in different places. Default: all of them. */
  parts?: readonly DiagnosisPart[];
}

const STATEMENT_KEYS = new Set([
  'matchup.diagnosis.recommended', 'matchup.diagnosis.bestByAHair', 'matchup.diagnosis.bestSmallSample', 'matchup.diagnosis.alternative',
]);

/**
 * The diagnosis on top of the matchup: the recommended start with its reasons (or the plain
 * statement that the starts are worth the same), the proposals of requests, and the strong and
 * weak points of the two teams. A doubt about the data is always written, never hidden.
 */
export function MatchupDiagnosis({
  diagnosis, recommendation, proposals, proposalStatus = {}, onAcceptProposal, onEditProposal, onDropProposal, onRestoreProposals,
  selectedStart, onSelectStart, text, onAverage = false, extra, parts = ALL_PARTS,
}: MatchupDiagnosisProps) {
  const { t } = text;
  const find = (key: string): MatchupMessage | undefined => recommendation.messages.find((message) => message.key === key);
  const doubt = find('matchup.diagnosis.notSignificant');
  const headline = find('matchup.diagnosis.recommended') ?? find('matchup.diagnosis.bestByAHair') ?? find('matchup.diagnosis.bestSmallSample');
  const alternativeLine = find('matchup.diagnosis.alternative');
  const others = recommendation.messages.filter((message) => message !== doubt && !STATEMENT_KEYS.has(message.key));

  const startBlock = (start: RecommendedStart | null, title: string, line: MatchupMessage | undefined, kind: 'recommended' | 'alternative') => {
    if (!start) return null;
    const label = text.rotationOf(start.ra0);
    const selected = selectedStart === start.ra0;
    return (
      <div className={`matchup-diagnosis__start matchup-diagnosis__start--${kind}`} data-diagnosis-start={kind} data-start={start.ra0}>
        <h4 className="matchup-card__subtitle">{title} <span className="matchup-diagnosis__start-label">{label}</span></h4>
        {line && <p className="matchup-diagnosis__line">{text.text(line)}</p>}
        <MatchupMessageList messages={start.reasons} text={text} />
        {onSelectStart && (
          // Never disabled: a button that disables itself when pressed loses the keyboard focus.
          <button type="button" className="btn-secondary btn-small" onClick={() => { if (!selected) onSelectStart(start.ra0); }} aria-pressed={selected}>
            {selected ? t('matchupStartShown', { start: label }) : t('matchupShowStart', { start: label })}
          </button>
        )}
      </div>
    );
  };

  const visible = proposals.filter((proposal) => (proposalStatus[proposal.constraint.id] ?? 'proposed') !== 'dropped');
  const dropped = proposals.length - visible.length;

  const teamBlock = (team: TeamId) => {
    const data = diagnosis[team];
    const name = text.teamName(team);
    const groups: Array<{ key: string; title: string; messages: MatchupMessage[] }> = [
      { key: 'strengths', title: t('matchupDiagnosisStrengths'), messages: data.strengths.filter(isRealStrength) },
      { key: 'weaknesses', title: t('matchupDiagnosisWeaknesses'), messages: data.weaknesses },
      { key: 'servers', title: t('matchupDiagnosisServers'), messages: data.dangerousServers },
      { key: 'reception', title: t('matchupDiagnosisWeakReception'), messages: data.weakReception },
    ];
    const empty = groups.every((group) => group.messages.length === 0);
    return (
      <div className="matchup-diagnosis__team" data-diagnosis-team={team} key={team}>
        <h4 className="matchup-diagnosis__team-name">{name}</h4>
        {!data.reliableEnough && <p className="matchup-notice" data-low-data={team}>{t('matchupDiagnosisFewData', { team: name })}</p>}
        {empty ? <p className="matchup-muted">{t('matchupDiagnosisNothing', { team: name })}</p> : groups.filter((group) => group.messages.length > 0).map((group) => (
          <div key={group.key} className="matchup-diagnosis__group">
            <h5 className="matchup-diagnosis__group-title">{group.title}</h5>
            <MatchupMessageList messages={group.messages} text={text} />
          </div>
        ))}
      </div>
    );
  };

  const shows = (part: DiagnosisPart): boolean => parts.includes(part);
  // The suggested requests alone (beside the requests of the coach) are a block of their own, with their own name.
  const proposalsOnly = shows('proposals') && !shows('recommendation') && !shows('teams');
  if (proposalsOnly && proposals.length === 0) return null;

  return (
    <section className="matchup-card matchup-diagnosis" aria-label={proposalsOnly ? t('matchupProposalsTitle') : t('matchupDiagnosisTitle')}>
      {!proposalsOnly && <h3 className="matchup-card__title">{t('matchupDiagnosisTitle')}</h3>}

      {shows('recommendation') && <div className="matchup-diagnosis__recommendation" data-recommendation={recommendation.kind}>
        {doubt && <p className="matchup-notice matchup-notice--strong" role="status" data-not-significant="true">{text.text(doubt)}</p>}
        <div className="matchup-diagnosis__starts">
          {startBlock(recommendation.recommended, recommendation.kind === 'clear' ? t('matchupDiagnosisRecommended') : t('matchupDiagnosisBestSoFar'), headline, 'recommended')}
          {startBlock(recommendation.alternative, t('matchupDiagnosisAlternative'), alternativeLine, 'alternative')}
        </div>
        {onAverage && recommendation.recommended && (
          <p className="matchup-muted" data-recommendation-average="true">{t('matchupDiagnosisOnAverage', { bName: text.teamName('B') })}</p>
        )}
        <MatchupMessageList messages={others} text={text} />
      </div>}

      {shows('proposals') && proposals.length > 0 && (
        <div className="matchup-diagnosis__proposals">
          <h4 className="matchup-card__subtitle">{t('matchupProposalsTitle')}</h4>
          <p className="matchup-card__help">{t('matchupProposalsHelp')}</p>
          <ul className="matchup-diagnosis__proposal-list">
            {visible.map((proposal) => {
              const accepted = proposalStatus[proposal.constraint.id] === 'accepted';
              return (
                <li key={proposal.constraint.id} className="matchup-diagnosis__proposal" data-proposal={proposal.constraint.id} data-proposal-status={accepted ? 'accepted' : 'proposed'}>
                  <p className="matchup-diagnosis__proposal-what">{describeConstraint(proposal.constraint, text)}</p>
                  {/* A request with more than one source (a serving run and the rates) gives every reason: each explains some of its rotations. */}
                  {(proposal.reasons && proposal.reasons.length > 0 ? proposal.reasons : [proposal.reason]).map((reason, index) => (
                    <p key={`${reason.key}-${index}`} className="matchup-muted" data-proposal-reason={reason.key}>{text.text(reason)}</p>
                  ))}
                  {accepted ? (
                    <p className="matchup-badge matchup-badge--good">{t('matchupProposalAccepted')}</p>
                  ) : (
                    <div className="matchup-actions">
                      {onAcceptProposal && <button type="button" className="btn-secondary btn-small" onClick={() => onAcceptProposal(proposal)}>{t('matchupProposalAccept')}</button>}
                      {onEditProposal && <button type="button" className="btn-secondary btn-small" onClick={() => onEditProposal(proposal)}>{t('matchupProposalEdit')}</button>}
                      {onDropProposal && <button type="button" className="btn-secondary btn-small" onClick={() => onDropProposal(proposal)}>{t('matchupProposalDrop')}</button>}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          {dropped > 0 && onRestoreProposals && (
            <button type="button" className="matchup-link-button" onClick={onRestoreProposals}>{t('matchupProposalsRestore', { count: dropped })}</button>
          )}
        </div>
      )}

      {shows('teams') && (
        <div className="matchup-diagnosis__teams">
          {teamBlock('A')}
          {teamBlock('B')}
        </div>
      )}
      {extra}
    </section>
  );
}
