import { useEffect, useMemo, useState } from 'react';
import { Link } from 'wouter';
import {
  AlertCircle, AlertTriangle, ArrowLeft, CheckCircle2, ChevronDown, ChevronUp, Loader2,
  MessageSquareText, RefreshCw, Settings2, ShieldCheck,
} from 'lucide-react';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel,
  AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { useFinance } from '@/context/FinanceContext';
import { useSmsImport, type SmsSyncResult } from '@/context/SmsImportContext';
import { cn } from '@/lib/utils';
import { formatAmountFull, formatDateLabel } from '@/lib/format';
import { bankNameForSender } from '@/lib/domain/sms/banks';
import { findSmsMatch, smsTitle, smsToTransaction } from '@/lib/domain/sms/reconcile';
import type { Category, ParsedSms, Transaction } from '@/lib/types';

type Notice = { kind: 'success' | 'error'; text: string } | null;

function kindLabel(sms: ParsedSms): string {
  if (sms.paymentMethod === 'credit-card-payment') return 'Card bill payment';
  if (sms.reason === 'refund') return 'Refund';
  if (sms.direction === 'credit') return 'Money in';
  return sms.paymentMethod === 'credit-card' ? 'Card purchase' : 'Bank payment';
}

function sourceLine(sms: ParsedSms): string {
  const tail = sms.accountTail ? ` \u2022\u2022${sms.accountTail}` : '';
  return `${formatDateLabel(sms.dateISO)} \u00b7 ${bankNameForSender(sms.senderId)}${tail}`;
}

function syncSummary(result: Extract<SmsSyncResult, { ok: true }>): string {
  const { added, matched, duplicates } = result.counts;
  if (added + matched + duplicates === 0) return 'Synced. No new bank SMS.';
  const parts = [];
  if (added > 0) parts.push(`${added} to review`);
  if (matched > 0) parts.push(`${matched} matched to entries you added`);
  if (duplicates > 0) parts.push(`${duplicates} duplicate${duplicates === 1 ? '' : 's'} skipped`);
  return `Synced: ${parts.join(', ')}.`;
}

function lastSyncedLabel(ms: number): string {
  if (ms <= 0) return 'Not synced yet';
  return `Last synced ${new Date(ms).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}`;
}

function NoticeBox({ notice, onDismiss }: { notice: NonNullable<Notice>; onDismiss: () => void }) {
  const success = notice.kind === 'success';
  return (
    <div
      className={cn('flex items-start gap-2 rounded-xl p-3 text-xs', success ? 'bg-success-tint text-success' : 'bg-danger-tint text-danger')}
      role={success ? 'status' : 'alert'}
      data-testid="sms-notice"
    >
      {success ? <CheckCircle2 size={14} className="mt-0.5 shrink-0" /> : <AlertCircle size={14} className="mt-0.5 shrink-0" />}
      <p className="flex-1">{notice.text}</p>
      <button type="button" onClick={onDismiss} className="tap-target font-semibold hover:underline">Dismiss</button>
    </div>
  );
}

interface RowProps {
  sms: ParsedSms;
  category: Category | undefined;
  possibleMatch: Transaction | null;
  selected: boolean;
  disabled: boolean;
  onToggle: () => void;
  onReview: () => void;
  onIgnore: () => void;
  onLink: (transactionId: string) => void;
  onAddAnyway: () => void;
}

function PendingRow({ sms, category, possibleMatch, selected, disabled, onToggle, onReview, onIgnore, onLink, onAddAnyway }: RowProps) {
  const title = smsTitle(sms);
  const isCredit = sms.direction === 'credit';
  const amountLabel = `${isCredit ? '+' : '\u2212'}${formatAmountFull(sms.amount)}`;
  return (
    <li className="rounded-2xl border border-border bg-card p-4" data-testid={`sms-row-${sms.fingerprint}`}>
      <div className="flex items-start gap-3">
        <input
          type="checkbox"
          checked={selected}
          disabled={disabled}
          onChange={onToggle}
          aria-label={`Select ${title}, ${amountLabel}`}
          data-testid="sms-select"
          className="mt-1 h-5 w-5 flex-shrink-0 accent-accent"
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <p className="truncate text-sm font-semibold text-foreground">{title}</p>
            <p className={cn('amount flex-shrink-0 text-sm font-bold', isCredit ? 'text-income' : 'text-spending')}>{amountLabel}</p>
          </div>
          <p className="text-xs text-muted-foreground">{sourceLine(sms)}</p>
          <p className="text-xs text-muted-foreground">
            {kindLabel(sms)} &middot; {category?.name ?? 'Other'}
          </p>

          {possibleMatch && (
            <div className="mt-3 rounded-xl bg-warning-tint p-3 text-xs text-foreground" data-testid="sms-possible-match">
              <p className="flex items-start gap-1.5">
                <AlertTriangle size={14} className="mt-0.5 flex-shrink-0 text-warning" aria-hidden="true" />
                <span>
                  Looks like &ldquo;{possibleMatch.note || 'an entry'}&rdquo; ({formatAmountFull(possibleMatch.amount)},{' '}
                  {formatDateLabel(possibleMatch.date)}) that you already added.
                </span>
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onLink(possibleMatch.id)}
                  data-testid="sms-link"
                  className="tap-target min-h-9 rounded-lg bg-card px-3 font-semibold text-foreground border border-border hover:bg-muted disabled:opacity-40"
                >
                  Same entry
                </button>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={onAddAnyway}
                  data-testid="sms-add-anyway"
                  className="tap-target min-h-9 rounded-lg px-3 font-semibold text-foreground hover:bg-card disabled:opacity-40"
                >
                  Add as new
                </button>
              </div>
            </div>
          )}

          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={disabled}
              onClick={onReview}
              data-testid="sms-review"
              className="tap-target min-h-9 rounded-lg bg-muted px-3 text-xs font-semibold text-foreground hover:bg-muted/80 disabled:opacity-40"
            >
              Review &amp; edit
            </button>
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <button
                  type="button"
                  disabled={disabled}
                  data-testid="sms-ignore"
                  className="tap-target min-h-9 rounded-lg px-3 text-xs font-semibold text-muted-foreground hover:bg-muted disabled:opacity-40"
                >
                  Ignore
                </button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Ignore this SMS?</AlertDialogTitle>
                  <AlertDialogDescription>
                    {title}, {formatAmountFull(sms.amount)} on {formatDateLabel(sms.dateISO, { day: 'numeric', month: 'short', year: 'numeric' })} won&rsquo;t be added, and this SMS won&rsquo;t come back in later syncs.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                  <AlertDialogAction onClick={onIgnore} data-testid="sms-ignore-confirm">Ignore</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </div>
        </div>
      </div>
    </li>
  );
}

export default function SmsImport() {
  const {
    pendingSms, linkedSms, transactions, categories, smsLastScan,
    approveSms, ignoreSms, linkSmsToTransaction, unlinkSms, openSmsReviewSheet,
  } = useFinance();
  const { permission, isSyncing, lastError, refreshPermission, allowSmsAccess, openAppSettings, syncNow } = useSmsImport();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [notice, setNotice] = useState<Notice>(null);
  const [showMatched, setShowMatched] = useState(false);

  // The user may change SMS access in Android settings and come back.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refreshPermission();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [refreshPermission]);

  // Drop selections for SMS that are no longer pending.
  useEffect(() => {
    setSelected(prev => {
      const stillPending = new Set(pendingSms.map(sms => sms.fingerprint));
      const next = new Set([...prev].filter(fp => stillPending.has(fp)));
      return next.size === prev.size ? prev : next;
    });
  }, [pendingSms]);

  const categoryById = useMemo(() => new Map(categories.map(c => [c.id, c])), [categories]);
  const transactionById = useMemo(() => new Map(transactions.map(t => [t.id, t])), [transactions]);
  const possibleMatches = useMemo(() => {
    const result = new Map<string, Transaction>();
    for (const sms of pendingSms) {
      const match = findSmsMatch(sms, transactions);
      const id = match.kind === 'strong' ? match.transactionId : match.kind === 'possible' ? match.transactionIds[0] : null;
      const tx = id ? transactionById.get(id) : undefined;
      if (tx) result.set(sms.fingerprint, tx);
    }
    return result;
  }, [pendingSms, transactions, transactionById]);

  const matched = useMemo(
    () => Object.values(linkedSms)
      .filter(sms => sms.linkKind !== 'added')
      .sort((a, b) => b.timestamp - a.timestamp),
    [linkedSms],
  );
  const matchedTx = useMemo(() => {
    const byFingerprint = new Map<string, Transaction>();
    for (const tx of transactions) if (tx.sourceSmsFingerprint) byFingerprint.set(tx.sourceSmsFingerprint, tx);
    return byFingerprint;
  }, [transactions]);

  const selectable = pendingSms.filter(sms => !possibleMatches.has(sms.fingerprint));
  const allSelected = selectable.length > 0 && selectable.every(sms => selected.has(sms.fingerprint));
  const disabled = isSyncing;

  const runSync = async () => {
    setNotice(null);
    const result = await syncNow();
    setNotice(result.ok ? { kind: 'success', text: syncSummary(result) } : result.error === 'busy' ? null : { kind: 'error', text: result.message });
  };

  const handleAllow = async () => {
    setNotice(null);
    const state = await allowSmsAccess();
    if (state === 'granted') await runSync();
  };

  const toggle = (fingerprint: string) => {
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(fingerprint)) next.delete(fingerprint);
      else next.add(fingerprint);
      return next;
    });
  };

  const toggleAll = () => {
    setSelected(allSelected ? new Set() : new Set(selectable.map(sms => sms.fingerprint)));
  };

  const approve = (fingerprints: string[]) => {
    if (fingerprints.length === 0) return;
    const result = approveSms(fingerprints);
    if (!result.ok) {
      setNotice({ kind: 'error', text: result.message });
      return;
    }
    // A repeated tap finds nothing left to add; keep the first message.
    if (result.count === 0) return;
    setNotice({ kind: 'success', text: result.count === 1 ? 'Added 1 entry.' : `Added ${result.count} entries.` });
  };

  const report = (result: { ok: true } | { ok: false; message: string }, success: string) => {
    setNotice(result.ok ? { kind: 'success', text: success } : { kind: 'error', text: result.message });
  };

  const ignoreSelected = () => {
    const count = selected.size;
    if (count === 0) return;
    report(ignoreSms([...selected]), count === 1 ? 'Ignored 1 SMS.' : `Ignored ${count} SMS.`);
  };

  const shownError = notice ? null : lastError;

  return (
    <div className={cn('p-4 md:p-6', selected.size > 0 ? 'pb-80 md:pb-56' : 'pb-40 md:pb-8')}>
      <div className="mb-6 flex items-center gap-2">
        <Link
          href="/settings"
          data-testid="sms-back"
          className="tap-target w-9 h-9 rounded-xl bg-card border border-border flex items-center justify-center text-foreground hover:bg-muted transition-colors"
          aria-label="Back to Settings"
        >
          <ArrowLeft size={16} />
        </Link>
        <div>
          <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Settings</p>
          <h1 className="text-2xl font-bold text-foreground" style={{ fontFamily: 'var(--font-display)' }}>SMS import</h1>
        </div>
      </div>

      <section className="mb-6 space-y-3 rounded-2xl border border-border bg-card p-5" aria-labelledby="sms-access-title" data-testid="sms-access">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-accent/10 text-accent flex items-center justify-center flex-shrink-0">
            <MessageSquareText size={18} />
          </div>
          <div className="min-w-0">
            <h2 id="sms-access-title" className="text-sm font-bold text-foreground">Add transactions from bank SMS</h2>
            <p className="text-xs text-muted-foreground">
              Only bank transaction SMS are read. Nothing is added until you approve it, and duplicates are skipped.
            </p>
          </div>
        </div>

        {permission === 'unknown' && (
          <p className="flex items-center gap-2 text-xs text-muted-foreground" role="status">
            <Loader2 size={14} className="animate-spin" /> Checking SMS access&hellip;
          </p>
        )}

        {permission === 'unsupported' && (
          <p className="rounded-xl bg-info-tint p-3 text-xs text-foreground" data-testid="sms-unsupported">
            SMS import works only in the Fiscal Focus Android app. You can still review SMS already synced on your phone.
          </p>
        )}

        {permission === 'prompt' && (
          <button
            type="button"
            onClick={handleAllow}
            disabled={disabled}
            data-testid="sms-allow"
            className="w-full min-h-12 flex items-center justify-center gap-2 px-4 rounded-xl bg-accent text-accent-foreground text-sm font-semibold hover:bg-accent/90 transition-colors disabled:opacity-40"
          >
            <ShieldCheck size={15} /> Allow SMS access
          </button>
        )}

        {permission === 'denied' && (
          <div className="space-y-2">
            <p className="text-xs text-muted-foreground">
              SMS access is off. To turn it on, open Android settings, tap Permissions, then SMS, and choose Allow.
            </p>
            <button
              type="button"
              onClick={() => void openAppSettings()}
              data-testid="sms-open-settings"
              className="w-full min-h-12 flex items-center justify-center gap-2 px-4 rounded-xl bg-muted text-foreground text-sm font-semibold hover:bg-muted/80 transition-colors"
            >
              <Settings2 size={15} /> Open Android settings
            </button>
          </div>
        )}

        {permission === 'granted' && (
          <div className="space-y-2">
            <button
              type="button"
              onClick={() => void runSync()}
              disabled={disabled}
              data-testid="sms-sync-now"
              className="w-full min-h-12 flex items-center justify-center gap-2 px-4 rounded-xl bg-accent text-accent-foreground text-sm font-semibold hover:bg-accent/90 transition-colors disabled:opacity-40"
            >
              <RefreshCw size={15} className={isSyncing ? 'animate-spin' : undefined} />
              {isSyncing ? 'Syncing\u2026' : 'Sync now'}
            </button>
            <p className="pl-1 text-xs text-muted-foreground" data-testid="sms-last-synced">
              {lastSyncedLabel(smsLastScan)}. Syncs on its own each time you open the app.
            </p>
          </div>
        )}

        {notice && <NoticeBox notice={notice} onDismiss={() => setNotice(null)} />}
        {shownError && (
          <div className="flex items-start gap-2 rounded-xl bg-danger-tint p-3 text-xs text-danger" role="alert">
            <AlertCircle size={14} className="mt-0.5 shrink-0" />
            <p className="flex-1">Last sync didn&rsquo;t finish. {shownError}</p>
          </div>
        )}
      </section>

      <section aria-labelledby="sms-pending-title" data-testid="sms-pending">
        <div className="mb-2 flex items-center justify-between gap-2 px-2">
          <h2 id="sms-pending-title" className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
            To review ({pendingSms.length})
          </h2>
          {selectable.length > 0 && (
            <button
              type="button"
              onClick={toggleAll}
              disabled={disabled}
              data-testid="sms-select-all"
              className="tap-target text-xs font-semibold text-accent hover:underline disabled:opacity-40"
            >
              {allSelected ? 'Clear selection' : 'Select all'}
            </button>
          )}
        </div>

        {pendingSms.length === 0 ? (
          <div className="rounded-2xl border border-border bg-card px-5 py-10 text-center" data-testid="sms-empty">
            <CheckCircle2 size={22} className="mx-auto mb-2 text-success" aria-hidden="true" />
            <p className="text-sm font-semibold text-foreground">Nothing to review</p>
            <p className="text-xs text-muted-foreground">New bank SMS show up here after a sync.</p>
          </div>
        ) : (
          <ul className="space-y-2">
            {pendingSms.map(sms => {
              const entry = smsToTransaction(sms, categories);
              const possibleMatch = possibleMatches.get(sms.fingerprint) ?? null;
              return (
                <PendingRow
                  key={sms.fingerprint}
                  sms={sms}
                  category={categoryById.get(entry.categoryId)}
                  possibleMatch={possibleMatch}
                  selected={selected.has(sms.fingerprint)}
                  disabled={disabled}
                  onToggle={() => toggle(sms.fingerprint)}
                  onReview={() => openSmsReviewSheet(sms.fingerprint)}
                  onIgnore={() => report(ignoreSms([sms.fingerprint]), 'SMS ignored.')}
                  onLink={transactionId => report(linkSmsToTransaction(sms.fingerprint, transactionId), 'Matched to the entry you already added.')}
                  onAddAnyway={() => approve([sms.fingerprint])}
                />
              );
            })}
          </ul>
        )}
      </section>

      {matched.length > 0 && (
        <section className="mt-6" aria-labelledby="sms-matched-title" data-testid="sms-matched">
          <button
            type="button"
            onClick={() => setShowMatched(v => !v)}
            aria-expanded={showMatched}
            className="tap-target mb-2 flex w-full items-center justify-between px-2 text-left"
          >
            <span id="sms-matched-title" className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
              Matched to entries you added ({matched.length})
            </span>
            {showMatched ? <ChevronUp size={16} className="text-muted-foreground" /> : <ChevronDown size={16} className="text-muted-foreground" />}
          </button>
          {showMatched && (
            <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
              {matched.map(sms => {
                const tx = matchedTx.get(sms.fingerprint);
                return (
                  <li key={sms.fingerprint} className="flex items-center gap-3 px-4 py-3">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-foreground">{smsTitle(sms)} &middot; {formatAmountFull(sms.amount)}</p>
                      <p className="truncate text-xs text-muted-foreground">
                        {sourceLine(sms)} &middot; {tx ? `Matched to \u201c${tx.note || 'entry'}\u201d` : 'Entry was deleted'}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() => report(unlinkSms(sms.fingerprint), 'Match undone. The SMS is back in To review.')}
                      data-testid="sms-unlink"
                      className="tap-target min-h-9 flex-shrink-0 rounded-lg px-3 text-xs font-semibold text-accent hover:bg-muted disabled:opacity-40"
                    >
                      Undo
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {selected.size > 0 && (
        <div
          className="fixed inset-x-0 z-40 mx-auto w-full max-w-[560px] px-4"
          style={{ bottom: 'calc(10rem + env(safe-area-inset-bottom))' }}
          data-testid="sms-approve-bar"
        >
          <div className="rounded-2xl border border-border bg-card p-3 shadow-lg">
            <p className="mb-2 text-xs text-muted-foreground">
              {selected.size} selected. Added with the categories shown; use Review &amp; edit to change one first.
            </p>
            <div className="flex gap-2">
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <button
                    type="button"
                    disabled={disabled}
                    data-testid="sms-ignore-selected"
                    className="min-h-11 flex-1 rounded-xl bg-muted px-4 text-sm font-semibold text-foreground hover:bg-muted/80 disabled:opacity-40"
                  >
                    Ignore {selected.size}
                  </button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Ignore {selected.size === 1 ? '1 SMS' : `${selected.size} SMS`}?</AlertDialogTitle>
                    <AlertDialogDescription>
                      {selected.size === 1 ? 'It won\u2019t be added' : 'They won\u2019t be added'}, and {selected.size === 1 ? 'it won\u2019t' : 'they won\u2019t'} come back in later syncs.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Cancel</AlertDialogCancel>
                    <AlertDialogAction onClick={ignoreSelected} data-testid="sms-ignore-selected-confirm">Ignore</AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
              <button
                type="button"
                onClick={() => approve([...selected])}
                disabled={disabled}
                data-testid="sms-approve-selected"
                className="min-h-11 flex-1 rounded-xl bg-accent px-4 text-sm font-semibold text-accent-foreground hover:bg-accent/90 disabled:opacity-40"
              >
                Add {selected.size} selected
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
