/**
 * SMS inbox access (platform layer, API §6.9). The only module that talks to
 * the native `SmsInbox` plugin. Every call returns a typed result and never
 * throws; in a browser every call is `unsupported`.
 */
import { Capacitor, registerPlugin, type PermissionState } from '@capacitor/core';
import type { SmsMessage } from '@/lib/types';
import { isValidSmsMessage } from '@/lib/storage/schemas';

interface SmsInboxPlugin {
  checkPermissions(): Promise<{ sms: PermissionState }>;
  requestPermissions(): Promise<{ sms: PermissionState }>;
  readInbox(options: { sinceMs: number; limit: number }): Promise<{ messages: unknown[] }>;
  openAppSettings(): Promise<void>;
}

const SmsInbox = registerPlugin<SmsInboxPlugin>('SmsInbox');

/** Most messages read in one sync, newest first, so a sync stays quick. */
export const SMS_READ_LIMIT = 5000;
const READ_TIMEOUT_MS = 30_000;

export type SmsPermission = 'granted' | 'prompt' | 'denied' | 'unsupported';

export type SmsReadResult =
  | { ok: true; messages: SmsMessage[] }
  | { ok: false; error: 'unsupported' | 'permission' | 'failed' };

function isAvailable(): boolean {
  return Capacitor.getPlatform() === 'android' && Capacitor.isPluginAvailable('SmsInbox');
}

function toPermission(state: PermissionState): SmsPermission {
  if (state === 'granted') return 'granted';
  return state === 'denied' ? 'denied' : 'prompt';
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms);
    promise.then(
      value => { clearTimeout(timer); resolve(value); },
      error => { clearTimeout(timer); reject(error); },
    );
  });
}

export async function checkSmsPermission(): Promise<SmsPermission> {
  if (!isAvailable()) return 'unsupported';
  try {
    return toPermission((await SmsInbox.checkPermissions()).sms);
  } catch {
    return 'prompt';
  }
}

/** Shows the Android permission dialog. Closing it is not an error; the state is returned as is. */
export async function requestSmsPermission(): Promise<SmsPermission> {
  if (!isAvailable()) return 'unsupported';
  try {
    return toPermission((await SmsInbox.requestPermissions()).sms);
  } catch {
    return 'denied';
  }
}

/** Reads inbox SMS received at or after `sinceMs`. Invalid items from the plugin are dropped. */
export async function readSmsInbox(sinceMs: number): Promise<SmsReadResult> {
  if (!isAvailable()) return { ok: false, error: 'unsupported' };
  try {
    const result = await withTimeout(SmsInbox.readInbox({ sinceMs: Math.max(0, Math.floor(sinceMs)), limit: SMS_READ_LIMIT }), READ_TIMEOUT_MS);
    const messages = Array.isArray(result?.messages) ? result.messages.filter(isValidSmsMessage) : [];
    return { ok: true, messages };
  } catch (error) {
    const code = typeof error === 'object' && error !== null && 'code' in error ? String((error as { code: unknown }).code) : '';
    return { ok: false, error: code === 'PERMISSION_DENIED' ? 'permission' : 'failed' };
  }
}

/** Opens this app's page in Android settings so the user can allow SMS access after "Don't allow". */
export async function openSmsAppSettings(): Promise<{ ok: boolean }> {
  if (!isAvailable()) return { ok: false };
  try {
    await SmsInbox.openAppSettings();
    return { ok: true };
  } catch {
    return { ok: false };
  }
}
