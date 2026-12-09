// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Date and time typed as text in the format of the app language (Italian: DD/MM/YYYY and 24-hour HH:MM),
 * not in the format of the browser. Stored values stay ISO (YYYY-MM-DD and HH:MM).
 */

type Part = 'day' | 'month' | 'year';

function datePattern(locale: string): { order: Part[]; separator: string } {
  const parts = new Intl.DateTimeFormat(locale, { day: '2-digit', month: '2-digit', year: 'numeric' }).formatToParts(new Date(2026, 10, 25));
  const order = parts.filter((part) => part.type === 'day' || part.type === 'month' || part.type === 'year').map((part) => part.type as Part);
  const separator = parts.find((part) => part.type === 'literal')?.value.trim() || '/';
  return { order, separator };
}

/** "2026-12-09" -> "09/12/2026" (Italian); empty when the value is not a date. */
export function formatDateInput(iso: string, locale: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return '';
  const values: Record<Part, string> = { year: match[1], month: match[2], day: match[3] };
  const { order, separator } = datePattern(locale);
  return order.map((part) => values[part]).join(separator);
}

/** The typed date back to ISO; null when it is not a real date. */
export function parseDateInput(text: string, locale: string): string | null {
  const numbers = text.trim().split(/\D+/).filter(Boolean);
  const { order } = datePattern(locale);
  if (numbers.length !== 3) return null;
  const values = {} as Record<Part, number>;
  order.forEach((part, index) => { values[part] = Number(numbers[index]); });
  if (values.year < 100) values.year += 2000;
  const date = new Date(values.year, values.month - 1, values.day);
  if (date.getFullYear() !== values.year || date.getMonth() !== values.month - 1 || date.getDate() !== values.day) return null;
  return `${String(values.year).padStart(4, '0')}-${String(values.month).padStart(2, '0')}-${String(values.day).padStart(2, '0')}`;
}

/** "18:05" for every language that writes the time on 24 hours (Italian included). */
export function formatTimeInput(value: string): string {
  return /^\d{2}:\d{2}$/.test(value) ? value : '';
}

/** "18:05", "18.05" or "1805" -> "18:05"; null when it is not a time. */
export function parseTimeInput(text: string): string | null {
  const match = /^\s*(\d{1,2})\s*[:.]?\s*(\d{2})\s*$/.exec(text);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}
