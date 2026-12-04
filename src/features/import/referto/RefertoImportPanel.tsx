// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMemo, useState, type ChangeEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAppStore } from '@src/app/store/app-store';
import type { MatchReferto } from '@src/domain/match/referto';
import { refertoOwnSide } from '@src/features/analytics/referto/referto-analysis';
import { useTranslation } from '@src/i18n';
import { matchRepository, type MatchSummaryRecord } from '@src/infrastructure/repositories';
import type { RefertoMatch } from '@src/vendor/referto/parser-api';
import sourceInfo from '@src/vendor/referto/SOURCE.json';
import { refertoStudyState, toMatchReferto } from './referto-record';

const squash = (text: string): string => text.toUpperCase().replace(/[^A-Z0-9]/g, '');

/**
 * Experimental, Italy only: reads the PDF of a FIPAV scoresheet on this device and either adds it to a
 * match already in OVS or makes a new match from it (points, lineups, substitutions, time-outs).
 * The reading (PDF, and OCR for TieBreakTech) is the code of Referto Volley, loaded only here.
 */
export function RefertoImportPanel({ matches, onChanged }: {
  matches: readonly MatchSummaryRecord[];
  onChanged: () => void | Promise<void>;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const closeProject = useAppStore((state) => state.closeProject);
  const [inputKey, setInputKey] = useState(0);
  const [progress, setProgress] = useState('');
  const [notices, setNotices] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [referto, setReferto] = useState<{ data: RefertoMatch; fileName: string } | null>(null);
  const [targetId, setTargetId] = useState('');
  const [message, setMessage] = useState('');

  const reset = () => { setReferto(null); setProgress(''); setNotices([]); setError(''); setMessage(''); setTargetId(''); setInputKey((key) => key + 1); };

  const sameDay = (match: MatchSummaryRecord, date: unknown) => {
    const wanted = String(date ?? '').slice(0, 10);
    return !wanted || !match.playedAt || match.playedAt.slice(0, 10) === wanted;
  };

  /** The match of this scoresheet: taken from the archive when it is there, else a new one starts from it. */
  const place = async (data: RefertoMatch, fileName: string) => {
    const names = [squash(data.team), squash(data.opponent)];
    const found = matches.filter((match) => {
      const own = [squash(match.homeTeamName), squash(match.awayTeamName)];
      return names.every((name) => own.includes(name)) && sameDay(match, data.date);
    });
    if (found.length === 1 && await attachTo(found[0].id, data)) return;
    if (found.length === 0) {
      closeProject();
      navigate('/match', { state: { referto: toMatchReferto(data) } });
      return;
    }
    setReferto({ data, fileName });
  };

  const readFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setError(''); setMessage(''); setReferto(null); setNotices([]);
    try {
      const working = t('refertoImportWorking');
      setProgress(working);
      const { importPdf } = await import('@src/vendor/referto/pdf.js');
      const data = await importPdf(file, { onProgress: (step: string) => setProgress(`${working} ${step}`), onNotice: (notice: string) => setNotices((current) => [...current, notice]) });
      await place(data, file.name);
    } catch (readError) {
      setError(`${t('refertoImportNotFipav')} ${readError instanceof Error ? readError.message : ''}`.trim());
    } finally {
      setProgress('');
    }
  };

  const ordered = useMemo(() => {
    if (!referto) return [...matches];
    const names = [squash(referto.data.team), squash(referto.data.opponent)];
    const score = (match: MatchSummaryRecord) => [match.homeTeamName, match.awayTeamName].filter((name) => names.includes(squash(name))).length;
    return [...matches].sort((a, b) => score(b) - score(a) || b.updatedAt - a.updatedAt);
  }, [matches, referto]);

  /** Adds the scoresheet to the match; false when it does not look like that match. */
  const attachTo = async (id: string, data: RefertoMatch): Promise<boolean> => {
    const project = await matchRepository.getById(id);
    if (!project) return false;
    const candidate = { ...project, referto: toMatchReferto(data) };
    if (refertoOwnSide(candidate) === null) {
      setMessage(t('refertoImportNotThisMatch'));
      return false;
    }
    await matchRepository.update(candidate);
    await onChanged();
    reset();
    setMessage(t('refertoImportAttached'));
    // The scoresheet analysis of this match is what the scoresheet is for: open it.
    navigate('/team-analysis', { state: refertoStudyState(candidate) });
    return true;
  };

  const attach = async () => {
    if (referto && targetId) await attachTo(targetId, referto.data);
  };

  const sets = referto ? referto.data.sets.map((set) => `${set.scoreOwn}-${set.scoreOther}`).join(', ') : '';

  return (
    <section className="load-data-page__referto" aria-label={t('refertoImportTitle')}>
      <h3>{t('refertoImportTitle')}</h3>
      <p>{t('refertoImportHint')}</p>
      <input key={inputKey} type="file" accept="application/pdf,.pdf" aria-label={t('refertoImportChoose')} onChange={(event) => void readFile(event)} />
      {progress ? <p role="status">{progress}</p> : null}
      {notices.map((notice) => <p key={notice}>{notice}</p>)}
      {error ? <p role="alert">{error}</p> : null}
      {message ? <p role="status">{message}</p> : null}
      {referto ? (
        <div>
          <p><strong>{t('refertoImportRead', { team: referto.data.team, opponent: referto.data.opponent, date: referto.data.date, sets })}</strong></p>
          <fieldset>
            <legend>{t('refertoImportAttach')}</legend>
            <select value={targetId} aria-label={t('refertoImportAttachSelect')} onChange={(event) => setTargetId(event.target.value)}>
              <option value="">{t('refertoImportAttachSelect')}</option>
              {ordered.map((match) => <option key={match.id} value={match.id}>{match.homeTeamName} - {match.awayTeamName}{match.playedAt ? ` (${match.playedAt.slice(0, 10)})` : ''}</option>)}
            </select>
            <button type="button" disabled={!targetId} onClick={() => void attach()}>{t('refertoImportAttachButton')}</button>
          </fieldset>
          <button type="button" onClick={reset}>{t('refertoImportClose')}</button>
        </div>
      ) : null}
      <p>{t('refertoImportElsewhere')} <a href="https://refertogara.volleyserve.it/" target="_blank" rel="noreferrer">Referto Volley</a></p>
    </section>
  );
}
