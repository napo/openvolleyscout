import { describe, expect, it } from 'vitest';
import { normalizeNoteStyle, paragraphAlignOf, setParagraphsAlign, shiftParagraphAlign } from './note-style';
import { wrapNoteParagraphs } from './report-booklet';

describe('alignment of paragraphs', () => {
  it('uses the own setting of a paragraph, else the one of the whole note', () => {
    const style = normalizeNoteStyle({ align: 'justify', paragraphAlign: [null, 'left', 'center'] });
    expect([0, 1, 2, 3].map((index) => paragraphAlignOf(style, index))).toEqual(['justify', undefined, 'center', 'justify']);
  });
  it('sets some paragraphs and keeps the others', () => {
    const style = setParagraphsAlign(undefined, 1, 2, 'justify', 4);
    expect(style?.paragraphAlign).toEqual([null, 'justify', 'justify']);
    expect(setParagraphsAlign(style, 1, 1, 'left', 4)?.paragraphAlign).toEqual([null, 'left', 'justify']);
  });
  it('drops what is not an alignment', () => {
    expect(normalizeNoteStyle({ paragraphAlign: ['x', null] })).toBeUndefined();
  });
  it('moves the settings with the paragraphs when lines are added or removed', () => {
    const aligns = [null, 'justify', null] as const;
    expect(shiftParagraphAlign([...aligns], 'a\nb\nc', 'new\na\nb\nc')).toEqual([null, null, 'justify']);
    expect(shiftParagraphAlign([...aligns], 'a\nb\nc', 'a\nb changed\nc')).toEqual([null, 'justify']);
    expect(shiftParagraphAlign([...aligns], 'a\nb\nc', 'b\nc')).toEqual(['justify']);
  });
  it('breaks a note into lines that know their paragraph and which one ends it', () => {
    const lines = wrapNoteParagraphs('one\n\nthree', 200, 6);
    expect(lines.map((line) => [line.text, line.paragraph, line.ends])).toEqual([['one', 0, true], ['', 1, true], ['three', 2, true]]);
  });
});
