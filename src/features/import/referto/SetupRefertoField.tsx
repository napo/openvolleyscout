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
export function SetupRefertoField({ referto, onLoaded, onClear }: {
  referto: MatchReferto | null;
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
        <p role="status">
          {t('setupRefertoLoaded', { team: (referto.data as RefertoMatch).team, opponent: (referto.data as RefertoMatch).opponent })}{' '}
          <button type="button" className="btn-secondary btn-small" onClick={onClear}>{t('setupRefertoRemove')}</button>
        </p>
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
