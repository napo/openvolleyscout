// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState, type ChangeEvent, type ReactNode } from 'react';
import type { MatchReferto } from '@src/domain/match/referto';
import { useTranslation } from '@src/i18n';
import type { RefertoMatch } from '@src/vendor/referto/parser-api';
import { toMatchReferto } from './referto-record';
import './referto-wizard.css';
import type { RefertoImportReport } from './SetupRefertoField';

export interface RefertoWizardForm {
  competitionName: string;
  matchNumber: string;
  matchDate: string;
  startTime: string;
  venue: string;
}

type Scout = 'both' | 'own' | 'other';

/**
 * Experimental, Italy only: "scout a match already played, from its scoresheet". Reads the PDF, shows what was
 * read (and asks to confirm it when it came from OCR), then the match details, the athletes of the two teams
 * side by side with the setter to choose, and which team(s) to scout (press the team name). Start goes on to
 * scouting set 1, whose lineups, serve, substitutions and time-outs come from the scoresheet.
 */
export function RefertoMatchWizard({
  referto, report, form, scout, ownIsHome, homeName, awayName, error, isSubmitting,
  videoSlot, onField, onLoaded, onScoutChange, onSetterChange, onStart, onBack,
}: {
  referto: MatchReferto | null;
  report: RefertoImportReport;
  form: RefertoWizardForm;
  scout: Scout;
  /** The first team of the scoresheet is the home team (left column). */
  ownIsHome: boolean;
  homeName: string;
  awayName: string;
  error?: string;
  isSubmitting: boolean;
  /** The usual video field of the match setup (file or link, with the search for dead time). */
  videoSlot?: ReactNode;
  onField: (field: keyof RefertoWizardForm, value: string) => void;
  onLoaded: (referto: MatchReferto) => void;
  onScoutChange: (mode: Scout) => void;
  onSetterChange: (team: 'own' | 'other', number: number) => void;
  onStart: () => void;
  onBack: () => void;
}) {
  const { t } = useTranslation();
  const [inputKey, setInputKey] = useState(0);
  const [progress, setProgress] = useState('');
  const [notices, setNotices] = useState<string[]>([]);
  const [readError, setReadError] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [hasVideo, setHasVideo] = useState(false);

  const readFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setReadError(''); setNotices([]); setConfirmed(false);
    try {
      const working = t('refertoImportWorking');
      setProgress(working);
      const { importPdf } = await import('@src/vendor/referto/pdf.js');
      const data = await importPdf(file, {
        onProgress: (step: string) => setProgress(`${working} ${step}`),
        onNotice: (notice: string) => setNotices((current) => [...current, notice]),
      });
      onLoaded(toMatchReferto(data));
    } catch (failure) {
      setReadError(`${t('refertoImportNotFipav')} ${failure instanceof Error ? failure.message : ''}`.trim());
    } finally {
      setProgress('');
      setInputKey((key) => key + 1);
    }
  };

  const data = referto?.data as RefertoMatch | undefined;
  // Read by OCR (TieBreakTech): the scout confirms the content before going on.
  const needsConfirm = data?.sourceFormat === 'TBT';
  const canStart = Boolean(data) && (!needsConfirm || confirmed) && !isSubmitting;

  // Left column = home team, right column = away team.
  const columns = data ? ([
    { side: 'home' as const, name: homeName, team: ownIsHome ? 'own' as const : 'other' as const, roster: ownIsHome ? data.roster : data.opponentRoster },
    { side: 'away' as const, name: awayName, team: ownIsHome ? 'other' as const : 'own' as const, roster: ownIsHome ? data.opponentRoster : data.roster },
  ]) : [];
  const scouted = (team: 'own' | 'other') => scout === 'both' || scout === team;
  const toggleTeam = (team: 'own' | 'other') => {
    const other = team === 'own' ? 'other' : 'own';
    if (scout === 'both') onScoutChange(other);
    else if (scout === other) onScoutChange('both');
    // Pressing the only scouted team keeps it: at least one team is scouted.
  };

  return (
    <main className="match-setup-page match-setup-page--with-nav">
      <section className="setup-referto-wizard">
        <h1>{t('refertoWizardTitle')}</h1>
        <p className="form-hint">{t('refertoWizardHint')}</p>
        <button type="button" className="btn-primary btn-small" onClick={onBack}>{t('back')}</button>

        {!data ? (
          <input key={inputKey} type="file" accept="application/pdf,.pdf" aria-label={t('refertoImportChoose')} onChange={(event) => void readFile(event)} />
        ) : null}
        {progress ? <p role="status">{progress}</p> : null}
        {notices.map((notice) => <p key={notice}>{notice}</p>)}
        {readError ? <p role="alert">{readError}</p> : null}

        {data ? (
          <>
            <p role="status"><strong>{t('refertoWizardRead', { team: data.team, opponent: data.opponent })}</strong></p>
            {data.importWarnings.length > 0 ? (
              <details>
                <summary>{t('refertoWizardWarnings', { count: data.importWarnings.length })}</summary>
                <ul>{data.importWarnings.map((warning, index) => <li key={index}>{String(warning.message ?? JSON.stringify(warning))}</li>)}</ul>
              </details>
            ) : null}
            {needsConfirm ? (
              <label className="setup-referto-wizard__confirm">
                <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} /> {t('refertoWizardConfirmOcr')}
              </label>
            ) : null}

            <fieldset className="setup-referto-wizard__event">
              <legend>{t('refertoWizardEvent')}</legend>
              <label>{t('competition')} <input value={form.competitionName} onChange={(event) => onField('competitionName', event.target.value)} /></label>
              <label>{t('matchNumber')} <input value={form.matchNumber} onChange={(event) => onField('matchNumber', event.target.value)} /></label>
              <label>{t('venue')} <input value={form.venue} onChange={(event) => onField('venue', event.target.value)} /></label>
              <label>{t('matchDate')} <input type="date" value={form.matchDate} onChange={(event) => onField('matchDate', event.target.value)} /></label>
              <label>{t('startTime')} ({t('optional')}) <input type="time" value={form.startTime} onChange={(event) => onField('startTime', event.target.value)} /></label>
              <p>{t('refertoWizardScore')}: {data.sets.map((set) => `${set.scoreOwn}-${set.scoreOther}`).join(', ')}</p>
            </fieldset>

            {videoSlot ? (
              <fieldset className="setup-referto-wizard__video">
                <legend>{t('refertoWizardVideo')}</legend>
                <label><input type="checkbox" checked={hasVideo} onChange={(event) => setHasVideo(event.target.checked)} /> {t('refertoWizardHasVideo')}</label>
                {hasVideo ? videoSlot : null}
              </fieldset>
            ) : null}

            <p className="form-hint">{t('refertoWizardScoutHint')}</p>
            <div className="setup-referto-wizard__teams">
              {columns.map((column, index) => (
                <section key={column.side} aria-label={column.name}>
                  <h2>
                    <button type="button" className="btn-primary" aria-pressed={scouted(column.team)} onClick={() => toggleTeam(column.team)}>
                      {scouted(column.team) ? '✓ ' : ''}{column.name}
                    </button>
                  </h2>
                  {scouted(column.team) ? <p className="form-hint">{t('refertoWizardSetterHint')}</p> : <p className="form-hint">{t('refertoWizardNotScouted')}</p>}
                  <ul className="setup-referto-wizard__athletes">
                    {column.roster.map((entry) => {
                      const isLibero = /\s*-\s*L[12]?\s*$/i.test(entry.name);
                      const marked = Boolean((entry as { isSetter?: boolean }).isSetter);
                      return (
                        <li key={entry.number}>
                          <span>{entry.number}</span> {entry.name.replace(/\s*-\s*L[12]?\s*$/i, '')}{isLibero ? ' (L)' : ''}
                          {scouted(column.team) && !isLibero ? (
                            <label>
                              {' '}<input type="radio" name={`setter-${column.side}`} checked={marked} onChange={() => onSetterChange(column.team, entry.number)} /> {t('refertoWizardSetter')}
                            </label>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                  {report[index]?.notes.length ? <ul>{report[index].notes.map((note) => <li key={note}>{note}</li>)}</ul> : null}
                  <p className="form-hint">{t(report[index]?.archived ? 'setupRefertoTeamKnown' : 'setupRefertoTeamNew', { team: report[index]?.name ?? column.name, count: report[index]?.athletes ?? column.roster.length })}</p>
                </section>
              ))}
            </div>
            {error ? <p role="alert">{error}</p> : null}
            <button type="button" className="btn-primary" disabled={!canStart} onClick={onStart}>{isSubmitting ? t('creating') : t('refertoWizardStart')}</button>
          </>
        ) : null}
      </section>
    </main>
  );
}
