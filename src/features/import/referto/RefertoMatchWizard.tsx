// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useRef, useState, type ChangeEvent, type ReactNode } from 'react';
import type { MatchReferto } from '@src/domain/match/referto';
import { useTranslation } from '@src/i18n';
import type { RefertoMatch } from '@src/vendor/referto/parser-api';
import { setRallies } from '@src/vendor/referto/rallies.js';
import { toMatchReferto } from './referto-record';
import { formatDateInput, formatTimeInput, parseDateInput, parseTimeInput } from '@src/lib/utils/locale-input';
import { HalfCourt } from './HalfCourt';
import './referto-wizard.css';
import type { RefertoImportReport } from './SetupRefertoField';

export interface RefertoWizardForm {
  competitionName: string;
  matchNumber: string;
  matchDate: string;
  startTime: string;
  venue: string;
}

/** A date or time typed in the format of the app language; the value goes up as ISO when it is valid. */
function TypedInput({ value, format, parse, placeholder, onChange }: {
  value: string;
  format: (iso: string) => string;
  parse: (text: string) => string | null;
  placeholder: string;
  onChange: (iso: string) => void;
}) {
  const [text, setText] = useState<string | null>(null);
  const shown = text ?? format(value);
  const invalid = text !== null && parse(text) === null;
  return (
    <input
      value={shown}
      inputMode="numeric"
      placeholder={placeholder}
      aria-invalid={invalid}
      onChange={(event) => {
        setText(event.target.value);
        const parsed = parse(event.target.value);
        if (parsed !== null) onChange(parsed);
      }}
      onBlur={() => setText(null)}
    />
  );
}

const LIBERO_SUFFIX = /\s*-\s*L[12]?\s*$/i;

type Scout = 'both' | 'own' | 'other';

/**
 * Experimental, Italy only: "scout a match already played, from its scoresheet". Reads the PDF, shows what was
 * read (and asks to confirm it when it came from OCR), then the match details, the athletes of the two teams
 * side by side with the setter to choose, and which team(s) to scout (press the team name). Start goes on to
 * scouting set 1, whose lineups, serve, substitutions and time-outs come from the scoresheet.
 */
export function RefertoMatchWizard({
  referto, report, form, scout, ownIsHome, homeName, awayName, error, isSubmitting,
  initialFile, editing = false, hasVideoAlready = false, videoSlot, onField, onLoaded, onScoutChange, onSetterChange, onStart, onBack,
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
  /** The match already exists (back from the set start): teams are fixed, only setters, details and video change. */
  editing?: boolean;
  hasVideoAlready?: boolean;
  /** The PDF already chosen on the first screen: it is read as soon as this one opens. */
  initialFile?: File | null;
  onField: (field: keyof RefertoWizardForm, value: string) => void;
  onLoaded: (referto: MatchReferto) => void;
  onScoutChange: (mode: Scout) => void;
  onSetterChange: (team: 'own' | 'other', number: number, checked: boolean) => void;
  onStart: () => void;
  onBack: () => void;
}) {
  const { t, locale } = useTranslation();
  const [inputKey, setInputKey] = useState(0);
  const [progress, setProgress] = useState<string[]>([]);
  const [notices, setNotices] = useState<string[]>([]);
  const [readError, setReadError] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [hasVideo, setHasVideo] = useState(false);
  // No team is selected until the scout presses one: both buttons start unpressed.
  const [teamsChosen, setTeamsChosen] = useState(editing);
  const [setIndex, setSetIndex] = useState(0);

  const readPdf = async (file: File) => {
    setReadError(''); setNotices([]); setConfirmed(false);
    try {
      setProgress([t('refertoImportWorking')]);
      const { importPdf } = await import('@src/vendor/referto/pdf.js');
      const data = await importPdf(file, {
        onProgress: (step: string) => setProgress((current) => (current.at(-1) === step ? current : [...current, step])),
        onNotice: (notice: string) => setNotices((current) => [...current, notice]),
      });
      onLoaded(toMatchReferto(data));
    } catch (failure) {
      setReadError(`${t('refertoImportNotFipav')} ${failure instanceof Error ? failure.message : ''}`.trim());
    } finally {
      setProgress([]);
      setInputKey((key) => key + 1);
    }
  };

  const readFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) void readPdf(file);
  };

  useEffect(() => { if (hasVideoAlready) setHasVideo(true); }, [hasVideoAlready]);

  const startedRef = useRef(false);
  useEffect(() => {
    if (initialFile && !referto && !startedRef.current) {
      startedRef.current = true;
      void readPdf(initialFile);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const data = referto?.data as RefertoMatch | undefined;
  // Read by OCR (TieBreakTech): the scout confirms the content before going on.
  const needsConfirm = data?.sourceFormat === 'TBT';
  const canStart = Boolean(data) && (!needsConfirm || confirmed) && teamsChosen && !isSubmitting;

  // Left column = home team, right column = away team.
  const columns = data ? ([
    { side: 'home' as const, name: homeName, team: ownIsHome ? 'own' as const : 'other' as const, roster: ownIsHome ? data.roster : data.opponentRoster },
    { side: 'away' as const, name: awayName, team: ownIsHome ? 'other' as const : 'own' as const, roster: ownIsHome ? data.opponentRoster : data.roster },
  ]) : [];
  const scouted = (team: 'own' | 'other') => teamsChosen && (scout === 'both' || scout === team);
  const toggleTeam = (team: 'own' | 'other') => {
    const other = team === 'own' ? 'other' : 'own';
    if (!teamsChosen) {
      setTeamsChosen(true);
      onScoutChange(team);
      return;
    }
    if (scout === 'both') onScoutChange(other);
    else if (scout === other) onScoutChange('both');
    // Pressing the only scouted team keeps it: at least one team is scouted.
  };

  return (
    <main className="match-setup-page match-setup-page--with-nav">
      <section className="setup-referto-wizard">
        <h1>{t('refertoWizardTitle')}</h1>
        <p className="form-hint">{t('refertoWizardHint')}</p>
        {!data && progress.length === 0 ? <button type="button" className="btn-secondary btn-small" onClick={onBack}>{t('back')}</button> : null}

        {!data && progress.length === 0 && (!initialFile || readError) ? (
          <input key={inputKey} type="file" accept="application/pdf,.pdf" aria-label={t('refertoImportChoose')} onChange={readFile} />
        ) : null}
        {progress.length > 0 ? <div role="status" className="setup-referto-wizard__progress">{progress.map((step, index) => <p key={index}>{step}</p>)}</div> : null}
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
              <label>{t('matchDate')} <TypedInput value={form.matchDate} format={(iso) => formatDateInput(iso, locale)} parse={(text) => parseDateInput(text, locale)} placeholder={formatDateInput('2026-11-25', locale)} onChange={(iso) => onField('matchDate', iso)} /></label>
              <label>{t('startTime')} ({t('optional')}) <TypedInput value={form.startTime} format={formatTimeInput} parse={parseTimeInput} placeholder="HH:MM" onChange={(iso) => onField('startTime', iso)} /></label>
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
                    <button type="button" className="btn-secondary" aria-pressed={scouted(column.team)} disabled={editing} onClick={() => toggleTeam(column.team)}>
                      {column.name}
                    </button>
                  </h2>
                  {teamsChosen && !scouted(column.team) ? <p className="form-hint">{t('refertoWizardNotScouted')}</p> : null}
                  <ul className="setup-referto-wizard__athletes">
                    <li className="setup-referto-wizard__athletes-head" aria-hidden="true"><abbr title={t('refertoWizardSetter')}>{t('refertoWizardSetterShort')}</abbr></li>
                    {column.roster.map((entry) => {
                      const isLibero = /\s*-\s*L[12]?\s*$/i.test(entry.name);
                      const marked = Boolean((entry as { isSetter?: boolean }).isSetter);
                      return (
                        <li key={entry.number}>
                          <span>{entry.number}</span> {entry.name.replace(/\s*-\s*L[12]?\s*$/i, '')}{isLibero ? ' (L)' : ''}
                          {!isLibero ? (
                            <input type="checkbox" aria-label={t('refertoWizardSetter')} title={t('refertoWizardSetter')} checked={marked} onChange={(event) => onSetterChange(column.team, entry.number, event.target.checked)} />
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
            <div className="setup-referto-wizard__teams setup-referto-wizard__courts">
              {columns.map((column) => (
                <div key={column.side}>
                  {data.sets[setIndex] ? (
                  <figure className="setup-referto-wizard__lineup">
                    <p className="setup-referto-wizard__phase">{t(setRallies(data.sets[setIndex]).servesFirst === column.team ? 'serve' : 'receive')}</p>
                    <HalfCourt
                      lineup={column.team === 'own' ? data.sets[setIndex].lineup : data.sets[setIndex].opponentLineup}
                      setters={new Map(column.roster.filter((entry) => (entry as { isSetter?: boolean }).isSetter).map((entry) => [Number(entry.number), entry.name.replace(LIBERO_SUFFIX, '')]))}
                      liberos={new Map(column.roster.filter((entry) => LIBERO_SUFFIX.test(entry.name)).map((entry) => [Number(entry.number), entry.name.replace(LIBERO_SUFFIX, '')]))}
                      label={`${column.name} - ${t('refertoWizardStartingLineup')}`}
                    />
                    <figcaption>
                      <button type="button" className="btn-secondary btn-small" aria-label={t('back')} disabled={setIndex === 0} onClick={() => setSetIndex(setIndex - 1)}>&lArr;</button>
                      <span>{t('setLabel', { setNumber: setIndex + 1 })}</span>
                      <button type="button" className="btn-secondary btn-small" aria-label={t('next')} disabled={setIndex >= data.sets.length - 1} onClick={() => setSetIndex(setIndex + 1)}>&rArr;</button>
                    </figcaption>
                  </figure>
                ) : null}
                </div>
              ))}
            </div>
            {error ? <p role="alert">{error}</p> : null}
            <button type="button" className="btn-primary" disabled={!canStart} onClick={onStart}>{isSubmitting ? t('creating') : t('refertoWizardStart')}</button>
            {editing ? <button type="button" className="btn-secondary" onClick={onBack}>{t('back')}</button> : null}
          </>
        ) : null}
      </section>
    </main>
  );
}
