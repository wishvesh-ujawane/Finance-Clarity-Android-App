/**
 * SMS import orchestration (PRD FR-10, API §5.6): SMS permission state, the
 * "Sync now" action, and the automatic sync when the app opens. Reads the
 * inbox through the platform adapter, parses bank SMS in the domain layer,
 * and saves through FinanceContext, the only writer of finance data.
 */
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useFinance, type SmsSyncCounts } from './FinanceContext';
import { parseBankSms, smsFingerprintSource } from '@/lib/domain/sms/parse';
import { sha256Hex } from '@/lib/backupHash';
import {
  checkSmsPermission,
  openSmsAppSettings,
  readSmsInbox,
  requestSmsPermission,
  type SmsPermission,
} from '@/lib/platform/sms-inbox';
import type { ParsedSms } from '@/lib/types';

const DAY_MS = 86_400_000;
/** The first sync looks back this many days. */
export const FIRST_SYNC_DAYS = 30;
// Later syncs re-read a little before the last one; fingerprints stop repeats.
const SYNC_OVERLAP_MS = 2 * DAY_MS;
const AUTO_SYNC_MIN_GAP_MS = 5 * 60_000;

export type SmsSyncError = 'busy' | 'unsupported' | 'permission' | 'read-failed' | 'storage';
export type SmsSyncResult =
  | { ok: true; counts: SmsSyncCounts }
  | { ok: false; error: SmsSyncError; message: string };

export const SMS_SYNC_MESSAGES: Record<Exclude<SmsSyncError, 'storage'>, string> = {
  busy: 'A sync is already running.',
  unsupported: 'SMS import works only in the Fiscal Focus Android app.',
  permission: 'SMS access is off. Allow SMS access, then sync again.',
  'read-failed': 'Couldn\u2019t read SMS. Your data is unchanged. Try again.',
};

interface SmsImportContextType {
  permission: SmsPermission | 'unknown';
  isSyncing: boolean;
  /** Last failed sync (manual or automatic), cleared by the next success. */
  lastError: string | null;
  refreshPermission: () => Promise<SmsPermission>;
  /** Shows the Android permission dialog. */
  allowSmsAccess: () => Promise<SmsPermission>;
  openAppSettings: () => Promise<void>;
  syncNow: () => Promise<SmsSyncResult>;
  /** Silent sync for app open and resume. `null` when skipped (no access, or synced moments ago). */
  autoSync: () => Promise<SmsSyncResult | null>;
}

const SmsImportContext = createContext<SmsImportContextType | null>(null);

export function SmsImportProvider({ children }: { children: ReactNode }) {
  const { applySmsSync, smsLastScan } = useFinance();
  const [permission, setPermission] = useState<SmsPermission | 'unknown'>('unknown');
  const [isSyncing, setIsSyncing] = useState(false);
  const [lastError, setLastError] = useState<string | null>(null);
  const syncing = useRef(false);
  const lastAutoAttempt = useRef(0);
  const lastScan = useRef(smsLastScan);
  lastScan.current = smsLastScan;

  const refreshPermission = useCallback(async () => {
    const state = await checkSmsPermission();
    setPermission(state);
    return state;
  }, []);

  useEffect(() => {
    void refreshPermission();
  }, [refreshPermission]);

  const allowSmsAccess = useCallback(async () => {
    const state = await requestSmsPermission();
    setPermission(state);
    return state;
  }, []);

  const openAppSettings = useCallback(async () => {
    await openSmsAppSettings();
  }, []);

  const runSync = useCallback(async (): Promise<SmsSyncResult> => {
    if (syncing.current) return { ok: false, error: 'busy', message: SMS_SYNC_MESSAGES.busy };
    syncing.current = true;
    setIsSyncing(true);
    const fail = (error: Exclude<SmsSyncError, 'busy'>, message: string): SmsSyncResult => {
      setLastError(message);
      return { ok: false, error, message };
    };
    try {
      const state = await checkSmsPermission();
      setPermission(state);
      if (state === 'unsupported') return fail('unsupported', SMS_SYNC_MESSAGES.unsupported);
      if (state !== 'granted') return fail('permission', SMS_SYNC_MESSAGES.permission);

      const startedAt = Date.now();
      const since = lastScan.current > 0
        ? Math.min(lastScan.current, startedAt) - SYNC_OVERLAP_MS
        : startedAt - FIRST_SYNC_DAYS * DAY_MS;
      const read = await readSmsInbox(since);
      if (!read.ok) {
        if (read.error === 'permission') {
          setPermission(await checkSmsPermission());
          return fail('permission', SMS_SYNC_MESSAGES.permission);
        }
        const error = read.error === 'unsupported' ? 'unsupported' : 'read-failed';
        return fail(error, SMS_SYNC_MESSAGES[error]);
      }

      const parsed: ParsedSms[] = [];
      for (const message of read.messages) {
        const fields = parseBankSms(message);
        if (fields) parsed.push({ ...fields, fingerprint: await sha256Hex(smsFingerprintSource(message)) });
      }
      const saved = applySmsSync(parsed, startedAt);
      if (!saved.ok) return fail('storage', saved.message);
      setLastError(null);
      return { ok: true, counts: saved.counts };
    } catch {
      return fail('read-failed', SMS_SYNC_MESSAGES['read-failed']);
    } finally {
      syncing.current = false;
      setIsSyncing(false);
    }
  }, [applySmsSync]);

  const autoSync = useCallback(async (): Promise<SmsSyncResult | null> => {
    const now = Date.now();
    if (syncing.current || now - lastAutoAttempt.current < AUTO_SYNC_MIN_GAP_MS) return null;
    lastAutoAttempt.current = now;
    const state = await refreshPermission();
    if (state !== 'granted') return null;
    return runSync();
  }, [refreshPermission, runSync]);

  return (
    <SmsImportContext.Provider value={{
      permission, isSyncing, lastError,
      refreshPermission, allowSmsAccess, openAppSettings,
      syncNow: runSync, autoSync,
    }}>
      {children}
    </SmsImportContext.Provider>
  );
}

export function useSmsImport() {
  const ctx = useContext(SmsImportContext);
  if (!ctx) throw new Error('useSmsImport must be used within SmsImportProvider');
  return ctx;
}
