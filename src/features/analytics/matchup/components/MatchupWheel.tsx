// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMemo, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react';
import type { MatchupAnalysis } from '../model/incastro';
import { aStartAfterTurn, angleToStep, phaseOfWheelHalf, pointAngle, renderWheelSvg, type WheelHalf } from '../model/svg';
import { ROTATION_INDEXES, type RotationIndex, type TeamId } from '../model/types';
import type { MatchupText } from './matchup-text';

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
 * chooses its start. A tap on a slice makes that rotation the start of its team; the inner
 * hexagon can also be dragged (mouse or finger) and snaps every 60 degrees. The two lists and the
 * two turn buttons do the same from the keyboard.
 */
export function MatchupWheel({ analysis, aStart, bStart, selectedPhase, text, onAStartChange, onBStartChange, onSelectPhase, bStartHint }: MatchupWheelProps) {
  const { t } = text;
  const containerRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const suppressClickRef = useRef(false);
  const [dragDegrees, setDragDegrees] = useState(0);
  const aName = text.teamName('A');
  const bName = text.teamName('B');

  const svg = useMemo(() => renderWheelSvg({
    analysis,
    selectedPhase,
    aStart,
    bStart,
    dragDegrees,
    labels: {
      rotations: ROTATION_INDEXES.map((rotation) => text.rotationOf(rotation)),
      cp: t('matchupWheelTagReceive'),
      bp: t('matchupWheelTagServe'),
      center: text.formatNumber(analysis.winProbA * 100, 0),
      centerCaption: t('matchupWheelCenterCaption'),
      title: t('matchupWheelDescription', { aName, bName }),
    },
  }), [analysis, selectedPhase, aStart, bStart, dragDegrees, text, t, aName, bName]);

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
      if (steps !== 0) onAStartChange(aStartAfterTurn(aStart, steps));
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
      <p className="matchup-card__help">{t('matchupWheelHelp', { aName, bName })}</p>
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
        <button type="button" className="btn-secondary btn-small" onClick={() => onAStartChange(aStartAfterTurn(aStart, -1))} data-turn="back">
          <span aria-hidden="true">{'↺'} </span>{t('matchupWheelTurnBack')}
        </button>
        <button type="button" className="btn-secondary btn-small" onClick={() => onAStartChange(aStartAfterTurn(aStart, 1))} data-turn="forward">
          {t('matchupWheelTurnForward')}<span aria-hidden="true"> {'↻'}</span>
        </button>
      </div>
      <p className="matchup-wheel__summary" aria-live="polite" data-wheel-summary="true">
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
          outcome: t(OUTCOME_KEYS[phase.outcome]),
        })}`}
      </p>
      <ul className="matchup-legend">
        <li><span className="matchup-legend__swatch matchup-legend__swatch--positive" aria-hidden="true">+</span>{t('matchupLegendPositive', { aName })}</li>
        <li><span className="matchup-legend__swatch matchup-legend__swatch--neutral" aria-hidden="true">=</span>{t('matchupLegendNeutral')}</li>
        <li><span className="matchup-legend__swatch matchup-legend__swatch--negative" aria-hidden="true">-</span>{t('matchupLegendNegative', { aName })}</li>
      </ul>
    </section>
  );
}

export const OUTCOME_KEYS = {
  positive: 'matchupOutcomePositive',
  neutral: 'matchupOutcomeNeutral',
  negative: 'matchupOutcomeNegative',
} as const;

/** "P4 Team A serves - P1 Team B receives": the title of a phase, in plain words. */
export function phaseTitle(params: MatchupAnalysis['phases'][number]['titleParams'], text: MatchupText): string {
  return text.t(params.aPhase === 'BP' ? 'matchupPhaseTitleAServes' : 'matchupPhaseTitleAReceives', {
    aName: params.aName,
    bName: params.bName,
    aRotation: text.rotationLabel(params.aSetterPosition),
    bRotation: text.rotationLabel(params.bSetterPosition),
  });
}
