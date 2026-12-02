import { describe, expect, it } from 'vitest';
import { createOpponentReport } from '@src/domain/opponent-report/types';
import { noteLookOf } from './note-look';

describe('the look of a printed note', () => {
  const report = () => createOpponentReport({ id: 'r', title: 'Prep', opponent: { name: 'Rivals' } });
  it('is none for a note that has no look', () => {
    expect(noteLookOf(report(), 'manual', 'text')).toBeUndefined();
    expect(noteLookOf(report(), 'some-staff-note', 'text')).toBeUndefined();
  });
  it('reads the look of the general notes and of a staff note', () => {
    const base = { ...report(), notes: 'abc', notesStyle: { align: 'justify' as const }, staffNoteLooks: { n1: { style: { bold: true } } } };
    expect(noteLookOf(base, 'manual', 'abc')?.style?.align).toBe('justify');
    expect(noteLookOf(base, 'n1', 'x')?.style?.bold).toBe(true);
  });
  it('lets a note of a chart without a look of its own keep the one it has beside its chart', () => {
    const base = { ...report(), pieceEdits: { 'attacker:1': { noteStyle: { color: '#dc2626' } } } };
    expect(noteLookOf(base as never, 'attacker:1:note', 'x')?.style?.color).toBe('#dc2626');
    const own = { ...base, staffNoteLooks: { 'attacker:1:note': { style: { bold: true } } } };
    expect(noteLookOf(own as never, 'attacker:1:note', 'x')?.style?.bold).toBe(true);
  });
  it('drops parts that were made on another text', () => {
    const base = { ...report(), notesRuns: { text: 'old text', runs: [{ start: 0, end: 3, bold: true }] } };
    expect(noteLookOf(base, 'manual', 'new text')).toBeUndefined();
    expect(noteLookOf(base, 'manual', 'old text')?.runs).toBeDefined();
  });
});
