import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

// SQLite datetime('now') is UTC without a zone marker; ISO strings are passed through.
export function parseServerDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const v = String(value);
  const d = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(v) || v.includes('T') ? v : v.replace(' ', 'T') + 'Z');
  return isNaN(d.getTime()) ? null : d;
}

export function formatDate(value: string | null | undefined): string {
  const d = parseServerDate(value);
  return d ? d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '';
}

export function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}
