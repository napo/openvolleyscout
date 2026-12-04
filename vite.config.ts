import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { resolve } from 'path';
import type { Plugin } from 'vite';
import { buildTutorialPreviewPage, listTutorialPreviews } from './src/features/landing/tutorials/tutorial-previews';
import { buildStatsViewerPreviewPage, STATS_VIEWER_PREVIEW_PATH, STATS_VIEWER_PREVIEW_TEXTS } from './src/features/analytics/export/stats-preview';
import { APP_METADATA } from './src/lib/constants/app';
import { it } from './src/i18n/locales/it';
import { en } from './src/i18n/locales/en';

const isTauri = Boolean(process.env.TAURI_ENV_PLATFORM);

/**
 * One small page per tutorial, <base>/tutorial/<slug>/, so a shared tutorial
 * link shows its own title and picture in chats (crawlers ignore #/…).
 */
function tutorialPreviewPages(): Plugin {
  return {
    name: 'ovs-tutorial-preview-pages',
    apply: 'build',
    generateBundle() {
      for (const preview of listTutorialPreviews()) {
        const key = preview.titleKey as keyof typeof it;
        this.emitFile({
          type: 'asset',
          fileName: `tutorial/${preview.slug}/index.html`,
          source: buildTutorialPreviewPage(
            preview,
            { title: it[key] ?? en[key as keyof typeof en], subtitle: `Tutorial · ${en[key as keyof typeof en] ?? it[key]}`, appName: APP_METADATA.name },
            APP_METADATA.urls.webApp,
          ),
        });
      }
    },
  };
}

/**
 * <base>/stats-viewer/: static page with the social preview of shared statistics links
 * (crawlers ignore #/…); it forwards the fragment to the viewer inside the app.
 */
function statsViewerPreviewPage(): Plugin {
  return {
    name: 'ovs-stats-viewer-preview-page',
    apply: 'build',
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: `${STATS_VIEWER_PREVIEW_PATH}/index.html`,
        source: buildStatsViewerPreviewPage(STATS_VIEWER_PREVIEW_TEXTS, APP_METADATA.urls.webApp),
      });
    },
  };
}

export default defineConfig({
  // Web base path: the app is served at the root of https://scout.volleyserve.it (OVS_WEB_BASE overrides it)
  // (or change the default) when the app is served from the root of its own domain.
  base: isTauri ? './' : (process.env.OVS_WEB_BASE ?? '/'),
  build: {
    rollupOptions: {
      output: {
        // Scoresheet reader (src/vendor/referto): the OCR models keep their own file name, in a folder,
        // because tesseract.js builds their address from the folder and the language. Same rule as in
        // analisirefertogara/webapp/vite.config.js (Vite 8 there calls the option rolldownOptions): keep the two in step.
        assetFileNames: (asset) => {
          const names = (asset as { names?: string[] }).names ?? [asset.name ?? ''];
          return names.some((name) => name.endsWith('.traineddata.gz'))
            ? 'assets/ocr-4.0.0_best_int/[name][extname]'
            : 'assets/[name]-[hash][extname]';
        },
      },
    },
  },
  optimizeDeps: {
    exclude: ['pdfjs-dist'],
  },
  plugins: [
    react(),
    // Web build only: installable on tablet/phone home screens and usable
    // offline in the gym. Tauri builds already ship everything locally.
    ...(isTauri
      ? []
      : [
          tutorialPreviewPages(),
          statsViewerPreviewPage(),
          VitePWA({
            // New versions wait instead of reloading by themselves, so an update never
            // interrupts a rally; PwaUpdateBanner registers the worker and asks the scout.
            registerType: 'prompt',
            injectRegister: null,
            includeAssets: ['favicon.ico', 'favicon-32x32.png', 'apple-touch-icon.png'],
            manifest: {
              name: 'OpenVolleyScout',
              short_name: 'OpenVolleyScout',
              description: 'Free software volleyball scouting and analysis',
              display: 'standalone',
              orientation: 'any',
              background_color: '#ffffff',
              theme_color: '#002554',
              icons: [
                { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
                { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png' },
                { src: 'pwa-maskable-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
              ],
            },
            workbox: {
              // Streams Google Drive videos with the access token (see the file).
              importScripts: ['ovs-stream-sw.js'],
              globPatterns: ['**/*.{js,css,html,ico,png,svg,ttf,wasm,dvw}'],
              // The CJK PDF fonts (~10 MB) are only needed for Japanese/Chinese
              // reports: fetched on first use, then kept for offline use.
              // The social preview is only for shared links, never needed offline.
              // Tutorial screenshots load when a tutorial is opened, not on install.
              // The scoresheet reader (experimental, Italy only: PDF worker, OCR engine and fonts, ~10 MB) is fetched on first use.
              globIgnores: ['**/NotoSans*.ttf', '**/social-preview.png', '**/social-preview-stats.png', '**/tutorials/**', '**/oauth-callback.html', '**/tesseract-core*', '**/pdf-worker*', '**/standard_fonts/**'],
              runtimeCaching: [
                {
                  urlPattern: /\/NotoSans[^/]*\.ttf$/,
                  handler: 'CacheFirst',
                  options: { cacheName: 'pdf-cjk-fonts', expiration: { maxEntries: 8 } },
                },
                {
                  // Scoresheet reader files: downloaded when first needed, then kept for offline use.
                  urlPattern: /\/(assets\/(tesseract-core|pdf-worker|worker\.min)[^/]*|assets\/ocr-[^/]+\/[^/]+\.traineddata\.gz|standard_fonts\/[^/]+)$/,
                  handler: 'CacheFirst',
                  options: { cacheName: 'referto-reader', expiration: { maxEntries: 40 } },
                },
              ],
              // The main bundle is a few MB; the default 2 MiB limit would skip it.
              maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
              navigateFallback: 'index.html',
              // Shared tutorial links, OAuth callback and privacy policy have their own pages (must not fall back to index.html).
              navigateFallbackDenylist: [/\/tutorial\//, /\/stats-viewer\//, /\/oauth-callback\.html/, /\/privacy\.html/],
            },
          }),
        ]),
  ],
  resolve: {
    alias: {
      '@src': resolve(__dirname, './src'),
      // No service worker in desktop builds: stand in for the PWA virtual module.
      ...(isTauri ? { 'virtual:pwa-register': resolve(__dirname, './src/app/components/pwa-register-stub.ts') } : {}),
    },
  },
  server: {
    watch: {
      ignored: ['**/src-tauri/target/**', '**/node_modules/**'],
    },
  },
});
