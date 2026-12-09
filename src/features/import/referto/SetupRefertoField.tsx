// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState, type ChangeEvent } from 'react';
import type { MatchReferto } from '@src/domain/match/referto';
import type { RefertoMatch } from '@src/vendor/referto/parser-api';
import { useTranslation } from '@src/i18n';
import { toMatchReferto } from './referto-record';

/**
 * Experimental, Italy only: while preparing a match, the PDF of its FIPAV scoresheet gives the athletes
 * of both teams. The scoresheet stays on the match, so its analysis is ready in the data study.
 * The reading (PDF, and OCR for TieBreakTech) is the code of Referto Volley, loaded only here.
 */
export type RefertoImportReport = Array<{ name: string; athletes: number; archived: boolean; notes: string[] }>;

export function SetupRefertoField({ referto, report, scout, ownTeamName, otherTeamName, onScoutChange, onSetterChange, onLoaded, onClear }: {
  referto: MatchReferto | null;
  /** What was imported for each team, and the differences found with the saved team. */
  report: RefertoImportReport;
  scout: 'both' | 'own' | 'other';
  ownTeamName: string;
  otherTeamName: string;
  onScoutChange: (mode: 'both' | 'own' | 'other') => void;
  /** The setter of a team, by jersey number (0 = none): kept on the scoresheet data of the match. */
  onSetterChange: (team: 'own' | 'other', number: number) => void;
  onLoaded: (referto: MatchReferto) => void;
  onClear: () => void;
}) {
  const { t } = useTranslation();
  const [inputKey, setInputKey] = useState(0);
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');

  const readFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setError('');
    try {
      const working = t('refertoImportWorking');
      setProgress(working);
      const { importPdf } = await import('@src/vendor/referto/pdf.js');
      const data = await importPdf(file, { onProgress: (step: string) => setProgress(`${working} ${step}`), onNotice: () => undefined });
      onLoaded(toMatchReferto(data));
    } catch (readError) {
      setError(`${t('refertoImportNotFipav')} ${readError instanceof Error ? readError.message : ''}`.trim());
    } finally {
      setProgress('');
      setInputKey((key) => key + 1);
    }
  };

  return (
    <div className="setup-referto">
      <h3>{t('setupRefertoTitle')}</h3>
      {referto ? (
        <>
          <p role="status">
            {t('setupRefertoLoaded', { team: (referto.data as RefertoMatch).team, opponent: (referto.data as RefertoMatch).opponent })}{' '}
            <button type="button" className="btn-secondary btn-small" onClick={onClear}>{t('setupRefertoRemove')}</button>
          </p>
          <ul className="setup-referto__report">
            {report.map((entry) => (
              <li key={entry.name}>
                {t(entry.archived ? 'setupRefertoTeamKnown' : 'setupRefertoTeamNew', { team: entry.name, count: entry.athletes })}
                {entry.notes.length > 0 ? (
                  <ul>{entry.notes.map((note) => <li key={note}>{note}</li>)}</ul>
                ) : null}
              </li>
            ))}
          </ul>
          <fieldset className="setup-referto__scout">
            <legend>{t('setupRefertoScoutWho')}</legend>
            {([['both', t('setupRefertoScoutBoth')], ['own', ownTeamName], ['other', otherTeamName]] as const).map(([mode, label]) => (
              <label key={mode}>
                <input type="radio" name="setup-referto-scout" checked={scout === mode} onChange={() => onScoutChange(mode)} /> {label}
              </label>
            ))}
          </fieldset>
          {(['own', 'other'] as const).filter((team) => scout === 'both' || scout === team).map((team) => {
            const data = referto.data as RefertoMatch;
            const roster = (team === 'own' ? data.roster : data.opponentRoster).filter((entry) => !/\s*-\s*L[12]?\s*$/i.test(entry.name));
            const marked = roster.find((entry) => (entry as { isSetter?: boolean }).isSetter)?.number ?? 0;
            return (
              <label key={team} className="setup-referto__setter">
                {t('setupRefertoSetter', { team: team === 'own' ? ownTeamName : otherTeamName })}{' '}
                <select value={marked} onChange={(event) => onSetterChange(team, Number(event.target.value))}>
                  <option value={0}>-</option>
                  {roster.map((entry) => <option key={entry.number} value={entry.number}>{entry.number} {entry.name}</option>)}
                </select>
              </label>
            );
          })}
        </>
      ) : (
        <>
          <input key={inputKey} type="file" accept="application/pdf,.pdf" aria-label={t('refertoImportChoose')} onChange={(event) => void readFile(event)} />
          <p className="form-hint">{t('setupRefertoHint')}</p>
        </>
      )}
      {progress ? <p role="status">{progress}</p> : null}
      {error ? <p role="alert">{error}</p> : null}
    </div>
  );
}
