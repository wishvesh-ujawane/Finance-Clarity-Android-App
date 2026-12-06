// Start-of-day check-in state (DESIGN §5.23). Stores only the local date
// (`YYYY-MM-DD`) of the last "Done for today", never any financial data.
// Losing it only shows the Today card expanded again.

import { STORAGE_KEYS } from '@/lib/storage/keys';

const CHECK_IN_KEY = STORAGE_KEYS.dailyCheckIn;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function getLastCheckIn(): string | null {
  try {
    const raw = localStorage.getItem(CHECK_IN_KEY);
    return raw && DATE_PATTERN.test(raw) ? raw : null;
  } catch {
    return null;
  }
}

/** Saves `date` as checked in. Returns false when it couldn't be saved. */
export function markCheckedIn(date: string): boolean {
  if (!DATE_PATTERN.test(date)) return false;
  try {
    localStorage.setItem(CHECK_IN_KEY, date);
    return true;
  } catch {
    return false;
  }
}
