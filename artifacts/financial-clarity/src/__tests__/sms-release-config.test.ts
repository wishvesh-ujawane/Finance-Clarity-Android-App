import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// Static guard for PRD FR-10 and ADR 0013: SMS access is read-only and limited
// to READ_SMS. The merged release manifest still needs a manual check
// (ARCHITECTURE §16.1).
const appRoot = path.resolve(import.meta.dirname, '..', '..');
const androidMain = path.join(appRoot, 'android', 'app', 'src', 'main');
const javaDir = path.join(androidMain, 'java', 'com', 'bytetobrain', 'fiscalfocus');

function readAppFile(...segments: string[]): string {
  return readFileSync(path.join(...segments), 'utf-8');
}

describe('SMS import release configuration', () => {
  it('declares only the approved Android permissions', () => {
    const manifest = readAppFile(androidMain, 'AndroidManifest.xml');
    const permissions = [...manifest.matchAll(/<uses-permission[^>]*android:name="([^"]+)"/g)].map(
      match => match[1],
    );

    expect(permissions.sort()).toEqual([
      'android.permission.INTERNET',
      'android.permission.READ_SMS',
      'android.permission.USE_BIOMETRIC',
      'android.permission.USE_FINGERPRINT',
    ]);
    expect(manifest).toContain('android:allowBackup="false"');
  });

  it('registers the read-only SMS inbox plugin', () => {
    const mainActivity = readAppFile(javaDir, 'MainActivity.java');
    const plugin = readAppFile(javaDir, 'SmsInboxPlugin.java');

    expect(mainActivity).toContain('registerPlugin(SmsInboxPlugin.class)');
    expect(plugin).toContain('Telephony.Sms.Inbox.CONTENT_URI');
    expect(plugin).not.toMatch(/SmsManager|sendTextMessage|\.delete\(|\.update\(|\.insert\(|Log\./);
  });

  // capacitor.plugins.json is generated from these packages by `cap sync`.
  it('depends on no third-party SMS package', () => {
    const pkg = JSON.parse(readAppFile(appRoot, 'package.json')) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const names = [...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.devDependencies ?? {})];

    expect(names.filter(name => /sms/i.test(name))).toEqual([]);
  });
});
