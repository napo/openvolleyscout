// SPDX-License-Identifier: AGPL-3.0-or-later
import type { StartSummary } from '../model/summary';
import type { RotationIndex } from '../model/types';
import type { MatchupText } from './matchup-text';

interface MatchupSummaryCardProps {
  summary: StartSummary;
  text: MatchupText;
  /** Shows the recommended start on the wheel again, when the coach is looking at another one. */
  onShowRecommended?: (start: RotationIndex) => void;
}

/**
 * "Why this start": the start, how often it wins the set, the main reason and the best other
 * choice, in at most three lines. When the starts are worth the same the summary suggests no start
 * (summary.recommendedStart is null): there is no button to go back to one.
 */
export function MatchupSummaryCard({ summary, text, onShowRecommended }: MatchupSummaryCardProps) {
  const { t } = text;
  const recommended = summary.recommendedStart;
  return (
    <section className="matchup-card matchup-summary" aria-label={t('matchupSummaryTitle')} data-matchup-summary="true" data-summary-equivalent={summary.equivalent ? 'true' : undefined}>
      <h3 className="matchup-card__title">{t('matchupSummaryTitle')}</h3>
      <ol className="matchup-summary__lines">
        {summary.lines.map((line, index) => (
          <li key={`${line.key}-${index}`} className={`matchup-summary__line matchup-summary__line--${line.tone}`} data-summary-line={line.key}>{text.text(line)}</li>
        ))}
      </ol>
      {!summary.showsRecommended && recommended !== null && onShowRecommended ? (
        <button type="button" className="btn-secondary btn-small" data-summary-recommended={recommended} onClick={() => onShowRecommended(recommended)}>
          {t('matchupSummaryBackToRecommended', { start: text.rotationOf(recommended) })}
        </button>
      ) : null}
    </section>
  );
}
