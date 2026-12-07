// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The printable pages of the Matchup chosen in a report: wheel, court of the phases, sentences,
// requests and the lineup to write down, as SVG pages (A4). Pure: it only puts the saved choices,
// the dataset and the translated labels into the shared renderers.
//
// NOT wired into the booklet yet: the report PDF does not call this. When it is wired, pass the
// print theme of the report as `labels.theme`.

import { describeConstraint, describeMeasure } from '@src/features/analytics/matchup/components/constraint-text';
import { courtRotationLabels } from '@src/features/analytics/matchup/components/phase-tip';
import type { MatchupText } from '@src/features/analytics/matchup/components/matchup-text';
import { measureConstraint, type Constraint } from '@src/features/analytics/matchup/model/constraints';
import { matchupAnalysisInput, type MatchupDataset } from '@src/features/analytics/matchup/model/dataset';
import { analyzeMatchup, type MatchupPhase } from '@src/features/analytics/matchup/model/incastro';
import {
  buildLineupSheetData,
  renderMatchupPagesSvg,
  type CourtLabels,
  type MatchupPageLine,
  type MatchupPagePhase,
  type MatchupPageSection,
  type MatchupSvgTheme,
} from '@src/features/analytics/matchup/model/svg';
import { ROTATION_INDEXES } from '@src/features/analytics/matchup/model/types';
import type { MatchupMessage, RoleGroup, RotationIndex, TeamId } from '@src/features/analytics/matchup/model/types';

/** The choices the pages are drawn for (the MatchupSelection of the shared panel has this shape). */
export interface MatchupReportSelection {
  aStart: RotationIndex;
  bStart: RotationIndex;
  firstServe: TeamId;
  target: 25 | 15;
  constraints?: readonly Constraint[];
}

export interface MatchupReportPageLabels {
  /** The text helper of the matchup screens (createMatchupText), bound to the language of the PDF. */
  text: MatchupText;
  /** Title of the pages; the subtitle (the two starts and the first serve) is written by this function. */
  title: string;
  /** Small line at the bottom of every page. */
  footer?: string;
  /** 'first' prints the first phase only, 'all' the twelve phases on the following pages. Default 'all'. */
  phases?: 'first' | 'all';
  theme?: Partial<MatchupSvgTheme> | null;
}

const ROLES: readonly RoleGroup[] = ['setter', 'outside', 'opposite', 'middle', 'libero'];
const OUTCOME_KEYS = { positive: 'matchupOutcomePositive', neutral: 'matchupOutcomeNeutral', negative: 'matchupOutcomeNegative' } as const;
const RELIABILITY_KEYS = { low: 'matchupReliabilityLow', medium: 'matchupReliabilityMedium', high: 'matchupReliabilityHigh' } as const;
const TONES = { pro: 'pro', con: 'con' } as const;

const lineOf = (message: MatchupMessage, text: MatchupText): MatchupPageLine => {
  const tone = TONES[message.tone as keyof typeof TONES] ?? 'info';
  return { text: text.text(message), tone };
};

function phaseTitleOf(phase: MatchupPhase, text: MatchupText): string {
  const params = phase.titleParams;
  return text.t(params.aPhase === 'BP' ? 'matchupPhaseTitleAServes' : 'matchupPhaseTitleAReceives', {
    aName: params.aName,
    bName: params.bName,
    aRotation: text.rotationLabel(params.aSetterPosition),
    bRotation: text.rotationLabel(params.bSetterPosition),
  });
}

/**
 * The SVG pages of the chosen matchup, ready for the booklet of the report (one string for each
 * A4 page). Empty when one of the two teams has no rally: there is nothing to draw.
 */
export function buildMatchupReportPages(selection: MatchupReportSelection, dataset: MatchupDataset, labels: MatchupReportPageLabels): string[] {
  const { text } = labels;
  const { t } = text;
  if (dataset.sample.A.rallies === 0 || dataset.sample.B.rallies === 0) return [];
  const analysis = analyzeMatchup(matchupAnalysisInput(dataset, {
    ra0: selection.aStart,
    rb0: selection.bStart,
    aServesFirst: selection.firstServe === 'A',
    target: selection.target,
  }));
  const names = dataset.names;
  const players = { A: dataset.profiles.A.players, B: dataset.profiles.B.players };
  const aStartLabel = text.rotationOf(selection.aStart);
  const courtLabels: CourtLabels = {
    net: t('matchupNet'),
    actions: { receiving: t('matchupCourtReceiving'), serving: t('matchupCourtServing') },
    roles: Object.fromEntries(ROLES.map((role) => [role, text.roleLabel(role)])),
    setterFront: t('matchupCourtSetterFront'),
    backRowAttack: t('matchupCourtBackRowAttack', { jerseys: '{{jerseys}}' }),
  };
  const pagePhase = (phase: MatchupPhase): MatchupPagePhase => {
    const title = phaseTitleOf(phase, text);
    return {
      court: { phase, names, players, labels: { ...courtLabels, title, description: title, ...courtRotationLabels(phase, names, text) }, theme: labels.theme },
      indicator: {
        outcome: phase.outcome,
        level: phase.level,
        value: text.formatNumber(phase.successA, 1),
        outcomeLabel: t(OUTCOME_KEYS[phase.outcome]),
        reliability: { level: phase.reliability.level, label: t(RELIABILITY_KEYS[phase.reliability.level], { rallies: text.count('rallies', phase.reliability.rallies) }) },
        theme: labels.theme,
      },
      heading: t('matchupIndicatorCaption', { team: names.A, wins: text.formatNumber(phase.successA, 0) }),
      lines: phase.messages.map((message) => lineOf(message, text)),
    };
  };

  const sections: MatchupPageSection[] = [];
  if (analysis.messages.length) {
    sections.push({ heading: t('matchupSetTitle'), lines: analysis.messages.map((message) => lineOf(message, text)) });
  }
  if (analysis.keyEncounters.length) {
    sections.push({ heading: t('matchupReportPagesEncounters'), lines: analysis.keyEncounters.slice(0, 8).map((encounter) => lineOf(encounter.message, text)) });
  }
  const constraints = selection.constraints ?? [];
  if (constraints.length) {
    const context = { A: dataset.profiles.A, B: dataset.profiles.B, params: dataset.params };
    sections.push({
      heading: t('matchupRequestsTitle'),
      lines: constraints.map((constraint) => `${describeConstraint(constraint, text)} ${describeMeasure(measureConstraint(analysis, constraint, context), aStartLabel, text)}`),
    });
  }

  const lineupData = buildLineupSheetData(dataset.profiles.A, selection.aStart);
  const subtitle = t('matchupReportPagesSubtitle', {
    aName: names.A,
    aStart: aStartLabel,
    bName: names.B,
    bStart: text.rotationOf(selection.bStart),
    server: selection.firstServe === 'A' ? names.A : names.B,
  });

  return renderMatchupPagesSvg({
    title: labels.title,
    subtitle,
    wheel: {
      analysis,
      selectedPhase: 0,
      labels: {
        rotations: ROTATION_INDEXES.map((rotation) => text.rotationOf(rotation)),
        cp: t('matchupTagReceiveLetter'),
        bp: t('matchupTagServeLetter'),
        center: text.formatNumber(analysis.winProbA * 100, 0),
        centerCaption: t('matchupWheelCenterCaption'),
        title: t('matchupWheelDescription', { aName: names.A, bName: names.B }),
      },
    },
    phase: pagePhase(analysis.phases[0]),
    morePhases: labels.phases === 'first' ? [] : analysis.phases.slice(1).map(pagePhase),
    lineup: lineupData.rows.some((row) => row.playerKey !== null) ? {
      data: lineupData,
      labels: {
        title: names.A,
        subtitle: t('matchupLineupSheetStart', { start: aStartLabel }),
        net: t('matchupNet'),
        roles: Object.fromEntries(ROLES.map((role) => [role, text.roleLabel(role)])),
        liberos: t(lineupData.liberos.length === 1 ? 'matchupLineupLibero' : 'matchupLineupLiberos'),
        frequency: lineupData.frequency === null ? undefined : t('matchupLineupFrequency', { share: text.formatNumber(lineupData.frequency, 0), rallies: text.count('rallies', lineupData.rallies) }),
        unknown: t('matchupLineupUnknown'),
        description: t('matchupLineupSheetTitle', { team: names.A, start: aStartLabel }),
      },
    } : undefined,
    sections,
    footer: labels.footer,
    theme: labels.theme,
  });
}
