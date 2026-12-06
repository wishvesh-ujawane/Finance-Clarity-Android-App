import { useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { ArrowLeft, Check, ChevronRight, Info, Trash2, X } from 'lucide-react';
import { useLocation } from 'wouter';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel,
  AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import {
  Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle,
} from '@/components/ui/sheet';
import { useFinance } from '@/context/FinanceContext';
import { useFabAction } from '@/context/FabContext';
import { CategoryIcon, ICON_OPTIONS } from '@/components/CategoryIcon';
import {
  canDeactivateCategory,
  canDeleteCategory,
  describeCategoryDeleteBlock,
  isCategoryActive,
} from '@/lib/category-rules';
import { spendingGroupOf } from '@/lib/domain/money-groups';
import { SAVINGS_CATEGORY_IDS, SYSTEM_ADJUSTMENT_CATEGORY_IDS, type Category } from '@/lib/types';
import { cn } from '@/lib/utils';

const COLOR_SWATCHES = [
  '#10B981', '#6366F1', '#F59E0B', '#3B82F6', '#EF4444',
  '#F97316', '#8B5CF6', '#EC4899', '#14B8A6', '#06B6D4',
  '#84CC16', '#D946EF', '#0EA5E9', '#F43F5E',
];

/** What a category is for (PRD §6, D12). Needs and wants are spending; the rest are not. */
type CategoryKind = 'needs' | 'wants' | 'commitment' | 'savings' | 'income';

const KIND_GROUPS: { key: CategoryKind; label: string }[] = [
  { key: 'needs', label: 'Needs' },
  { key: 'wants', label: 'Wants' },
  { key: 'commitment', label: 'Commitments' },
  { key: 'savings', label: 'Savings & investments' },
  { key: 'income', label: 'Income' },
];

const KIND_OPTIONS: { key: CategoryKind; label: string }[] = [
  { key: 'needs', label: 'Needs' },
  { key: 'wants', label: 'Wants' },
  { key: 'commitment', label: 'Commitment' },
  { key: 'savings', label: 'Savings' },
  { key: 'income', label: 'Income' },
];

const KIND_BADGE: Record<CategoryKind, { dot: string; text: string }> = {
  needs: { dot: 'bg-warning-fill', text: 'text-warning' },
  wants: { dot: 'bg-spending', text: 'text-spending' },
  commitment: { dot: 'bg-accent', text: 'text-accent' },
  savings: { dot: 'bg-savings', text: 'text-savings' },
  income: { dot: 'bg-income', text: 'text-income' },
};

const KIND_HINT: Record<CategoryKind, string> = {
  needs: 'Needs = essentials you can\u2019t skip: groceries, bills, health, fuel, child care. Counted as spending.',
  wants: 'Wants = nice to have: dining out, shopping, leisure, gifts. Counted as spending.',
  commitment: 'Commitment = fixed monthly outflow: EMI, rent, insurance, family transfers. Shown as money out, not as spending, and planned first in budgets.',
  savings: 'Savings = money you put away: SIPs, investments, emergency fund. Shown as money out, not as spending.',
  income: 'Income = money you earn: salary, interest, freelance.',
};

const RESERVED_SAVINGS: ReadonlySet<string> = new Set(SAVINGS_CATEGORY_IDS);
const SYSTEM_IDS: ReadonlySet<string> = new Set(SYSTEM_ADJUSTMENT_CATEGORY_IDS);

function kindOf(cat: Pick<Category, 'id' | 'type' | 'group'>): CategoryKind {
  if (cat.type === 'income') return 'income';
  if (cat.type === 'commitment') return 'commitment';
  if (cat.type === 'savings') return 'savings';
  return spendingGroupOf(cat);
}

function fieldsFor(kind: CategoryKind): Pick<Category, 'type' | 'group'> {
  if (kind === 'needs' || kind === 'wants') return { type: 'expense', group: kind };
  return { type: kind === 'commitment' ? 'commitment' : kind };
}

/** Kinds a category may switch to. Built-in categories keep the type their features need. */
function allowedKinds(id: string): CategoryKind[] {
  if (RESERVED_SAVINGS.has(id)) return ['savings'];
  if (id === 'other-income' || id === '_adjustment-overlogged') return ['income'];
  if (id === 'other' || id === '_adjustment-missed-spend') return ['needs', 'wants'];
  return KIND_OPTIONS.map(o => o.key);
}

function KindHint({ kind }: { kind: CategoryKind }) {
  return (
    <div className="flex gap-2 rounded-xl border border-border bg-muted/40 p-3 text-foreground" data-testid="category-kind-hint">
      <Info size={14} className="mt-0.5 flex-shrink-0 text-accent" />
      <p className="text-xs leading-relaxed">{KIND_HINT[kind]}</p>
    </div>
  );
}

function KindPicker({ value, onChange, allowed, testIdPrefix }: {
  value: CategoryKind;
  onChange: (kind: CategoryKind) => void;
  allowed: CategoryKind[];
  testIdPrefix: string;
}) {
  return (
    <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Category kind">
      {KIND_OPTIONS.filter(o => allowed.includes(o.key)).map(o => (
        <button
          key={o.key}
          type="button"
          role="radio"
          aria-checked={value === o.key}
          onClick={() => onChange(o.key)}
          className={cn(
            'tap-target min-h-10 flex-1 rounded-lg px-2 py-2 text-sm font-medium transition-colors',
            value === o.key
              ? 'bg-accent text-accent-foreground'
              : 'bg-card text-muted-foreground border border-border hover:text-foreground',
          )}
          data-testid={`${testIdPrefix}-${o.key}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export default function Categories() {
  const [, setLocation] = useLocation();
  const {
    categories, transactions, budgets, recurringExpenses,
    addCategory, updateCategory, setCategoryActive, deleteCategory,
  } = useFinance();
  const [deleteError, setDeleteError] = useState('');
  const [addError, setAddError] = useState('');

  const [editingCatId, setEditingCatId] = useState<string | null>(null);
  const [editCatName, setEditCatName] = useState('');
  const [editCatIcon, setEditCatIcon] = useState('DollarSign');
  const [editCatColor, setEditCatColor] = useState('#10B981');
  const [editCatKind, setEditCatKind] = useState<CategoryKind>('needs');

  const [showAddCat, setShowAddCat] = useState(false);
  const [newCatName, setNewCatName] = useState('');
  const [newCatIcon, setNewCatIcon] = useState('DollarSign');
  const [newCatColor, setNewCatColor] = useState('#10B981');
  const [newCatKind, setNewCatKind] = useState<CategoryKind>('needs');

  const startEditCat = (catId: string) => {
    const cat = categories.find(c => c.id === catId);
    if (!cat) return;
    setDeleteError('');
    setEditingCatId(catId);
    setEditCatName(cat.name);
    setEditCatIcon(cat.icon);
    setEditCatColor(cat.color);
    setEditCatKind(kindOf(cat));
  };

  const saveEditCat = () => {
    if (!editingCatId || !editCatName.trim()) return;
    const result = updateCategory(editingCatId, {
      name: editCatName.trim(),
      icon: editCatIcon,
      color: editCatColor,
      ...fieldsFor(editCatKind),
    });
    if (!result.ok) {
      setDeleteError(result.message);
      return;
    }
    setEditingCatId(null);
  };

  const resetNewCat = () => {
    setNewCatName('');
    setNewCatIcon('DollarSign');
    setNewCatColor('#10B981');
    setNewCatKind('needs');
    setAddError('');
  };

  const handleAddCategory = () => {
    if (!newCatName.trim()) return;
    const result = addCategory({
      name: newCatName.trim(),
      icon: newCatIcon,
      color: newCatColor,
      ...fieldsFor(newCatKind),
    });
    if (!result.ok) {
      setAddError(result.message);
      return;
    }
    resetNewCat();
    setShowAddCat(false);
  };

  useFabAction(
    () => setShowAddCat(true),
    'Add category',
    'fab-add-category',
    { className: 'bg-accent hover:bg-accent/90 text-accent-foreground' },
  );

  const groupedCategories = useMemo(() => {
    const buckets: Record<CategoryKind, typeof categories> = {
      needs: [], wants: [], commitment: [], savings: [], income: [],
    };
    for (const cat of categories) {
      if (cat.id === '_adjustment-savings') continue;
      buckets[kindOf(cat)].push(cat);
    }
    // Active categories first; inactive ones follow with a badge (DESIGN §13).
    for (const key of Object.keys(buckets) as CategoryKind[]) {
      buckets[key] = [...buckets[key].filter(isCategoryActive), ...buckets[key].filter(c => !isCategoryActive(c))];
    }
    return buckets;
  }, [categories]);

  return (
    <div className="p-4 md:p-6 pb-40 md:pb-8">
      <div className="flex items-center gap-3 mb-6">
        <button
          type="button"
          data-testid="categories-back"
          onClick={() => setLocation('/settings')}
          className="tap-target w-10 h-10 rounded-xl border border-border flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
          aria-label="Back to settings"
        >
          <ArrowLeft size={18} />
        </button>
        <div className="min-w-0">
          <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Settings</p>
          <h1 className="text-2xl font-bold text-foreground leading-tight" style={{ fontFamily: 'var(--font-display)' }}>
            Manage Categories
          </h1>
          <p className="text-xs text-muted-foreground mt-0.5">
            {categories.length} {categories.length === 1 ? 'category' : 'categories'} · tap any row to edit
          </p>
        </div>
      </div>

      <div className="bg-card border border-border rounded-2xl overflow-hidden">
        <div className="p-3 md:p-4 space-y-1">
          {KIND_GROUPS.map(group => {
            const rows = groupedCategories[group.key];
            if (rows.length === 0) return null;
            return (
              <div key={group.key} className="space-y-1" data-testid={`category-group-${group.key}`}>
                <div className="flex items-center gap-2 px-2 pt-3 pb-1">
                  <span className={cn('w-1.5 h-1.5 rounded-full', KIND_BADGE[group.key].dot)} />
                  <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    {group.label}
                  </p>
                  <span className="text-[11px] text-muted-foreground/70">· {rows.length}</span>
                </div>
                {rows.map(cat => (
                  <motion.div key={cat.id} layout="position" transition={{ type: 'spring', stiffness: 320, damping: 32, mass: 0.85 }}>
                    <AnimatePresence mode="wait" initial={false}>
                      {editingCatId === cat.id ? (
                        <motion.div
                          key="edit"
                          initial={{ opacity: 0, height: 0, y: -4 }}
                          animate={{ opacity: 1, height: 'auto', y: 0 }}
                          exit={{ opacity: 0, height: 0, y: -4 }}
                          transition={{ type: 'spring', stiffness: 280, damping: 30, mass: 0.85 }}
                          style={{ overflow: 'hidden' }}
                        >
                          <div className="border border-accent/30 rounded-xl p-4 space-y-3 bg-muted/30">
                            <input
                              value={editCatName}
                              onChange={e => setEditCatName(e.target.value)}
                              className="w-full px-3 py-3 text-[15px] font-medium bg-card rounded-xl border border-border outline-none focus:ring-2 focus:ring-accent"
                              placeholder="Name"
                            />
                            {SYSTEM_IDS.has(cat.id) ? (
                              <p className="text-xs text-muted-foreground">Used by the monthly review. Its kind can&rsquo;t change.</p>
                            ) : (
                              <KindPicker
                                value={editCatKind}
                                onChange={setEditCatKind}
                                allowed={allowedKinds(cat.id)}
                                testIdPrefix="edit-category-kind"
                              />
                            )}
                            <KindHint kind={editCatKind} />
                            <div>
                              <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2">Color</p>
                              <div className="flex flex-wrap gap-2">
                                {COLOR_SWATCHES.map(c => (
                                  <button
                                    key={c}
                                    onClick={() => setEditCatColor(c)}
                                    className="tap-target w-8 h-8 rounded-full relative ring-offset-2 ring-offset-background"
                                    style={{ backgroundColor: c }}
                                    aria-label={`Pick color ${c}`}
                                  >
                                    {editCatColor === c && <Check size={14} className="absolute inset-0 m-auto text-hero-foreground" strokeWidth={3} />}
                                  </button>
                                ))}
                              </div>
                            </div>
                            <div>
                              <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2">Icon</p>
                              <div data-dense-grid className="grid grid-cols-7 gap-2 max-h-48 overflow-y-auto pr-1">
                                {ICON_OPTIONS.map(ico => (
                                  <button
                                    key={ico}
                                    onClick={() => setEditCatIcon(ico)}
                                    className={cn(
                                      'aspect-square rounded-lg flex items-center justify-center transition-colors',
                                      editCatIcon === ico
                                        ? 'bg-accent text-accent-foreground'
                                        : 'bg-card border border-border text-muted-foreground hover:text-foreground',
                                    )}
                                    aria-label={`Pick icon ${ico}`}
                                  >
                                    <CategoryIcon icon={ico} size={14} />
                                  </button>
                                ))}
                              </div>
                            </div>
                            <div className="flex gap-2">
                              <button onClick={saveEditCat} className="flex-1 min-h-12 rounded-xl bg-accent hover:bg-accent/90 text-accent-foreground text-sm font-semibold transition-colors">
                                <Check size={14} className="inline mr-1" />Save
                              </button>
                              <button onClick={() => setEditingCatId(null)} className="flex-1 min-h-12 rounded-xl bg-muted text-foreground hover:bg-muted/80 text-sm font-semibold transition-colors">
                                <X size={14} className="inline mr-1" />Cancel
                              </button>
                            </div>
                            {canDeactivateCategory(cat.id) && (
                              <div className="space-y-1">
                                <button
                                  type="button"
                                  data-testid={`category-toggle-active-${cat.id}`}
                                  onClick={() => {
                                    const result = setCategoryActive(cat.id, !isCategoryActive(cat));
                                    setDeleteError(result.ok ? '' : result.message);
                                  }}
                                  className="w-full min-h-12 rounded-xl bg-muted text-foreground hover:bg-muted/80 text-sm font-semibold transition-colors"
                                >
                                  {isCategoryActive(cat) ? 'Mark inactive' : 'Mark active'}
                                </button>
                                <p className="text-xs text-muted-foreground text-center">
                                  Inactive categories stay on existing records but are hidden from new entries.
                                </p>
                              </div>
                            )}
                            {(() => {
                              const deleteCheck = canDeleteCategory(cat.id, { transactions, budgets, recurringExpenses });
                              if (!deleteCheck.ok) {
                                return (
                                  <p className="text-xs text-muted-foreground text-center" data-testid="category-delete-blocked">
                                    {describeCategoryDeleteBlock(deleteCheck)}
                                  </p>
                                );
                              }
                              return (
                                <AlertDialog>
                                  <AlertDialogTrigger asChild>
                                    <button className="w-full min-h-12 rounded-xl bg-danger-tint text-danger hover:bg-danger-tint/80 text-sm font-semibold transition-colors">
                                      <Trash2 size={14} className="inline mr-1" />Delete Category
                                    </button>
                                  </AlertDialogTrigger>
                                  <AlertDialogContent>
                                    <AlertDialogHeader>
                                      <AlertDialogTitle>Delete Category?</AlertDialogTitle>
                                      <AlertDialogDescription>
                                        Delete "{cat.name}"? No transactions, budgets, or recurring expenses use it. This can't be undone.
                                      </AlertDialogDescription>
                                    </AlertDialogHeader>
                                    <AlertDialogFooter>
                                      <AlertDialogCancel>Cancel</AlertDialogCancel>
                                      <AlertDialogAction
                                        onClick={() => {
                                          const result = deleteCategory(cat.id);
                                          if (result.ok) {
                                            setEditingCatId(null);
                                          } else if (result.reason === 'storage') {
                                            setDeleteError(result.message);
                                          } else {
                                            setDeleteError(`${describeCategoryDeleteBlock(result)} Nothing was deleted.`);
                                          }
                                        }}
                                        className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                                      >
                                        Delete
                                      </AlertDialogAction>
                                    </AlertDialogFooter>
                                  </AlertDialogContent>
                                </AlertDialog>
                              );
                            })()}
                            {deleteError && (
                              <p className="text-xs font-medium text-destructive text-center" role="alert">{deleteError}</p>
                            )}
                          </div>
                        </motion.div>
                      ) : (
                        <motion.button
                          key="row"
                          type="button"
                          onClick={() => startEditCat(cat.id)}
                          initial={{ opacity: 0, y: -4 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, y: -4 }}
                          transition={{ duration: 0.18, ease: 'easeOut' }}
                          whileTap={{ scale: 0.98 }}
                          className="w-full group flex items-center gap-3 px-3 py-3 rounded-xl hover:bg-muted/60 transition-colors text-left"
                          data-testid={`category-item-${cat.id}`}
                        >
                          <div
                            className="w-9 h-9 rounded-full flex items-center justify-center flex-shrink-0"
                            style={{ backgroundColor: cat.color + '22' }}
                          >
                            <CategoryIcon icon={cat.icon} color={cat.color} size={16} />
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className="text-[15px] font-semibold text-foreground truncate">{cat.name}</p>
                            <div className="flex items-center gap-1.5 mt-0.5">
                              <span className={cn('w-1.5 h-1.5 rounded-full', KIND_BADGE[group.key].dot)} />
                              <p className={cn('text-[11px] font-medium uppercase tracking-wide', KIND_BADGE[group.key].text)}>
                                {group.label}
                              </p>
                              {!isCategoryActive(cat) && (
                                <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground" data-testid={`category-inactive-${cat.id}`}>
                                  · Inactive
                                </p>
                              )}
                            </div>
                          </div>
                          <ChevronRight size={16} className="text-muted-foreground/70 group-hover:text-foreground group-hover:translate-x-0.5 transition-all flex-shrink-0" />
                        </motion.button>
                      )}
                    </AnimatePresence>
                  </motion.div>
                ))}
              </div>
            );
          })}
        </div>
      </div>

      {/* New Category Sheet */}
      <Sheet
        open={showAddCat}
        onOpenChange={(open) => {
          setShowAddCat(open);
          if (!open) resetNewCat();
        }}
      >
        <SheetContent side="bottom" className="h-[82vh] rounded-t-2xl flex flex-col p-5">
          <SheetHeader className="text-left">
            <SheetTitle className="text-lg">New Category</SheetTitle>
            <SheetDescription>Create a new category to organise your transactions.</SheetDescription>
          </SheetHeader>
          <AnimatePresence mode="wait">
            {showAddCat && (
              <motion.div
                key="new-cat-form"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.25, ease: 'easeOut', delay: 0.05 }}
                className="space-y-4 mt-4 flex-1 overflow-y-auto pr-1"
              >
                <div>
                  <label htmlFor="new-category-name" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2 block">
                    Name
                  </label>
                  <input id="new-category-name"
                    data-testid="new-category-name"
                    value={newCatName}
                    onChange={e => setNewCatName(e.target.value)}
                    className="w-full px-4 py-3 text-[15px] font-medium bg-muted rounded-xl border-0 outline-none focus:ring-2 focus:ring-accent text-foreground"
                    placeholder="e.g. Groceries"
                    autoFocus
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2 block">
                    Kind
                  </label>
                  <KindPicker value={newCatKind} onChange={setNewCatKind} allowed={KIND_OPTIONS.map(o => o.key)} testIdPrefix="new-category-kind" />
                </div>
                <KindHint kind={newCatKind} />
                <div>
                  <label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2 block">
                    Color
                  </label>
                  <div className="flex flex-wrap gap-2">
                    {COLOR_SWATCHES.map(c => (
                      <button
                        key={c}
                        onClick={() => setNewCatColor(c)}
                        className="tap-target w-9 h-9 rounded-full relative"
                        style={{ backgroundColor: c }}
                        aria-label={`Pick color ${c}`}
                      >
                        {newCatColor === c && <Check size={16} className="absolute inset-0 m-auto text-hero-foreground" strokeWidth={3} />}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2 block">
                    Icon
                  </label>
                  <div data-dense-grid className="grid grid-cols-7 gap-2 max-h-56 overflow-y-auto pr-1">
                    {ICON_OPTIONS.map(ico => (
                      <button
                        key={ico}
                        onClick={() => setNewCatIcon(ico)}
                        className={cn(
                          'aspect-square rounded-xl flex items-center justify-center transition-colors',
                          newCatIcon === ico
                            ? 'bg-accent text-accent-foreground'
                            : 'bg-muted text-muted-foreground hover:text-foreground',
                        )}
                        aria-label={`Pick icon ${ico}`}
                      >
                        <CategoryIcon icon={ico} size={14} />
                      </button>
                    ))}
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
          {addError && (
            <p className="text-xs font-medium text-destructive pt-3" role="alert" data-testid="new-category-error">{addError}</p>
          )}
          <div className="flex gap-2 pt-4 border-t border-border">
            <button
              onClick={() => { setShowAddCat(false); resetNewCat(); }}
              className="flex-1 min-h-12 rounded-xl border border-border bg-card text-sm font-semibold text-foreground hover:bg-muted transition-colors"
            >
              Cancel
            </button>
            <button
              data-testid="new-category-create"
              onClick={handleAddCategory}
              disabled={!newCatName.trim()}
              className="flex-1 min-h-12 rounded-xl bg-accent hover:bg-accent/90 text-accent-foreground text-sm font-semibold transition-colors disabled:opacity-50"
            >
              Create
            </button>
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
