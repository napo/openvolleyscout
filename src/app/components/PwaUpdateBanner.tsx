import { Modal } from '@src/components/Modal';
import { useEffect, useState } from 'react';
import { registerSW } from 'virtual:pwa-register';
import { useTranslation } from '@src/i18n';
import { ExternalLink } from '@src/components/ExternalLink';
import { APP_METADATA } from '@src/lib/constants/app';
import { APP_TABS_CHANNEL, answerSharedPages, isSharedPageHash, isTheAppOpenElsewhere } from './shared-page-update';
import './pwa-update-banner.css';

type UpdateServiceWorker = (reloadPage?: boolean) => Promise<void>;

let updateServiceWorker: UpdateServiceWorker | null = null;
const listeners = new Set<() => void>();
let needsRefresh = false;

// Registered once for the whole app. A new version waits instead of reloading
// by itself, so it can never interrupt a rally; the banner lets the scout pick the moment.
// A page opened from a shared link shows no banner and has nothing to interrupt: it takes
// the new version at once, unless the app itself is open in another tab of this browser.
if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  const tabs = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(APP_TABS_CHANNEL) : null;
  answerSharedPages(tabs, () => !isSharedPageHash(window.location.hash));
  updateServiceWorker = registerSW({
    immediate: true,
    onNeedRefresh() {
      needsRefresh = true;
      listeners.forEach((listener) => listener());
      if (!isSharedPageHash(window.location.hash)) return;
      void isTheAppOpenElsewhere(tabs).then((openElsewhere) => {
        if (!openElsewhere && isSharedPageHash(window.location.hash)) void updateServiceWorker?.(true);
      });
    },
  });
}

export function PwaUpdateBanner() {
  const { t } = useTranslation();
  const [visible, setVisible] = useState(needsRefresh);

  useEffect(() => {
    const show = () => setVisible(true);
    listeners.add(show);
    return () => {
      listeners.delete(show);
    };
  }, []);

  if (!visible || !updateServiceWorker) {
    return null;
  }

  return (
    <Modal className="pwa-update-backdrop" ariaLabel={t('pwaUpdateAvailable')} onClose={() => setVisible(false)}>
      <div className="pwa-update-banner">
        <p className="pwa-update-banner__message">{t('pwaUpdateAvailable')}</p>
        <div className="pwa-update-banner__actions">
          <ExternalLink href={APP_METADATA.urls.donation} className="pwa-update-banner__later">
            {t('updateDonate')}
          </ExternalLink>
          <button type="button" className="pwa-update-banner__later" onClick={() => setVisible(false)}>
            {t('pwaUpdateLater')}
          </button>
          <button type="button" className="pwa-update-banner__now" onClick={() => void updateServiceWorker?.(true)}>
            {t('pwaUpdateNow')}
          </button>
        </div>
      </div>
    </Modal>
  );
}
