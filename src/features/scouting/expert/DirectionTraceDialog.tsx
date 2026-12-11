// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMemo, useState, type PointerEvent } from 'react';
import { Modal } from '@src/components/Modal';
import {
  SCOUTING_SIDE_WIDTH,
  SCOUTING_SURFACE_HEIGHT,
  SCOUTING_SURFACE_INSET_X,
  SCOUTING_SURFACE_INSET_Y,
} from '@src/domain/spatial';
import type { StagePoint } from '@src/domain/trajectory/types';
import { useTranslation } from '@src/i18n';
import { dataVolleyZoneAt, type TracedDirection } from './direction-edit';

type PointKind = 'start' | 'end' | 'via';

interface DirectionTraceDialogProps {
  /** The code of the touch, for the title. */
  code: string;
  initial: TracedDirection;
  onSave: (traced: TracedDirection) => void;
  onClose: () => void;
}

const COURT_LEFT = SCOUTING_SURFACE_INSET_X;
const COURT_TOP = SCOUTING_SURFACE_INSET_Y;
const COURT_WIDTH = SCOUTING_SIDE_WIDTH * 2;

/**
 * The court of DataVolley's "modify code" window: trace where the ball started and where it landed,
 * and, if it was touched on the way (the block), the deflection. The zones of the code follow the
 * points. The same court is used with the mouse and with a finger: pick the point, then touch the court.
 */
export function DirectionTraceDialog({ code, initial, onSave, onClose }: DirectionTraceDialogProps) {
  const { t } = useTranslation();
  const [traced, setTraced] = useState<TracedDirection>(initial);
  const [active, setActive] = useState<PointKind>(initial.start ? (initial.end ? 'via' : 'end') : 'start');

  const zoneLabels = useMemo(() => {
    const labels: Array<{ x: number; y: number; text: string }> = [];
    const blockW = SCOUTING_SIDE_WIDTH / 3;
    const blockH = SCOUTING_SURFACE_HEIGHT / 3;
    for (let column = 0; column < 6; column += 1) {
      for (let row = 0; row < 3; row += 1) {
        const x = COURT_LEFT + blockW * (column + 0.5);
        const y = COURT_TOP + blockH * (row + 0.5);
        labels.push({ x, y, text: dataVolleyZoneAt({ x, y }).charAt(0) });
      }
    }
    return labels;
  }, []);

  const place = (event: PointerEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    const point: StagePoint = {
      x: Math.min(100, Math.max(0, ((event.clientX - rect.left) / rect.width) * 100)),
      y: Math.min(100, Math.max(0, ((event.clientY - rect.top) / rect.height) * 100)),
    };
    const kind: PointKind = event.ctrlKey || event.metaKey ? 'via' : active;
    setTraced((current) => ({ ...current, [kind]: point }));
    if (kind === 'start') setActive('end');
    else if (kind === 'end') setActive('via');
  };

  const zoneText = (point: StagePoint | undefined) => (point ? dataVolleyZoneAt(point) || '-' : '-');
  const kinds: PointKind[] = ['start', 'end', 'via'];
  const kindLabel: Record<PointKind, string> = {
    start: t('codeListDirectionStart'),
    end: t('codeListDirectionEnd'),
    via: t('codeListDirectionVia'),
  };
  const line = traced.start && traced.end ? [traced.start, ...(traced.via ? [traced.via] : []), traced.end] : [];

  return (
    <Modal className="match-code-list-panel__insert-backdrop" ariaLabel={t('codeListDirectionTitle')} onClose={onClose}>
      <div className="match-code-list-panel__insert-dialog direction-trace">
        <h4>{t('codeListDirectionTitle')} <span className="direction-trace__code">{code}</span></h4>
        <p className="match-code-list-panel__insert-hint">{t('codeListDirectionHint')}</p>
        <div className="direction-trace__modes" role="group" aria-label={t('codeListDirectionTitle')}>
          {kinds.map((kind) => (
            <button
              key={kind}
              type="button"
              className="btn-secondary btn-small"
              aria-pressed={active === kind}
              onClick={() => setActive(kind)}
            >
              {kindLabel[kind]}: {zoneText(traced[kind])}
            </button>
          ))}
        </div>
        <svg
          className="direction-trace__court"
          viewBox="0 0 100 100"
          role="img"
          aria-label={t('codeListDirectionTitle')}
          onPointerDown={place}
        >
          <rect x={COURT_LEFT} y={COURT_TOP} width={COURT_WIDTH} height={SCOUTING_SURFACE_HEIGHT} className="direction-trace__floor" />
          <line x1={50} x2={50} y1={COURT_TOP - 3} y2={COURT_TOP + SCOUTING_SURFACE_HEIGHT + 3} className="direction-trace__net" />
          {[1, 2].map((third) => (
            <line
              key={third}
              x1={COURT_LEFT}
              x2={COURT_LEFT + COURT_WIDTH}
              y1={COURT_TOP + (SCOUTING_SURFACE_HEIGHT / 3) * third}
              y2={COURT_TOP + (SCOUTING_SURFACE_HEIGHT / 3) * third}
              className="direction-trace__grid"
            />
          ))}
          {[1, 2, 4, 5].map((column) => (
            <line
              key={column}
              x1={COURT_LEFT + (SCOUTING_SIDE_WIDTH / 3) * column}
              x2={COURT_LEFT + (SCOUTING_SIDE_WIDTH / 3) * column}
              y1={COURT_TOP}
              y2={COURT_TOP + SCOUTING_SURFACE_HEIGHT}
              className="direction-trace__grid"
            />
          ))}
          {zoneLabels.map((label) => (
            <text key={`${label.x}-${label.y}`} x={label.x} y={label.y} className="direction-trace__zone">{label.text}</text>
          ))}
          {line.length > 1 ? (
            <polyline points={line.map((point) => `${point.x},${point.y}`).join(' ')} className="direction-trace__line" />
          ) : null}
          {traced.start ? <circle cx={traced.start.x} cy={traced.start.y} r={2.2} className="direction-trace__start" /> : null}
          {traced.via ? <rect x={traced.via.x - 1.8} y={traced.via.y - 1.8} width={3.6} height={3.6} className="direction-trace__via" /> : null}
          {traced.end ? <circle cx={traced.end.x} cy={traced.end.y} r={2.2} className="direction-trace__end" /> : null}
        </svg>
        <div className="match-code-list-panel__insert-actions">
          <button type="button" className="btn-secondary" onClick={() => { setTraced({}); setActive('start'); }}>
            {t('codeListDirectionClear')}
          </button>
          <button type="button" className="btn-secondary" onClick={onClose}>{t('cancel')}</button>
          <button type="button" className="btn-primary" disabled={!traced.start && !traced.end} onClick={() => onSave(traced)}>
            {t('codeListDirectionSave')}
          </button>
        </div>
      </div>
    </Modal>
  );
}
