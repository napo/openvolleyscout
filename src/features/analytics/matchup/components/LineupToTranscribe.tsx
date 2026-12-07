// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMemo, useState } from 'react';
import type { TeamProfile } from '../model/profile';
import { buildLineupSheetData, renderLineupSheetSvg } from '../model/svg';
import type { RoleGroup, RotationIndex } from '../model/types';
import type { MatchupText } from './matchup-text';
import { usePrinting } from './use-printing';

interface LineupToTranscribeProps {
  profile: TeamProfile;
  /** The start of the team. */
  rotation: RotationIndex;
  teamName: string;
  text: MatchupText;
  /** The short form of the first view: the drawing, and under it the table (full names, roles, notes) that opens on request. */
  compact?: boolean;
}

const ROLES: readonly RoleGroup[] = ['setter', 'outside', 'opposite', 'middle', 'libero'];

/**
 * The lineup to write on the lineup card for the chosen start: who stands in each of the six
 * positions. The drawing comes from the shared renderer; the same data is also a table, so it can
 * be read aloud and copied.
 */
export function LineupToTranscribe({ profile, rotation, teamName, text, compact = false }: LineupToTranscribeProps) {
  const { t } = text;
  const data = useMemo(() => buildLineupSheetData(profile, rotation), [profile, rotation]);
  const start = text.rotationOf(rotation);
  const frequency = data.frequency === null
    ? undefined
    : t('matchupLineupFrequency', { share: text.formatNumber(data.frequency, 0), rallies: text.count('rallies', data.rallies) });
  const svg = useMemo(() => renderLineupSheetSvg({
    data,
    labels: {
      title: teamName,
      subtitle: t('matchupLineupSheetStart', { start }),
      net: t('matchupNet'),
      roles: Object.fromEntries(ROLES.map((role) => [role, text.roleLabel(role)])),
      liberos: t(data.liberos.length === 1 ? 'matchupLineupLibero' : 'matchupLineupLiberos'),
      frequency,
      unknown: t('matchupLineupUnknown'),
      description: t('matchupLineupSheetTitle', { team: teamName, start }),
    },
  }), [data, t, text, teamName, start, frequency]);
  const known = data.rows.some((row) => row.playerKey !== null);
  const [tableOpen, setTableOpen] = useState(false);
  // On paper the table is always there: the drawing cuts the long names.
  const printing = usePrinting();

  const table = (
    <div className="matchup-table-scroll">
      <table className="matchup-table matchup-lineup__table">
        <caption>{t('matchupLineupSheetTitle', { team: teamName, start })}</caption>
        <thead>
          <tr>
            <th scope="col">{t('matchupLineupColPosition')}</th>
            <th scope="col">{t('matchupLineupColAthlete')}</th>
            <th scope="col">{t('matchupLineupColRole')}</th>
          </tr>
        </thead>
        <tbody>
          {data.rows.map((row) => (
            <tr key={row.courtPosition} data-court-position={row.courtPosition}>
              <th scope="row">{row.courtPosition}</th>
              <td>
                {row.playerKey === null ? t('matchupLineupUnknown') : `#${row.jersey}${row.name ? ` ${row.name}` : ''}`}
                {row.fromOtherRotations && <span className="matchup-lineup__mark" title={t('matchupLineupFromOtherRotations')}> *</span>}
              </td>
              <td>{text.roleName(row.role)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {data.liberos.length > 0 && (
        <p className="matchup-lineup__liberos">
          {t(data.liberos.length === 1 ? 'matchupLineupLibero' : 'matchupLineupLiberos')}: {data.liberos.map((libero) => `#${libero.jersey}${libero.name ? ` ${libero.name}` : ''}`).join(', ')}
        </p>
      )}
      {data.rows.some((row) => row.fromOtherRotations) && <p className="matchup-muted">* {t('matchupLineupFromOtherRotations')}</p>}
      {frequency && <p className="matchup-muted">{frequency}</p>}
    </div>
  );

  return (
    <section className={`matchup-card matchup-lineup${compact ? ' matchup-lineup--compact' : ''}`} aria-label={t('matchupLineupTitle')}>
      <h3 className="matchup-card__title">{t('matchupLineupTitle')}</h3>
      <p className={`matchup-card__help${compact ? ' visually-hidden' : ''}`}>{t('matchupLineupHelp', { team: teamName, start })}</p>
      {!known ? (
        <p className="matchup-notice">{t('matchupLineupNoData', { team: teamName })}</p>
      ) : (
        <div className="matchup-lineup__body">
          {/* The string comes from our own renderer, which escapes every text it is given. */}
          <div className="matchup-lineup__drawing matchup-drawing" aria-hidden="true" dangerouslySetInnerHTML={{ __html: svg }} />
          {compact ? (
            <details
              className="matchup-lineup__details"
              open={tableOpen || printing}
              onToggle={(event) => { if (!printing) setTableOpen(event.currentTarget.open); }}
              data-lineup-details="true"
            >
              <summary>{t('matchupLineupSheetTitle', { team: teamName, start })}</summary>
              {table}
            </details>
          ) : table}
        </div>
      )}
    </section>
  );
}
