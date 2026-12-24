import arabicRegularUrl from '../../../assets/fonts/noto-arabic/OVSArabic-Regular.ttf?url';
import arabicBoldUrl from '../../../assets/fonts/noto-arabic/OVSArabic-Bold.ttf?url';
import ubuntuRegularUrl from '../../../assets/fonts/ubuntu/Ubuntu-Regular.ttf?url';
import ubuntuBoldUrl from '../../../assets/fonts/ubuntu/Ubuntu-Bold.ttf?url';
import ubuntuItalicUrl from '../../../assets/fonts/ubuntu/Ubuntu-Italic.ttf?url';
import ubuntuBoldItalicUrl from '../../../assets/fonts/ubuntu/Ubuntu-BoldItalic.ttf?url';
import notoSansJpRegularUrl from '../../../assets/fonts/noto-cjk/NotoSansJP-Regular.ttf?url';
import notoSansJpBoldUrl from '../../../assets/fonts/noto-cjk/NotoSansJP-Bold.ttf?url';
import notoSansScRegularUrl from '../../../assets/fonts/noto-cjk/NotoSansSC-Regular.ttf?url';
import notoSansScBoldUrl from '../../../assets/fonts/noto-cjk/NotoSansSC-Bold.ttf?url';
import openVolleyScoutLogoUrl from '../../../assets/openvolleyscout-ball-pdf.png?url';
import { pdfPrintTheme, readPrintLogo, type PrintTheme, type PrintThemeChoice } from '../../../lib/theme/print-theme';

/**
 * Shared PDF branding: colors, fonts and the OVS logo, plus the pdfmake
 * loading/registration plumbing. Used by the match report PDF and by the
 * analytics widget/tab PDF export, so every PDF produced by the app looks
 * visually consistent regardless of which feature generated it.
 */

/**
 * The colours of the document being built. They follow the print theme (OVS blue unless the user chose another)
 * and are set by `applyPdfTheme` at the start of each document, so the builders keep reading plain names.
 * COLOR_PRIMARY is the colour of titles and heading text; COLOR_BAND with COLOR_ON_BAND is a filled header.
 */
export let COLOR_PRIMARY = '#002554';
export let COLOR_BAND = '#002554';
export let COLOR_ON_BAND = '#ffffff';
export let COLOR_ACCENT = '#0169D8';
export let COLOR_SOFT_BG = '#eef5ff';
export let COLOR_BORDER = '#7f93b4';
export let COLOR_TEXT = '#111827';
export let COLOR_TOTALS_BG = '#dfe8f7';
export const COLOR_STARTER_BG = '#444444';
export let COLOR_MUTED = '#6b7280';

export function applyPdfTheme(own?: PrintThemeChoice): PrintTheme {
  const theme = pdfPrintTheme(own);
  COLOR_PRIMARY = theme.ink;
  COLOR_BAND = theme.primary;
  COLOR_ON_BAND = theme.onPrimary;
  COLOR_ACCENT = theme.accent;
  COLOR_SOFT_BG = theme.soft;
  COLOR_BORDER = theme.border;
  COLOR_TEXT = theme.text;
  COLOR_TOTALS_BG = theme.totals;
  COLOR_MUTED = theme.muted;
  return theme;
}

export type PdfMakeApi = {
  createPdf: (docDefinition: unknown) => { getBlob: () => Promise<Blob> };
  addFonts: (fonts: Record<string, unknown>) => void;
  addVirtualFileSystem: (vfs: Record<string, string>) => void;
};

let pdfMakeApiPromise: Promise<PdfMakeApi> | null = null;

/**
 * pdfmake's browser build is a webpack/UMD bundle - its named exports don't
 * survive ESM interop reliably (both Vite's dev-time analysis and Node's
 * import() produce named bindings that resolve to `undefined` or unrelated
 * bundled internals here). The real API object is always the module's
 * `.default`, so read from there instead of destructuring named imports.
 */
export async function loadPdfMakeApi(): Promise<PdfMakeApi> {
  if (!pdfMakeApiPromise) {
    pdfMakeApiPromise = import('pdfmake/build/pdfmake').then((mod) => {
      const namespace = mod as unknown as { default?: Partial<PdfMakeApi> } & Partial<PdfMakeApi>;
      const api = typeof namespace.default?.createPdf === 'function' ? namespace.default : namespace;
      if (typeof api.createPdf !== 'function' || typeof api.addFonts !== 'function' || typeof api.addVirtualFileSystem !== 'function') {
        throw new Error('pdfmake module did not expose the expected API');
      }
      return api as PdfMakeApi;
    });
  }
  return pdfMakeApiPromise;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x2000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

async function fetchAsBase64(url: string): Promise<string> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Could not load PDF asset ${url} (HTTP ${response.status})`);
  }
  const buffer = await response.arrayBuffer();
  return arrayBufferToBase64(buffer);
}

// The logo (the ball) as a small PNG: shown at 16-20 pt, 128 px is sharp
// enough and adds ~14 KB to a PDF.
let logoDataUrl: string | null = null;
let pdfAssetsReady: Promise<void> | null = null;

export async function ensurePdfAssetsReady(): Promise<void> {
  if (!pdfAssetsReady) {
    pdfAssetsReady = (async () => {
      const pdfMake = await loadPdfMakeApi();
      const [regular, bold, italic, boldItalic, logo] = await Promise.all([
        fetchAsBase64(ubuntuRegularUrl),
        fetchAsBase64(ubuntuBoldUrl),
        fetchAsBase64(ubuntuItalicUrl),
        fetchAsBase64(ubuntuBoldItalicUrl),
        fetchAsBase64(openVolleyScoutLogoUrl),
      ]);
      logoDataUrl = `data:image/png;base64,${logo}`;

      pdfMake.addVirtualFileSystem({
        'Ubuntu-Regular.ttf': regular,
        'Ubuntu-Bold.ttf': bold,
        'Ubuntu-Italic.ttf': italic,
        'Ubuntu-BoldItalic.ttf': boldItalic,
      });
      pdfMake.addFonts({
        [PDF_FONT_LATIN]: {
          normal: 'Ubuntu-Regular.ttf',
          bold: 'Ubuntu-Bold.ttf',
          italics: 'Ubuntu-Italic.ttf',
          bolditalics: 'Ubuntu-BoldItalic.ttf',
        },
      });
    })();
    pdfAssetsReady.catch(() => {
      pdfAssetsReady = null;
    });
  }
  return pdfAssetsReady;
}

/** Font family names registered with pdfmake. */
export const PDF_FONT_LATIN = 'Ubuntu';
export const PDF_FONT_JAPANESE = 'NotoSansJP';
export const PDF_FONT_CHINESE = 'NotoSansSC';
export const PDF_FONT_ARABIC = 'OVSArabic';

export type PdfFontFamily = typeof PDF_FONT_LATIN | typeof PDF_FONT_JAPANESE | typeof PDF_FONT_CHINESE | typeof PDF_FONT_ARABIC;

// Ubuntu has no CJK glyphs, so Japanese/Chinese text (UI strings or team and
// player names) would print as blanks. pdfmake cannot fall back per glyph, so
// a document containing CJK text is typeset entirely in a Noto Sans CJK font,
// which also covers Latin. Those fonts are ~2.5 MB per weight (subset by
// scripts/subset-cjk-fonts.py) and only fetched the first time they are needed.
const KANA_PATTERN = /[\u3040-\u30ff\u31f0-\u31ff\uff66-\uff9f]/;
const CJK_PATTERN = /[\u3000-\u303f\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;

/** The font family able to render `text`: Arabic for Arabic text, Japanese for kana, Chinese for other CJK text. */
export function pickPdfFontFamily(text: string): PdfFontFamily {
  if (/[\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff]/.test(text) && !CJK_PATTERN.test(text)) return PDF_FONT_ARABIC;
  if (KANA_PATTERN.test(text)) return PDF_FONT_JAPANESE;
  if (CJK_PATTERN.test(text)) return PDF_FONT_CHINESE;
  return PDF_FONT_LATIN;
}

const SCRIPT_FONT_FILES: Record<Exclude<PdfFontFamily, typeof PDF_FONT_LATIN>, { regular: string; bold: string }> = {
  [PDF_FONT_ARABIC]: { regular: arabicRegularUrl, bold: arabicBoldUrl },
  [PDF_FONT_JAPANESE]: { regular: notoSansJpRegularUrl, bold: notoSansJpBoldUrl },
  [PDF_FONT_CHINESE]: { regular: notoSansScRegularUrl, bold: notoSansScBoldUrl },
};

const scriptFontsReady = new Map<PdfFontFamily, Promise<void>>();

function ensureScriptFontReady(family: Exclude<PdfFontFamily, typeof PDF_FONT_LATIN>): Promise<void> {
  let ready = scriptFontsReady.get(family);
  if (!ready) {
    ready = (async () => {
      const pdfMake = await loadPdfMakeApi();
      const files = SCRIPT_FONT_FILES[family];
      const [regular, bold] = await Promise.all([fetchAsBase64(files.regular), fetchAsBase64(files.bold)]);
      pdfMake.addVirtualFileSystem({
        [`${family}-Regular.ttf`]: regular,
        [`${family}-Bold.ttf`]: bold,
      });
      // Script fallback fonts use upright faces for italic styles.
      pdfMake.addFonts({
        [family]: {
          normal: `${family}-Regular.ttf`,
          bold: `${family}-Bold.ttf`,
          italics: `${family}-Regular.ttf`,
          bolditalics: `${family}-Bold.ttf`,
        },
      });
    })();
    ready.catch(() => scriptFontsReady.delete(family));
    scriptFontsReady.set(family, ready);
  }
  return ready;
}

/**
 * Registers the fonts needed to typeset `text` and returns the family to use
 * as the document's default font.
 */
export async function preparePdfFont(text: string): Promise<PdfFontFamily> {
  await ensurePdfAssetsReady();
  const family = pickPdfFontFamily(text);
  if (family !== PDF_FONT_LATIN) {
    await ensureScriptFontReady(family);
  }
  return family;
}

/**
 * The OVS logo (the ball) as a pdfmake image node fitting a `width` × `height`
 * box (in points). Available once ensurePdfAssetsReady() has run; an empty
 * text node otherwise, so a PDF never fails for its logo.
 */
export function buildPdfLogo(width: number, height: number): Record<string, unknown> {
  return logoDataUrl ? { width, image: logoDataUrl, fit: [width, height] } : { width, text: '' };
}

/** The OVS logo on a white plate, for a coloured band: its blues would be lost on a dark one. */
function buildPdfLogoPlate(): Record<string, unknown> {
  if (!logoDataUrl) return { width: 46, text: '' };
  // One drawing, not a picture laid over a shape: in a short header the picture would be left out.
  return {
    width: 46,
    svg: '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="46" height="26" viewBox="0 0 46 26">'
      + '<rect width="46" height="26" rx="4" fill="#ffffff"/>'
      + `<image x="4" y="3.25" width="38" height="19.5" xlink:href="${logoDataUrl}"/></svg>`,
  };
}

/** The club logo chosen in Settings, as a column at the right of a PDF header; nothing when there is none. */
export function buildClubLogoColumn(width: number, height: number): Record<string, unknown>[] {
  const logo = readPrintLogo();
  return logo ? [{ width, image: logo, fit: [width, height], alignment: 'right' }] : [];
}

/**
 * The header of the statistics PDFs: a band in the colour of the print theme with the logo, the match
 * and the title of the view, `right` (a score) and the club logo. Every view uses it, so files
 * exported from different tabs look like parts of one report.
 */
export function buildPdfHeaderBand({ matchLabel, title, right }: { matchLabel: string; title: string; right?: string }): Record<string, unknown> {
  return {
    table: {
      widths: ['*'],
      body: [[{
        fillColor: COLOR_BAND,
        border: [false, false, false, false],
        margin: [20, 8, 20, 8],
        columns: [
          buildPdfLogoPlate(),
          {
            width: '*',
            margin: [8, 0, 0, 0],
            stack: [
              { text: matchLabel, fontSize: 8, bold: true, color: COLOR_ON_BAND },
              { text: title, fontSize: 13, bold: true, color: COLOR_ON_BAND, margin: [0, 2, 0, 0] },
            ],
          },
          ...(right ? [{ width: 'auto', text: right, fontSize: 18, bold: true, color: COLOR_ON_BAND, margin: [8, 1, 8, 0] }] : []),
          ...buildClubLogoColumn(34, 34),
        ],
      }]],
    },
  };
}

/** The foot of the statistics PDFs: a thin line, the logo, the credit line(s) and the page number. */
export function buildPdfFooterRow({ text, page, pages, pageWidth, marginX = 24 }: {
  text: string | readonly string[];
  page: number;
  pages: number;
  pageWidth: number;
  marginX?: number;
}): Record<string, unknown> {
  const lines = typeof text === 'string' ? [text] : text;
  return {
    margin: [marginX, 4, marginX, 0],
    stack: [
      { canvas: [{ type: 'line', x1: 0, y1: 0, x2: pageWidth - 2 * marginX, y2: 0, lineWidth: 0.5, lineColor: '#cbd5e1' }], margin: [0, 0, 0, 4] },
      {
        columns: [
          buildPdfLogo(12, 10),
          { width: '*', stack: lines.map((line) => ({ text: line, fontSize: 6, color: COLOR_PRIMARY })), margin: [4, 1, 0, 0] },
          { width: 'auto', text: `${page} / ${pages}`, fontSize: 6, color: COLOR_PRIMARY, alignment: 'right', margin: [6, 1, 0, 0] },
        ],
      },
    ],
  };
}

/** Embedded logo shared by standalone tactical SVG exports. */
export function getPdfLogoDataUrl(): string { return logoDataUrl ?? ''; }
