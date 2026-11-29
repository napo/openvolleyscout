import { useStatsCapture, useStatsChartAnimation } from '@src/features/analytics/export/stats-capture-context';
import { ExportChoicesLine } from '@src/features/analytics/export/ExportChoicesLine';
import { useEffect, useMemo, useState } from 'react';
import {
  RadarChart,
  PolarGrid,
  PolarAngleAxis,
  PolarRadiusAxis,
  Radar,
  Legend,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import { useTranslation } from '@src/i18n';
import { formatEfficiencyPct } from '../dashboard/metrics/dashboard-metrics';
import { RADAR_AXES, type RadarAxisId } from './model/radar-metrics';
import {
  normalizeRadarSeries,
  toRechartsRadarData,
  type RadarSeries,
  type RadarScaleMode,
} from './model/radar-normalization';
import './radar-chart.css';

const MIN_AXES = 3;
const SERIES_COLORS = ['#4f8ff7', '#f76c5e', '#5ec962', '#f7b32b', '#9b5de5', '#14b8a6'];

const NARROW_QUERY = '(max-width: 600px)';

function useIsNarrow(): boolean {
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && window.matchMedia?.(NARROW_QUERY).matches === true);
  useEffect(() => {
    const media = window.matchMedia?.(NARROW_QUERY);
    if (!media) return undefined;
    const update = () => setNarrow(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  return narrow;
}

/** Splits an axis label into lines of at most `maxChars` characters, breaking at spaces. */
export function wrapRadarLabel(label: string, maxChars: number): string[] {
  const lines: string[] = [];
  for (const word of label.split(/\s+/)) {
    const last = lines[lines.length - 1];
    if (last !== undefined && `${last} ${word}`.length <= maxChars) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  return lines;
}

interface AxisTickProps {
  x?: number;
  y?: number;
  textAnchor?: 'start' | 'middle' | 'end' | 'inherit';
  payload?: { value: string };
  narrow: boolean;
}

/** Axis label that wraps on phones, so long names are not cut at the chart edge. */
function RadarAxisTick({ x = 0, y = 0, textAnchor = 'middle', payload, narrow }: AxisTickProps) {
  const lines = wrapRadarLabel(payload?.value ?? '', narrow ? 12 : 22);
  const lineHeight = narrow ? 12 : 14;
  return (
    <text x={x} y={y - ((lines.length - 1) * lineHeight) / 2} textAnchor={textAnchor} fontSize={narrow ? 10 : 12} fill="currentColor">
      {lines.map((line, index) => (
        <tspan key={index} x={x} dy={index === 0 ? '0.35em' : lineHeight}>{line}</tspan>
      ))}
    </text>
  );
}

export interface RadarComparisonChartProps {
  series: RadarSeries[];
  axisIds: readonly RadarAxisId[];
  onAxisIdsChange: (ids: RadarAxisId[]) => void;
  scaleMode: RadarScaleMode;
  onScaleModeChange: (mode: RadarScaleMode) => void;
  title: string;
}

type TooltipItem = { value?: number };

function RadarTooltip({
  active,
  label,
  rawByAxisLabel,
  seriesLabelById,
}: {
  active?: boolean;
  label?: string;
  payload?: TooltipItem[];
  rawByAxisLabel: Map<string, Record<string, number | null>>;
  seriesLabelById: Map<string, string>;
}) {
  if (!active || typeof label !== 'string') return null;
  const raw = rawByAxisLabel.get(label);
  if (!raw) return null;

  return (
    <div className="radar-chart__tooltip">
      <p className="radar-chart__tooltip-axis">{label}</p>
      {[...seriesLabelById.entries()].map(([seriesId, seriesLabel]) => (
        <p key={seriesId} className="radar-chart__tooltip-row">
          <span>{seriesLabel}</span>
          <span>{formatEfficiencyPct(raw[seriesId] ?? null)}</span>
        </p>
      ))}
    </div>
  );
}

export function RadarComparisonChart({
  series,
  axisIds,
  onAxisIdsChange,
  scaleMode,
  onScaleModeChange,
  title,
}: RadarComparisonChartProps) {
  const animate = useStatsChartAnimation();
  // In a file the scale switch and the axis checkboxes are written as text: the scale chosen and
  // the axes drawn, in the order of the list.
  const capturing = useStatsCapture();
  const { t } = useTranslation();
  const narrow = useIsNarrow();

  const axisLabels = useMemo(() => {
    const map: Partial<Record<RadarAxisId, string>> = {};
    for (const axis of RADAR_AXES) map[axis.id] = t(axis.labelKey);
    return map;
  }, [t]);

  const points = useMemo(
    () => normalizeRadarSeries(series, axisIds, scaleMode),
    [series, axisIds, scaleMode],
  );
  const data = useMemo(() => toRechartsRadarData(points, axisLabels), [points, axisLabels]);

  const rawByAxisLabel = useMemo(() => {
    const map = new Map<string, Record<string, number | null>>();
    for (const point of points) {
      map.set(axisLabels[point.axis] ?? point.axis, point.raw);
    }
    return map;
  }, [points, axisLabels]);

  const seriesLabelById = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of series) map.set(s.seriesId, s.label);
    return map;
  }, [series]);

  const toggleAxis = (axisId: RadarAxisId) => {
    const isSelected = axisIds.includes(axisId);
    if (isSelected) {
      if (axisIds.length <= MIN_AXES) return;
      onAxisIdsChange(axisIds.filter((id) => id !== axisId));
    } else {
      onAxisIdsChange([...axisIds, axisId]);
    }
  };

  return (
    <div className="radar-chart">
      <div className="radar-chart__header">
        <h3 className="radar-chart__title">{title}</h3>
        {capturing ? null : <div className="radar-chart__scale-toggle" role="group" aria-label={t('radarScaleModeRelative')}>
          <button
            type="button"
            className={`radar-chart__scale-btn${scaleMode === 'relative' ? ' radar-chart__scale-btn--active' : ''}`}
            onClick={() => onScaleModeChange('relative')}
          >
            {t('radarScaleModeRelative')}
          </button>
          <button
            type="button"
            className={`radar-chart__scale-btn${scaleMode === 'fixed' ? ' radar-chart__scale-btn--active' : ''}`}
            onClick={() => onScaleModeChange('fixed')}
          >
            {t('radarScaleModeFixed')}
          </button>
        </div>}
      </div>

      <ExportChoicesLine choices={[
        { label: t('radarScaleLabel'), value: t(scaleMode === 'fixed' ? 'radarScaleModeFixed' : 'radarScaleModeRelative') },
        { label: t('radarAxisPicker'), value: RADAR_AXES.filter((axis) => axisIds.includes(axis.id)).map((axis) => t(axis.labelKey)).join(', ') },
      ]} />
      {capturing ? null : <div className="radar-chart__axis-picker" role="group" aria-label={t('radarAxisPicker')}>
        {RADAR_AXES.map((axis) => (
          <label key={axis.id} className="radar-chart__axis-option">
            <input
              type="checkbox"
              checked={axisIds.includes(axis.id)}
              onChange={() => toggleAxis(axis.id)}
            />
            {t(axis.labelKey)}
          </label>
        ))}
      </div>}
      {!capturing && axisIds.length <= MIN_AXES && (
        <p className="radar-chart__hint">{t('radarMinAxesWarning')}</p>
      )}

      <ResponsiveContainer width="100%" height={narrow ? 320 : 360}>
        <RadarChart data={data} outerRadius={narrow ? '58%' : '70%'}>
          <PolarGrid />
          <PolarAngleAxis dataKey="axis" tick={<RadarAxisTick narrow={narrow} />} />
          <PolarRadiusAxis domain={[0, 100]} tick={false} axisLine={false} />
          {series.map((s, index) => (
            <Radar
              key={s.seriesId}
              name={s.label}
              dataKey={s.seriesId}
              stroke={s.color ?? SERIES_COLORS[index % SERIES_COLORS.length]}
              fill={s.color ?? SERIES_COLORS[index % SERIES_COLORS.length]}
              fillOpacity={0.15}
              isAnimationActive={animate}
            />
          ))}
          <Legend />
          <Tooltip content={<RadarTooltip rawByAxisLabel={rawByAxisLabel} seriesLabelById={seriesLabelById} />} />
        </RadarChart>
      </ResponsiveContainer>
    </div>
  );
}
