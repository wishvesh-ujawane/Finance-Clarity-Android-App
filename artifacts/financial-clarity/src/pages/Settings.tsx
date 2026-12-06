import { useState } from 'react';
import { Link } from 'wouter';
import { CalendarCheck, ChevronRight, Cloud, Heart, MessageCircle, MessageSquareText, PiggyBank, Repeat, Shapes, Sparkles } from 'lucide-react';
import { useFinance } from '@/context/FinanceContext';
import { useBackup } from '@/context/BackupContext';
import { formatAmount } from '@/lib/finance-utils';
import { FeedbackSheet } from '@/components/FeedbackSheet';
import { ProfileAvatar } from '@/components/ProfileAvatar';
import { MonthlyReviewPicker } from '@/components/month-end/MonthlyReviewPicker';

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider px-2 mb-2">
      {children}
    </p>
  );
}

export default function Settings() {
  const { recurringExpenses, savingsGoal, pendingSms } = useFinance();
  const { user } = useBackup();
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [reviewPickerOpen, setReviewPickerOpen] = useState(false);

  const activeRecurringCount = recurringExpenses.filter(r => r.active).length;
  const hasSavingsTarget = savingsGoal.goal.monthly > 0 || savingsGoal.goal.annual > 0
    || savingsGoal.emergency.monthly > 0 || savingsGoal.emergency.annual > 0;

  return (
    <div className="p-4 md:p-6 pb-24 md:pb-8 flex flex-col min-h-screen">
      <div className="mb-6 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Preferences</p>
          <h1 className="text-2xl font-bold text-foreground" style={{ fontFamily: 'var(--font-display)' }}>Settings</h1>
        </div>
        <Link
          href="/settings/profile"
          data-testid="settings-profile-link"
          aria-label={user ? `Profile and security, signed in as ${user.name || user.email}` : 'Profile and security, not signed in'}
          className="tap-target w-11 h-11 rounded-full flex items-center justify-center flex-shrink-0 border border-border bg-card hover:bg-muted transition-colors"
        >
          <ProfileAvatar user={user} />
        </Link>
      </div>

      {/* Finances */}
      <SectionLabel>Finances</SectionLabel>
      <div className="bg-card border border-border rounded-2xl overflow-hidden mb-6">
        <Link
          href="/settings/categories"
          data-testid="settings-categories-link"
          className="w-full min-h-14 flex items-center gap-3 px-5 py-3 text-left hover:bg-muted/40 transition-colors"
        >
          <div className="w-10 h-10 rounded-xl bg-accent/10 text-accent flex items-center justify-center flex-shrink-0">
            <Shapes size={18} />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium text-foreground">Manage Categories</p>
            <p className="text-xs text-muted-foreground">Mark each category as needs, wants, commitment, or savings.</p>
          </div>
          <ChevronRight size={16} className="text-muted-foreground flex-shrink-0" />
        </Link>

        <div className="border-t border-border" />

        <Link
          href="/settings/recurring"
          data-testid="settings-recurring-link"
          className="w-full min-h-14 flex items-center gap-3 px-5 py-3 text-left hover:bg-muted/40 transition-colors"
        >
          <div className="w-10 h-10 rounded-xl bg-accent/10 text-accent flex items-center justify-center flex-shrink-0">
            <Repeat size={18} />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium text-foreground">Recurring Expenses</p>
            <p className="text-xs text-muted-foreground">
              {recurringExpenses.length === 0
                ? 'Auto-add rent, EMIs, SIPs, and subscriptions every month.'
                : `${recurringExpenses.length} configured \u2022 ${activeRecurringCount} active`}
            </p>
          </div>
          <ChevronRight size={16} className="text-muted-foreground flex-shrink-0" />
        </Link>

        <div className="border-t border-border" />

        <Link
          href="/settings/sms-import"
          data-testid="settings-sms-import-link"
          className="w-full min-h-14 flex items-center gap-3 px-5 py-3 text-left hover:bg-muted/40 transition-colors"
        >
          <div className="w-10 h-10 rounded-xl bg-accent/10 text-accent flex items-center justify-center flex-shrink-0">
            <MessageSquareText size={18} />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium text-foreground">SMS import</p>
            <p className="text-xs text-muted-foreground">
              {pendingSms.length > 0
                ? `${pendingSms.length} bank SMS to review`
                : 'Add transactions from bank SMS after you approve them.'}
            </p>
          </div>
          <ChevronRight size={16} className="text-muted-foreground flex-shrink-0" />
        </Link>

        <div className="border-t border-border" />

        <Link
          href="/settings/savings"
          data-testid="settings-savings-link"
          className="w-full min-h-14 flex items-center gap-3 px-5 py-3 text-left hover:bg-muted/40 transition-colors"
        >
          <div className="w-10 h-10 rounded-xl bg-accent/10 text-accent flex items-center justify-center flex-shrink-0">
            <PiggyBank size={18} />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium text-foreground">Savings</p>
            <p className="text-xs text-muted-foreground">
              {hasSavingsTarget
                ? `Goal ${formatAmount(savingsGoal.goal.monthly)}/mo \u2022 Emergency ${formatAmount(savingsGoal.emergency.monthly)}/mo`
                : 'Set goal savings and emergency fund targets.'}
            </p>
          </div>
          <ChevronRight size={16} className="text-muted-foreground flex-shrink-0" />
        </Link>

        <div className="border-t border-border" />

        <button
          type="button"
          onClick={() => setReviewPickerOpen(true)}
          data-testid="settings-monthly-review"
          className="w-full min-h-14 flex items-center gap-3 px-5 py-3 text-left hover:bg-muted/40 transition-colors"
        >
          <div className="w-10 h-10 rounded-xl bg-accent/10 text-accent flex items-center justify-center flex-shrink-0">
            <CalendarCheck size={18} />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium text-foreground">Monthly review</p>
            <p className="text-xs text-muted-foreground">Redo a month&rsquo;s review, take-home, and budgets.</p>
          </div>
          <ChevronRight size={16} className="text-muted-foreground flex-shrink-0" />
        </button>
      </div>

      {/* Privacy & Data */}
      <SectionLabel>Privacy & Data</SectionLabel>
      <div className="bg-card border border-border rounded-2xl overflow-hidden mb-6">
        <Link
          href="/settings/backup"
          data-testid="settings-backup-link"
          className="w-full min-h-14 flex items-center gap-3 px-5 py-3 text-left hover:bg-muted/40 transition-colors"
        >
          <div className="w-10 h-10 rounded-xl bg-accent/10 text-accent flex items-center justify-center flex-shrink-0">
            <Cloud size={18} />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium text-foreground">Backup & Restore</p>
            <p className="text-xs text-muted-foreground">Google Drive backup and CSV import/export.</p>
          </div>
          <ChevronRight size={16} className="text-muted-foreground flex-shrink-0" />
        </Link>
      </div>

      {/* Support */}
      <SectionLabel>Support</SectionLabel>
      <div className="bg-card border border-border rounded-2xl overflow-hidden mb-6">
        <button
          type="button"
          data-testid="settings-feedback-link"
          onClick={() => setFeedbackOpen(true)}
          className="w-full min-h-14 flex items-center gap-3 px-5 py-3 text-left hover:bg-muted/40 transition-colors"
        >
          <div className="w-10 h-10 rounded-xl bg-accent/10 text-accent flex items-center justify-center flex-shrink-0">
            <MessageCircle size={18} />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium text-foreground">Send Feedback</p>
            <p className="text-xs text-muted-foreground">Message us on WhatsApp or send an email.</p>
          </div>
          <ChevronRight size={16} className="text-muted-foreground flex-shrink-0" />
        </button>

        <div className="border-t border-border" />

        <Link
          href="/settings/changelog"
          data-testid="settings-changelog-link"
          className="w-full min-h-14 flex items-center gap-3 px-5 py-3 text-left hover:bg-muted/40 transition-colors"
        >
          <div className="w-10 h-10 rounded-xl bg-accent/10 text-accent flex items-center justify-center flex-shrink-0">
            <Sparkles size={18} />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium text-foreground">What&rsquo;s New</p>
            <p className="text-xs text-muted-foreground">See what was added and fixed in each update.</p>
          </div>
          <ChevronRight size={16} className="text-muted-foreground flex-shrink-0" />
        </Link>
      </div>

      <div className="mt-auto pt-6 flex flex-col items-center text-center gap-1.5">
        <p className="text-sm font-semibold text-muted-foreground" data-testid="app-version">
          v{__APP_VERSION__}
        </p>
        <p className="text-sm text-muted-foreground inline-flex items-center gap-1.5">
          Made with <Heart size={14} className="text-danger fill-danger" /> for finance enthusiasts
        </p>
      </div>

      <FeedbackSheet open={feedbackOpen} onOpenChange={setFeedbackOpen} />
      {reviewPickerOpen && <MonthlyReviewPicker open={reviewPickerOpen} onOpenChange={setReviewPickerOpen} />}
    </div>
  );
}
