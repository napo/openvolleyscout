// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useMemo, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import type { MatchupAnalysis } from '../model/incastro';
import { MATCHUP_LEVEL_SCALE, aStartAfterTurn, angleToStep, phaseOfWheelHalf, pointAngle, renderWheelSvg, wheelAlignedDegrees, type WheelHalf } from '../model/svg';
import { ROTATION_INDEXES, type RotationIndex, type TeamId } from '../model/types';
import { levelLabel, levelStyleVars, useLevelPalette } from './level-style';
import type { MatchupText } from './matchup-text';
import { phaseTip, phaseTitle, setIndicatorLine, setLevelOf } from './phase-tip';

export { phaseTitle };

interface MatchupWheelProps {
  analysis: MatchupAnalysis;
  aStart: RotationIndex;
  bStart: RotationIndex;
  selectedPhase: number;
  text: MatchupText;
  onAStartChange: (start: RotationIndex) => void;
  onBStartChange: (start: RotationIndex) => void;
  onSelectPhase: (phaseIndex: number) => void;
  /** Written beside each start of the other team in its list (for example how often it was seen). */
  bStartHint?: (start: RotationIndex) => string | null;
  /**
   * Controls drawn on the card, above the drawing: the place of the switch that says whether the
   * team starts the set serving or receiving. The wheel reads who serves first from the analysis
   * (analysis.aServesFirst): when it changes, the inner hexagon turns to the new position.
   */
  controls?: ReactNode;
}

/** Below this turn (degrees) a press on the wheel is a tap, not a drag. */
const DRAG_THRESHOLD_DEGREES = 6;

interface DragState {
  pointerId: number;
  startAngle: number;
  degrees: number;
  moved: boolean;
}

/** The difference between two angles, brought to -180..180 (positive = clockwise). */
const signedDelta = (degrees: number): number => ((((degrees + 180) % 360) + 360) % 360) - 180;

/** How long the inner hexagon takes to settle on its new position. */
const TURN_ANIMATION_MS = 450;

function reducedMotion(): boolean {
  if (typeof document !== 'undefined' && document.documentElement.hasAttribute('data-a11y-motion')) return true;
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
}

function TurnIcon({ direction }: { direction: 'back' | 'forward' }) {
  // A circular arrow: counter-clockwise for "back", its mirror image for "forward".
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={direction === 'forward' ? { transform: 'scaleX(-1)' } : undefined}>
      <path d="M4 12a8 8 0 1 0 2.6-5.9" />
      <path d="M4 4v5h5" />
    </svg>
  );
}

function sliceOf(target: EventTarget | null): { team: TeamId; rotation: RotationIndex; half: WheelHalf } | null {
  const element = target instanceof Element ? target.closest('[data-slice]') : null;
  if (!element) return null;
  const [team, index] = (element.getAttribute('data-slice') ?? '').split(':');
  const rotation = Number(index);
  if ((team !== 'A' && team !== 'B') || !Number.isInteger(rotation) || rotation < 0 || rotation > 5) return null;
  return { team, rotation: rotation as RotationIndex, half: element.getAttribute('data-half') === 'cp' ? 'cp' : 'bp' };
}

/**
 * The wheel of the matchup: the outer hexagon is the other team, the inner one is the team that
 * chooses its start. Every half slice of the inner hexagon lies under the half slice of the outer
 * one it plays against: the 12 strips are the 12 phases of the set, each with the rotation of the
 * two teams and a letter that says whether the team serves or receives. The starting block (the
 * first phase) has a yellow outline. A tap on a slice makes that rotation the start of its team; the inner
 * hexagon can also be dragged (mouse or finger) and snaps every 60 degrees. The two lists and the
 * two turn buttons do the same from the keyboard.
 */
export function MatchupWheel({ analysis, aStart, bStart, selectedPhase, text, onAStartChange, onBStartChange, onSelectPhase, bStartHint, controls }: MatchupWheelProps) {
  const { t } = text;
  const containerRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const suppressClickRef = useRef(false);
  const [dragDegrees, setDragDegrees] = useState(0);
  // Degrees still to turn while the hexagon settles on its new position (it starts at the old one and goes to 0).
  const [settleDegrees, setSettleDegreesState] = useState(0);
  // The same value, readable at once: a second turn that comes while the first is still running starts from it.
  const settleRef = useRef(0);
  const setSettleDegrees = (degrees: number) => {
    settleRef.current = degrees;
    setSettleDegreesState(degrees);
  };
  const releasedRef = useRef(0);
  const aServesFirst = analysis.aServesFirst;
  const previousAngleRef = useRef(wheelAlignedDegrees(aStart, bStart, aServesFirst));
  const timerRef = useRef<number | null>(null);
  const aName = text.teamName('A');
  const bName = text.teamName('B');
  // The colours are those of the evaluation scale: the drawing is built again when the accessibility palette changes.
  const palette = useLevelPalette();

  const svg = useMemo(() => renderWheelSvg({
    analysis,
    selectedPhase,
    aStart,
    bStart,
    dragDegrees: dragDegrees + settleDegrees,
    labels: {
      teamNames: { A: aName, B: bName },
      rotations: ROTATION_INDEXES.map((rotation) => text.rotationOf(rotation)),
      cp: t('matchupTagReceiveLetter'),
      bp: t('matchupTagServeLetter'),
      phaseTitles: analysis.phases.map((entry) => phaseTip(entry, text)),
      title: t('matchupWheelDescription', { aName, bName }),
    },
  // `palette` is not read in the memo: the colours come from the scale module, which follows the same choice.
  }), [analysis, selectedPhase, aStart, bStart, dragDegrees, settleDegrees, text, t, aName, bName, palette]);

  const setLevel = setLevelOf(analysis.winProbA);
  const setLine = setIndicatorLine(analysis, text.rotationOf(aStart), text.rotationOf(bStart), text);
  const setTip = `${t('matchupSetIndicatorLabel')}\n${levelLabel(setLevel, text)} - ${setLine}`;
  const setAria = setTip.replace('\n', '. ');

  const stopSettling = () => {
    if (timerRef.current !== null) window.clearInterval(timerRef.current);
    timerRef.current = null;
  };

  const settleFrom = (offset: number) => {
    stopSettling();
    if (!Number.isFinite(offset) || Math.abs(offset) < 0.5 || reducedMotion()) {
      setSettleDegrees(0);
      return;
    }
    const startedAt = performance.now();
    setSettleDegrees(offset);
    timerRef.current = window.setInterval(() => {
      const progress = Math.min(1, (performance.now() - startedAt) / TURN_ANIMATION_MS);
      setSettleDegrees(offset * (1 - (1 - (1 - progress) ** 3)));
      if (progress >= 1) stopSettling();
    }, 16);
  };

  // A new start (a tap, a list, a button or the end of a drag) or another first serve turns the hexagon smoothly to it.
  // The turn starts from the angle drawn now: what is left of a turn still running is added, not thrown away
  // (one tap on the switch can change the first serve and, right after, the recommended start).
  useEffect(() => {
    const angle = wheelAlignedDegrees(aStart, bStart, aServesFirst);
    const turned = signedDelta(angle - previousAngleRef.current);
    previousAngleRef.current = angle;
    const released = releasedRef.current;
    releasedRef.current = 0;
    if (turned !== 0 || released !== 0) settleFrom(settleRef.current + released - turned);
  }, [aStart, bStart, aServesFirst]);

  useEffect(() => stopSettling, []);

  const angleAt = (event: ReactPointerEvent<HTMLDivElement>): number => {
    const drawing = containerRef.current?.querySelector('svg') ?? containerRef.current;
    const rect = drawing?.getBoundingClientRect();
    if (!rect) return 0;
    return pointAngle(event.clientX, event.clientY, rect.left + rect.width / 2, rect.top + rect.height / 2);
  };

  const endDrag = () => {
    dragRef.current = null;
    setDragDegrees(0);
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    // Only the inner hexagon turns: the outer one is the fixed reference.
    if (sliceOf(event.target)?.team !== 'A') return;
    dragRef.current = { pointerId: event.pointerId, startAngle: angleAt(event), degrees: 0, moved: false };
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const degrees = signedDelta(angleAt(event) - drag.startAngle);
    if (!Number.isFinite(degrees)) return;
    if (!drag.moved) {
      if (Math.abs(degrees) < DRAG_THRESHOLD_DEGREES) return;
      drag.moved = true;
      // The drawing is rebuilt while it turns: the container keeps receiving the pointer.
      try { containerRef.current?.setPointerCapture?.(event.pointerId); } catch { /* the pointer is already gone */ }
    }
    drag.degrees = degrees;
    setDragDegrees(degrees);
  };

  const handlePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (drag.moved) {
      // The click that follows a drag must not be read as a tap on a slice.
      suppressClickRef.current = true;
      window.setTimeout(() => { suppressClickRef.current = false; }, 0);
      const steps = angleToStep(drag.degrees);
      releasedRef.current = drag.degrees;
      if (steps !== 0) onAStartChange(aStartAfterTurn(aStart, steps));
      else { releasedRef.current = 0; settleFrom(drag.degrees); }
    }
    endDrag();
  };

  const handleClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    const slice = sliceOf(event.target);
    if (!slice) return;
    const current = slice.team === 'A' ? aStart : bStart;
    if (slice.rotation !== current) {
      if (slice.team === 'A') onAStartChange(slice.rotation);
      else onBStartChange(slice.rotation);
      return;
    }
    // A tap on the start slice shows the phase of the half that was tapped.
    const phase = phaseOfWheelHalf(analysis.phases, slice.team, slice.rotation, slice.half);
    if (phase) onSelectPhase(phase.index);
  };

  const phase = analysis.phases[selectedPhase] ?? analysis.phases[0];
  const startOptions = (team: TeamId) => ROTATION_INDEXES.map((rotation) => {
    const hint = team === 'B' ? bStartHint?.(rotation) : null;
    return <option key={rotation} value={rotation}>{hint ? `${text.rotationOf(rotation)} - ${hint}` : text.rotationOf(rotation)}</option>;
  });

  return (
    <section className="matchup-card matchup-wheel" aria-label={t('matchupWheelTitle')}>
      <h3 className="matchup-card__title">{t('matchupWheelTitle')}</h3>
      <div className="matchup-wheel__starts">
        <label className="matchup-field">
          <span>{t('matchupStartOf', { team: aName })}</span>
          <select value={aStart} onChange={(event) => onAStartChange(Number(event.target.value) as RotationIndex)} data-start-select="A">
            {startOptions('A')}
          </select>
        </label>
        <label className="matchup-field">
          <span>{t('matchupStartOf', { team: bName })}</span>
          <select value={bStart} onChange={(event) => onBStartChange(Number(event.target.value) as RotationIndex)} data-start-select="B">
            {startOptions('B')}
          </select>
        </label>
      </div>
      {controls}
      {/* The string comes from our own renderer, which escapes every text it is given. */}
      <div
        ref={containerRef}
        className={`matchup-wheel__drawing matchup-drawing${dragDegrees !== 0 ? ' is-dragging' : ''}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={endDrag}
        onClick={handleClick}
        dangerouslySetInnerHTML={{ __html: svg }}
      />
      <div className="matchup-wheel__turn" role="group" aria-label={t('matchupWheelTurnLabel', { team: aName })}>
        <button type="button" className="btn-secondary matchup-wheel__turn-button" onClick={() => onAStartChange(aStartAfterTurn(aStart, -1))} data-turn="back" title={t('matchupWheelTurnBack')} aria-label={t('matchupWheelTurnBack')}>
          <TurnIcon direction="back" />
        </button>
        <button type="button" className="btn-secondary matchup-wheel__turn-button" onClick={() => onAStartChange(aStartAfterTurn(aStart, 1))} data-turn="forward" title={t('matchupWheelTurnForward')} aria-label={t('matchupWheelTurnForward')}>
          <TurnIcon direction="forward" />
        </button>
      </div>
      <div role="group" className="matchup-indicator matchup-indicator--set" style={levelStyleVars(setLevel)} title={setTip} aria-label={setAria} data-set-indicator={setLevel.tone}>
        <p className="matchup-indicator__label" data-indicator-label="true">{t('matchupSetIndicatorLabel')}</p>
        <p className="matchup-indicator__caption" data-indicator-line="true">{setLine}</p>
      </div>
      {/* The text alternative of the drawing: what it says is on the screen already (starts, centre of the wheel, court of the phase). */}
      <p className="matchup-wheel__summary visually-hidden" aria-live="polite" data-wheel-summary="true">
        {t('matchupWheelSummary', {
          aName,
          bName,
          aStart: text.rotationOf(aStart),
          bStart: text.rotationOf(bStart),
          sets: text.formatNumber(analysis.winProbA * 100, 0),
        })}
        {phase && ` ${t('matchupWheelSummaryPhase', {
          phase: phaseTitle(phase.titleParams, text),
          value: text.formatNumber(phase.successA, 1),
          outcome: levelLabel(phase.level, text, true),
        })}`}
      </p>
      {/* How to read the wheel: closed at first, so the wheel and the court are seen together. */}
      <details className="matchup-wheel__legend" data-wheel-legend="true">
        <summary>{t('matchupWheelLegendToggle')}</summary>
        <p className="matchup-card__help">{t('matchupWheelHelp', { aName, bName })}</p>
        <ul className="matchup-teamkey" data-team-key-list="true">
          <li><span className="matchup-teamkey__swatch matchup-teamkey__swatch--a" aria-hidden="true" />{t('matchupTeamKeyMine', { team: aName })}</li>
          <li><span className="matchup-teamkey__swatch matchup-teamkey__swatch--b" aria-hidden="true" />{t('matchupTeamKeyOpponent', { team: bName })}</li>
          <li><span className="matchup-teamkey__swatch matchup-teamkey__swatch--start" aria-hidden="true" />{t('matchupTeamKeyStart')}</li>
          <li><span className="matchup-teamkey__swatch matchup-teamkey__swatch--phase" aria-hidden="true" />{t('matchupLegendPhase')}</li>
        </ul>
        <p className="matchup-wheel__facing">{t('matchupWheelFacingHelp', { aName, bName })}</p>
        <p className="matchup-wheel__facing" data-wheel-tags="true">
          {t('matchupWheelTagsHelp', { aName, serveLetter: t('matchupTagServeLetter'), receiveLetter: t('matchupTagReceiveLetter') })}
        </p>
        <div className="matchup-legend" data-level-legend="true">
          <p className="matchup-legend__title">{t('matchupLegendScaleTitle', { aName })}</p>
          <div className="matchup-legend__scale">
            <span className="matchup-legend__end">{t('matchupLegendScaleWorst')}</span>
            <ol className="matchup-legend__steps">
              {MATCHUP_LEVEL_SCALE.map((level) => (
                <li key={`${level.tone}${level.level}`} title={levelLabel(level, text)} aria-label={levelLabel(level, text)}>
                  <span className="matchup-level-swatch" style={levelStyleVars(level)} data-level-swatch={`${level.tone}:${level.level}`} aria-hidden="true" />
                  <span className="visually-hidden">{levelLabel(level, text)}</span>
                </li>
              ))}
            </ol>
            <span className="matchup-legend__end">{t('matchupLegendScaleBest')}</span>
          </div>
          <p className="matchup-legend__note">
            <span className="matchup-level-swatch matchup-level-swatch--low" style={levelStyleVars({ tone: 'positive', level: 2, lowReliability: true })} data-level-swatch="low" aria-hidden="true" />
            {t('matchupLegendLowData')}
          </p>
        </div>
      </details>
    </section>
  );
}

export const OUTCOME_KEYS = {
  positive: 'matchupOutcomePositive',
  neutral: 'matchupOutcomeNeutral',
  negative: 'matchupOutcomeNegative',
} as const;

