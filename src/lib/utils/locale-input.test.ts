import { describe, expect, it } from 'vitest';
import { formatDateInput, formatTimeInput, parseDateInput, parseTimeInput } from './locale-input';

describe('date and time typed in the app language', () => {
  it('writes Italian dates as DD/MM/YYYY and reads them back', () => {
    expect(formatDateInput('2026-12-09', 'it')).toBe('09/12/2026');
    expect(parseDateInput('09/12/2026', 'it')).toBe('2026-12-09');
    expect(parseDateInput('9/12/26', 'it')).toBe('2026-12-09');
    expect(parseDateInput('31/02/2026', 'it')).toBeNull();
  });
  it('reads times on 24 hours', () => {
    expect(formatTimeInput('18:05')).toBe('18:05');
    expect(parseTimeInput('18.05')).toBe('18:05');
    expect(parseTimeInput('1805')).toBe('18:05');
    expect(parseTimeInput('25:00')).toBeNull();
  });
});
