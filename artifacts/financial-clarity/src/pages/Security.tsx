import { useState } from 'react';
import { Link } from 'wouter';
import { ArrowLeft, ExternalLink, EyeOff, Fingerprint, KeyRound, ShieldCheck, ShieldOff } from 'lucide-react';
import { useSecurity } from '@/context/SecurityContext';
import { PinSetupDialog, type PinDialogMode } from '@/components/PinSetupDialog';
import { Switch } from '@/components/ui/switch';
import { verifyPin } from '@/lib/security';

export default function Security() {
  const {
    settings,
    isAppLockEnabled,
    biometricAvailable,
    biometricReason,
    setupPin,
    changePin,
    enableBiometric,
    disableBiometric,
    setBlockScreenshots,
    openBiometricEnrollment,
    disableAppLock,
  } = useSecurity();

  const [dialogMode, setDialogMode] = useState<PinDialogMode | null>(null);
  const [pendingCurrentPin, setPendingCurrentPin] = useState<string | null>(null);
  const [isBiometricBusy, setIsBiometricBusy] = useState(false);
  const [isEnrollmentOpening, setIsEnrollmentOpening] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const showMessage = (msg: string) => { setMessage(msg); setError(''); };
  const showError = (msg: string) => { setError(msg); setMessage(''); };

  const verifyCurrent = async (pin: string) => {
    if (!settings) return false;
    return verifyPin(pin, settings);
  };

  const handleEnable = () => {
    setMessage('');
    setError('');
    setPendingCurrentPin(null);
    setDialogMode('setup');
  };

  const handleChange = () => {
    setMessage('');
    setError('');
    setPendingCurrentPin(null);
    setDialogMode('change');
  };

  const handleDisable = () => {
    setMessage('');
    setError('');
    setPendingCurrentPin(null);
    setDialogMode('confirm-disable');
  };

  const handleDialogComplete = async (pin: string) => {
    if (dialogMode === 'setup') {
      const biometricEnabled = await setupPin(pin);
      showMessage(
        biometricEnabled
          ? 'App lock enabled with biometrics.'
          : 'App lock enabled with PIN only.'
      );
      return;
    }
    if (dialogMode === 'change') {
      // PinSetupDialog flow: verify-current -> enter-new -> confirm-new.
      // verifyCurrent was already called during the verify step; we only get
      // the new PIN here. Use changePin with stored current PIN snapshot.
      const current = pendingCurrentPin;
      if (!current) {
        throw new Error('Please re-enter your current PIN.');
      }
      const ok = await changePin(current, pin);
      setPendingCurrentPin(null);
      if (ok) showMessage('PIN updated.');
      else showError('Could not change PIN.');
      return;
    }
    if (dialogMode === 'confirm-disable') {
      const ok = await disableAppLock(pin);
      if (ok) showMessage('App lock disabled.');
      else showError('Incorrect PIN.');
    }
  };

  const verifyAndRemember = async (pin: string) => {
    const ok = await verifyCurrent(pin);
    if (ok) setPendingCurrentPin(pin);
    return ok;
  };

  const handleBiometricToggle = async (checked: boolean) => {
    if (!settings || isBiometricBusy) return;

    setIsBiometricBusy(true);
    try {
      if (!checked) {
        disableBiometric();
        showMessage('Biometric unlock disabled.');
        return;
      }
      const ok = await enableBiometric();
      if (ok) {
        showMessage('Biometric unlock enabled.');
        return;
      }
      showError(biometricAvailable ? 'Biometric confirmation was cancelled.' : biometricReason);
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Could not update biometric settings. Please try again.');
    } finally {
      setIsBiometricBusy(false);
    }
  };

  const handleBlockScreenshotsToggle = (checked: boolean) => {
    if (!settings) return;
    try {
      setBlockScreenshots(checked);
      showMessage(checked ? 'Screenshots are blocked.' : 'Screenshots are allowed.');
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Could not update screenshot settings. Please try again.');
    }
  };

  const handleOpenEnrollment = async () => {
    setIsEnrollmentOpening(true);
    try {
      const opened = await openBiometricEnrollment();
      if (opened) {
        showMessage('Android settings opened. Enroll your fingerprint or face, then return here to enable biometric unlock.');
        return;
      }
      showError('Biometric enrollment must be set up in the Android app on a supported device.');
    } finally {
      setIsEnrollmentOpening(false);
    }
  };

  return (
    <div className="p-4 md:p-6 pb-24 md:pb-8">
      <div className="mb-6 flex items-center gap-3">
        <Link
          href="/settings/profile"
          data-testid="security-back"
          className="tap-target w-9 h-9 rounded-xl border border-border bg-card flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
          aria-label="Back to profile"
        >
          <ArrowLeft size={16} />
        </Link>
        <div>
          <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Profile</p>
          <h1 className="text-2xl font-bold text-foreground" style={{ fontFamily: 'var(--font-display)' }}>Security</h1>
        </div>
      </div>

      <div className="bg-card border border-border rounded-2xl overflow-hidden">
        <div className="flex items-center gap-3 px-5 py-4 border-b border-border">
          <div className="w-10 h-10 rounded-xl bg-accent/10 text-accent flex items-center justify-center flex-shrink-0">
            <ShieldCheck size={18} />
          </div>
          <div>
            <p className="text-sm font-bold text-foreground" style={{ fontFamily: 'var(--font-display)' }}>App Lock</p>
            <p className="text-xs text-muted-foreground">
              {isAppLockEnabled
                ? settings?.biometricEnabled
                  ? 'A 4-digit PIN unlocks the app. Biometrics are enabled for secure unlock.'
                  : 'A 4-digit PIN unlocks the app. Biometrics can be enabled on supported devices.'
                : 'Require a 4-digit PIN to open the app. Biometrics will be offered on supported devices.'}
            </p>
          </div>
        </div>

        <div className="p-5 space-y-3">
          {!isAppLockEnabled ? (
            <button
              type="button"
              data-testid="security-enable"
              onClick={handleEnable}
              className="w-full min-h-12 flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-accent text-accent-foreground text-sm font-semibold hover:bg-accent/90 transition-colors"
            >
              <ShieldCheck size={15} />
              Enable App Lock
            </button>
          ) : (
            <>
              <button
                type="button"
                data-testid="security-change-pin"
                onClick={handleChange}
                className="w-full min-h-12 flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-card border border-border text-foreground hover:bg-muted/60 text-sm font-semibold"
              >
                <span className="flex items-center gap-2">
                  <KeyRound size={15} />
                  Change PIN
                </span>
                <span className="text-xs font-medium text-muted-foreground">4 digits</span>
              </button>

              <div className="rounded-xl border border-border bg-accent/5 px-4 py-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <div className="mt-0.5 text-accent">
                      <Fingerprint size={17} />
                    </div>
                    <div>
                      <p className="text-sm font-semibold text-foreground">Biometric unlock</p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {settings?.biometricEnabled
                          ? biometricAvailable
                            ? 'Enabled. You can unlock Fiscal Focus with enrolled device biometrics.'
                            : `Enabled, but unavailable right now. ${biometricReason}`
                          : biometricReason}
                      </p>
                    </div>
                  </div>
                  <Switch
                    checked={Boolean(settings?.biometricEnabled)}
                    onCheckedChange={handleBiometricToggle}
                    disabled={isBiometricBusy || (!biometricAvailable && !settings?.biometricEnabled)}
                    data-testid="security-biometric-toggle"
                    aria-label="Toggle biometric unlock"
                    className="mt-0.5"
                  />
                </div>

                {!biometricAvailable && !settings?.biometricEnabled && (
                  <button
                    type="button"
                    data-testid="security-open-biometric-enrollment"
                    onClick={handleOpenEnrollment}
                    disabled={isEnrollmentOpening}
                    className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-xs font-semibold text-foreground transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <ExternalLink size={14} />
                    {isEnrollmentOpening ? 'Opening settings' : 'Set up biometrics'}
                  </button>
                )}
              </div>

              <div className="rounded-xl border border-border bg-accent/5 px-4 py-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <div className="mt-0.5 text-accent">
                      <EyeOff size={17} />
                    </div>
                    <div>
                      <p className="text-sm font-semibold text-foreground">Block screenshots</p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {settings?.blockScreenshots
                          ? 'On. Screenshots and screen recording are blocked, and the app is hidden in recent apps.'
                          : 'Off. Turn on to block screenshots and hide the app in recent apps.'}
                      </p>
                    </div>
                  </div>
                  <Switch
                    checked={Boolean(settings?.blockScreenshots)}
                    onCheckedChange={handleBlockScreenshotsToggle}
                    data-testid="security-block-screenshots-toggle"
                    aria-label="Toggle block screenshots"
                    className="mt-0.5"
                  />
                </div>
              </div>

              <button
                type="button"
                data-testid="security-disable"
                onClick={handleDisable}
                className="w-full min-h-12 flex items-center justify-center gap-2 px-4 py-3 rounded-xl border border-danger/30 text-danger text-sm font-semibold hover:bg-danger-tint transition-colors"
              >
                <ShieldOff size={15} />
                Disable App Lock
              </button>
            </>
          )}

          {(message || error) && (
            <p className={error ? 'text-xs font-medium text-destructive' : 'text-xs font-medium text-success'}>
              {error || message}
            </p>
          )}
        </div>
      </div>

      <PinSetupDialog
        open={dialogMode !== null}
        mode={dialogMode ?? 'setup'}
        onOpenChange={(open) => { if (!open) { setDialogMode(null); setPendingCurrentPin(null); } }}
        verifyCurrent={dialogMode === 'change' ? verifyAndRemember : verifyCurrent}
        onComplete={handleDialogComplete}
      />
    </div>
  );
}
