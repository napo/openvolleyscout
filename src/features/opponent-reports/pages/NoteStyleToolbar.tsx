// SPDX-License-Identifier: AGPL-3.0-or-later
import type { OpponentReportNoteStyle } from '@src/domain/opponent-report/types';
import { useTranslation } from '@src/i18n';
import type { TranslationKey } from '@src/i18n/translations';
import { NOTE_COLORS, NOTE_SIZES, noteSizeOf, patchNoteStyle, type NoteSize } from '../model/note-style';
import './note-style-toolbar.css';

const SIZE_KEYS: Record<NoteSize, TranslationKey> = { small: 'noteStyleSizeSmall', normal: 'noteStyleSizeNormal', large: 'noteStyleSizeLarge', xlarge: 'noteStyleSizeExtraLarge' };
const COLOR_KEYS: Record<(typeof NOTE_COLORS)[number]['id'], TranslationKey> = { black: 'noteStyleColorBlack', grey: 'noteStyleColorGrey', red: 'noteStyleColorRed', blue: 'noteStyleColorBlue', green: 'noteStyleColorGreen', orange: 'noteStyleColorOrange' };

const AlignIcon = ({ align }: { align: 'left' | 'center' | 'right' | 'justify' }) => {
  const short = align === 'left' ? [2, 10] : align === 'right' ? [6, 14] : align === 'justify' ? [2, 14] : [4, 12];
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <path d={`M2 3h12M${short[0]} 6.5h${short[1] - short[0]}M2 10h12M${short[0]} 13.5h${short[1] - short[0]}`} stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" fill="none" />
    </svg>
  );
};

/**
 * Compact toolbar beside a note printed next to a court: size, bold, italic, underline,
 * strikethrough, colour and alignment. The printed font family never changes.
 */
export function NoteStyleToolbar({ style, onChange, onSelectionPatch, onClearParts, hasParts, paragraphs }: {
  style: OpponentReportNoteStyle | undefined;
  onChange: (next: OpponentReportNoteStyle | undefined) => void;
  /** With text selected in the note: size, weight and colour change only that text (alignment stays the note's). */
  onSelectionPatch?: (patch: Parameters<typeof patchNoteStyle>[1]) => void;
  /** Takes the style off the parts of the note that have their own. */
  onClearParts?: () => void;
  hasParts?: boolean;
  /** A note of several paragraphs: the alignment buttons act on the paragraph of the cursor, not on the whole note. */
  paragraphs?: { current: 'left' | 'center' | 'right' | 'justify'; onPick: (align: 'left' | 'center' | 'right' | 'justify') => void };
}) {
  const { t } = useTranslation();
  const set = (patch: Parameters<typeof patchNoteStyle>[1]) => {
    const onlyAlign = Object.keys(patch).every((key) => key === 'align');
    if (onSelectionPatch && !onlyAlign) onSelectionPatch(patch);
    else onChange(patchNoteStyle(style, patch));
  };
  const toggle = (key: 'bold' | 'italic' | 'underline' | 'strike', label: string, glyph: JSX.Element) => (
    <button type="button" className="note-style-toolbar__button" aria-pressed={Boolean(style?.[key])} title={label} aria-label={label} onClick={() => set({ [key]: !style?.[key] })}>{glyph}</button>
  );
  const align = paragraphs ? paragraphs.current : (style?.align ?? 'left');
  return (
    <div className="note-style-toolbar" role="toolbar" aria-label={t('noteStyleToolbar')}>
      <select className="note-style-toolbar__size" value={noteSizeOf(style)} title={t('noteStyleSize')} aria-label={t('noteStyleSize')} onChange={(event) => set({ size: event.target.value })}>
        {NOTE_SIZES.map((size) => <option key={size} value={size}>{t(SIZE_KEYS[size])}</option>)}
      </select>
      <span className="note-style-toolbar__group">
        {toggle('bold', t('noteStyleBold'), <b>B</b>)}
        {toggle('italic', t('noteStyleItalic'), <i>I</i>)}
        {toggle('underline', t('noteStyleUnderline'), <u>U</u>)}
        {toggle('strike', t('noteStyleStrike'), <s>S</s>)}
      </span>
      <span className="note-style-toolbar__group">
        {(['left', 'center', 'right', 'justify'] as const).map((entry) => {
          const label = t(entry === 'left' ? 'noteStyleAlignLeft' : entry === 'center' ? 'noteStyleAlignCenter' : entry === 'justify' ? 'noteStyleAlignJustify' : 'noteStyleAlignRight');
          return <button key={entry} type="button" className="note-style-toolbar__button" aria-pressed={align === entry} title={label} aria-label={label} onClick={() => (paragraphs ? paragraphs.onPick(entry) : set({ align: entry }))}><AlignIcon align={entry} /></button>;
        })}
      </span>
      <span className="note-style-toolbar__group" role="group" aria-label={t('noteStyleColor')}>
        <button type="button" className="note-style-toolbar__swatch note-style-toolbar__swatch--theme" aria-pressed={!style?.color} title={t('noteStyleColorTheme')} aria-label={t('noteStyleColorTheme')} onClick={() => set({ color: undefined })} />
        {NOTE_COLORS.map((entry) => (
          <button key={entry.id} type="button" className="note-style-toolbar__swatch" style={{ background: entry.value }} aria-pressed={style?.color === entry.value} title={t(COLOR_KEYS[entry.id])} aria-label={t(COLOR_KEYS[entry.id])} onClick={() => set({ color: entry.value })} />
        ))}
        <input type="color" className="note-style-toolbar__picker" value={style?.color ?? '#000000'} title={t('noteStyleColorCustom')} aria-label={t('noteStyleColorCustom')} onChange={(event) => set({ color: event.target.value })} />
      </span>
      {paragraphs ? <span className="opponent-report__hint note-style-toolbar__selection" role="status">{t('noteStyleAlignParagraph')}</span> : null}
      {onSelectionPatch ? <span className="opponent-report__hint note-style-toolbar__selection" role="status">{t('noteStyleOnSelection')}</span> : null}
      {hasParts && onClearParts ? <button type="button" className="note-style-toolbar__reset btn-secondary btn-small" title={t('noteStyleClearParts')} onClick={onClearParts}>{t('noteStyleClearParts')}</button> : null}
      {style ? <button type="button" className="note-style-toolbar__reset btn-secondary btn-small" title={t('noteStyleReset')} onClick={() => onChange(undefined)}>{t('noteStyleReset')}</button> : null}
    </div>
  );
}
