import { useState } from 'react';
import { shareBaseUrl } from '@src/lib/utils/share-base-url';
import { ActionIcon } from '@src/components/ActionIcon';
import { ExternalLink } from '@src/components/ExternalLink';
import { copyText } from '@src/lib/utils/copy-text';
import { saveFile } from '@src/lib/utils/save-file';
import { useTranslation } from '@src/i18n';
import { encodePlaylistFile, isLocalPlaylist, PLAYLIST_FILE_EXTENSION, type PlaylistDocument } from './playlist-file';
import { sharedPlaylistExpiryAfter } from './youtube-share-link';

export function PlaylistFileActions({ playlist, fileBaseName, expiresInDays }: {
  playlist: PlaylistDocument;
  fileBaseName: string;
  expiresInDays?: number | null;
}) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState(false);
  const base = shareBaseUrl();
  const playerUrl = `${base.replace(/\/+$/, '')}/#/player`;
  const instructions = t(isLocalPlaylist(playlist) ? 'videoPlaylistLocalInstructions' : 'videoPlaylistFileInstructions', { url: playerUrl });
  const save = async () => {
    setError(false);
    try {
      const document = expiresInDays === undefined ? playlist : { ...playlist, expiresAt: sharedPlaylistExpiryAfter(expiresInDays) };
      await saveFile(`${fileBaseName}${PLAYLIST_FILE_EXTENSION}`, encodePlaylistFile(document), 'application/json');
    } catch (cause) {
      console.error('Error saving playlist file:', cause);
      setError(true);
    }
  };
  const local = isLocalPlaylist(playlist);
  return <section className="playlist-share" aria-label={t('videoPlaylistShareTitle')}>
    <header className="playlist-share__head">
      <h4>{t('videoPlaylistShareTitle')}</h4>
      <p>{t(local ? 'videoPlaylistShareSummaryLocal' : 'videoPlaylistShareSummaryLink', { count: playlist.clips.length })}</p>
    </header>
    <div className="playlist-share__actions">
      <button type="button" className="btn-secondary" onClick={() => void save()} disabled={!playlist.clips.length}>
        <ActionIcon name="export" />{t('videoPlaylistFileExport')}
      </button>
      <button type="button" className="btn-secondary" onClick={() => void copyText(instructions, null).then(setCopied)}>
        {t(copied ? 'videoPlaylistFileInstructionsCopied' : 'videoPlaylistFileCopyInstructions')}
      </button>
    </div>
    <ol className="playlist-share__steps">
      <li>{t('videoPlaylistShareStepSend')}</li>
      {local ? <li>{t('videoPlaylistShareStepVideo')}</li> : null}
      <li>
        {t('videoPlaylistShareStepOpen')}{' '}
        <ExternalLink href={playerUrl}>{t('videoSharedPlayerOpenInBrowser')}</ExternalLink>
      </li>
    </ol>
    {error ? <p className="video-analysis__error" role="alert">{t('videoPlaylistFileSaveError')}</p> : null}
  </section>;
}
