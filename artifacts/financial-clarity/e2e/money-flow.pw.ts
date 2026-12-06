import { expect, test, type Page } from '@playwright/test';

function monthKey(offset: number) {
  const d = new Date();
  const shifted = new Date(d.getFullYear(), d.getMonth() + offset, 1);
  return `${shifted.getFullYear()}-${String(shifted.getMonth() + 1).padStart(2, '0')}`;
}

async function prepare(page: Page, seed: (args: { thisMonth: string; lastMonth: string; today: string }) => void) {
  await page.route(
    /^https:\/\/(apis\.google\.com|accounts\.google\.com|www\.gstatic\.com)\//,
    route => route.abort(),
  );
  const now = new Date();
  const args = {
    thisMonth: monthKey(0),
    lastMonth: monthKey(-1),
    today: `${monthKey(0)}-${String(now.getDate()).padStart(2, '0')}`,
  };
  await page.addInitScript(([fn, a]) => {
    if (sessionStorage.getItem('e2e:seeded')) return;
    sessionStorage.setItem('e2e:seeded', '1');
    localStorage.setItem('financial-clarity:onboarding-complete', 'e2e');
    localStorage.setItem(`financial-clarity:month-end-review:${a.lastMonth}`, `dismissed:${Date.now()}`);
    new Function('args', `(${fn})(args)`)(a);
  }, [seed.toString(), args] as const);
}

async function storedTransactions(page: Page) {
  return page.evaluate(() =>
    JSON.parse(localStorage.getItem('financial-clarity:transactions') ?? '[]') as Array<Record<string, unknown>>);
}

test('[MF-001] start-of-day card pays a card bill and asks which entries the card paid', async ({ page }) => {
  await prepare(page, ({ today }) => {
    localStorage.setItem('financial-clarity:transactions', JSON.stringify([
      { id: 'e2e-card', type: 'expense', amount: 8000, categoryId: 'groceries', note: 'E2E card buy', date: today, paymentMethod: 'credit-card' },
      { id: 'e2e-cash', type: 'expense', amount: 30000, categoryId: 'groceries', note: 'E2E big buy', date: today },
    ]));
  });

  await page.goto('/');
  const todayCard = page.getByTestId('today-card');
  await expect(todayCard).toBeVisible();
  await expect(todayCard.getByTestId('today-card-due')).toContainText('on your card');
  await todayCard.getByTestId('today-pay-card').click();

  const sheet = page.getByTestId('card-dues-sheet');
  await sheet.getByTestId('card-dues-amount').fill('50000');
  await expect(sheet.getByTestId('card-match')).toContainText('₹42,000 more');
  await sheet.getByTestId('card-match-check-e2e-cash').check();
  await expect(sheet.getByTestId('card-match-status')).toContainText('still unmatched ₹12,000');
  await sheet.getByTestId('card-match-category').selectOption({ label: 'Dining' });
  await sheet.getByTestId('card-dues-record').click();
  await expect(sheet.getByTestId('card-dues-recorded')).toContainText('Marked 1 entry');
  await expect(sheet.getByTestId('card-dues-owed')).toHaveText('₹0');

  const saved = await storedTransactions(page);
  expect(saved.find(t => t.id === 'e2e-cash')).toMatchObject({ paymentMethod: 'credit-card', categoryId: 'groceries' });
  expect(saved.find(t => t.note === 'Untracked card spending')).toMatchObject({ amount: 12000, categoryId: 'dining' });
  expect(saved.filter(t => t.paymentMethod === 'credit-card-payment')).toHaveLength(1);

  await page.keyboard.press('Escape');
  await page.getByTestId('today-done').click();
  await expect(page.getByTestId('today-card-done')).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('today-card-done')).toBeVisible();
});

test('[MF-002] budgets come from take-home and a preset, never from savings or carry-forward', async ({ page }) => {
  await prepare(page, ({ lastMonth }) => {
    localStorage.setItem('financial-clarity:transactions', JSON.stringify([
      { id: 'e2e-salary', type: 'income', amount: 100000, categoryId: 'salary', note: '', date: `${lastMonth}-28` },
      { id: 'e2e-groceries', type: 'expense', amount: 6000, categoryId: 'groceries', note: '', date: `${lastMonth}-05` },
      { id: 'e2e-dining', type: 'expense', amount: 2000, categoryId: 'dining', note: '', date: `${lastMonth}-06` },
      { id: 'e2e-saved', type: 'expense', amount: 500000, categoryId: 'savings-emergency', note: 'Old savings', date: `${lastMonth}-01` },
    ]));
  });

  await page.goto('/budgets');
  const panel = page.getByTestId('budget-plan-panel');
  await expect(panel.getByTestId('take-home-input')).toHaveValue('100000');
  await panel.getByTestId('budget-preset-conservative').click();
  await expect(panel.getByTestId('budget-plan-savings')).toContainText('30,000');
  await expect(panel.getByTestId('budget-plan-needs')).toContainText('49,000');
  await expect(panel.getByTestId('budget-plan-wants')).toContainText('21,000');
  await panel.getByTestId('budget-plan-apply').click();
  await expect(page.getByTestId('budget-plan-confirm-dialog')).toContainText('no money is moved');
  await page.getByTestId('budget-plan-confirm').click();
  await expect(panel.getByTestId('budget-plan-message')).toContainText('Conservative');

  const stored = await page.evaluate(month => ({
    plans: JSON.parse(localStorage.getItem('financial-clarity:budget-plans') ?? '[]'),
    budgets: (JSON.parse(localStorage.getItem('financial-clarity:budgets') ?? '[]') as Array<{ categoryId: string; limit: number; month: string }>)
      .filter(b => b.month === month)
      .map(b => `${b.categoryId}:${b.limit}`)
      .sort(),
  }), monthKey(0));
  expect(stored.plans).toEqual([{ month: monthKey(0), takeHome: 100000, presetId: 'conservative' }]);
  expect(stored.budgets).toEqual(['dining:21000', 'groceries:49000', 'savings-emergency:30000']);
  await expect(panel.getByTestId('budget-plan-summary')).toContainText('Conservative');
  await expect(panel.getByTestId('budget-presets')).toHaveCount(0);
  await panel.getByTestId('budget-plan-change').click();
  await expect(panel.getByTestId('budget-surplus-bar')).toContainText('take-home');
});

test('[MF-003] savings categories and refunds are outflows, not spending or income', async ({ page }) => {
  await prepare(page, ({ today }) => {
    localStorage.setItem('financial-clarity:transactions', JSON.stringify([
      { id: 'e2e-dinner', type: 'expense', amount: 1000, categoryId: 'dining', note: 'E2E dinner', date: today },
    ]));
  });

  await page.goto('/settings/categories');
  await page.getByTestId('fab-add-category').click();
  await page.getByTestId('new-category-name').fill('SIP');
  await page.getByTestId('new-category-kind-savings').click();
  await page.getByTestId('new-category-create').click();
  await expect(page.getByTestId('category-group-savings')).toContainText('SIP');

  await page.goto('/');
  await page.getByTestId('today-quick-save').click();
  const sheet = page.getByTestId('transaction-sheet');
  await page.getByTestId('amount-input').fill('2500');
  await sheet.getByRole('button', { name: /SIP/ }).click();
  await page.getByTestId('submit-transaction').click();
  await expect(sheet).toHaveCount(0);

  await page.getByTestId('today-quick-income').click();
  await page.getByTestId('income-kind-refund').click();
  await page.getByTestId('amount-input').fill('300');
  await page.getByTestId('category-dining').click();
  await expect(page.getByTestId('submit-transaction')).toHaveText('Add Refund');
  await page.getByTestId('submit-transaction').click();
  await expect(sheet).toHaveCount(0);

  await expect(page.getByTestId('income-amount')).toHaveText('₹0');
  await expect(page.getByTestId('expenses-amount')).toHaveText('₹700');
  await expect(page.getByTestId('bucket-row-savings')).toContainText('₹2,500');
  await expect(page.getByTestId('bucket-row-wants')).toContainText('₹700');
});

test('[MF-004] several entries move to another category at once', async ({ page }) => {
  await prepare(page, ({ today }) => {
    localStorage.setItem('financial-clarity:transactions', JSON.stringify([
      { id: 'e2e-ef', type: 'income', amount: 10000, categoryId: 'other-income', note: 'From Emergency Fund', date: today },
      { id: 'e2e-ef-2', type: 'income', amount: 5000, categoryId: 'other-income', note: 'From Emergency Fund again', date: today },
    ]));
  });

  await page.goto('/transactions');
  await page.getByTestId('select-transactions').click();
  await page.getByTestId('txn-e2e-ef').click();
  await page.getByTestId('txn-e2e-ef-2').click();
  await expect(page.getByTestId('select-count')).toHaveText('2 selected');
  await page.getByTestId('change-category').click();
  await page.getByTestId('recategorize-savings-emergency').click();
  await expect(page.getByTestId('move-message')).toContainText('Moved 2 entries to Emergency Fund');

  const saved = await storedTransactions(page);
  expect(saved.map(t => t.categoryId)).toEqual(['savings-emergency', 'savings-emergency']);
  await page.goto('/');
  await expect(page.getByTestId('income-amount')).toHaveText('₹0');
});

test('[MF-005] a finished monthly review can be done again from Settings and asks for take-home', async ({ page }) => {
  await prepare(page, ({ lastMonth }) => {
    localStorage.setItem(`financial-clarity:month-end-review:${lastMonth}`, `completed:${Date.now()}`);
    localStorage.setItem('financial-clarity:transactions', JSON.stringify([
      { id: 'e2e-salary', type: 'income', amount: 90000, categoryId: 'salary', note: '', date: `${lastMonth}-30` },
      { id: 'e2e-food', type: 'expense', amount: 4000, categoryId: 'groceries', note: '', date: `${lastMonth}-10` },
    ]));
  });

  await page.goto('/settings');
  await page.getByTestId('settings-monthly-review').click();
  const row = page.getByTestId(`monthly-review-${monthKey(-1)}`);
  await expect(row).toContainText('Done');
  await row.click();

  const modal = page.getByTestId('month-end-review-modal');
  await expect(modal).toBeVisible();
  await page.getByTestId('month-end-continue').click();
  await page.getByTestId('reconcile-skip').click();
  await expect(modal.getByTestId('budget-plan-panel')).toBeVisible();
  await expect(modal.getByTestId('take-home-input')).toHaveValue('90000');
  await modal.getByTestId('take-home-save').click();
  await expect(modal.getByTestId('budget-plan-message')).toContainText('take-home');
  const plans = await page.evaluate(() => JSON.parse(localStorage.getItem('financial-clarity:budget-plans') ?? '[]'));
  expect(plans).toEqual([{ month: monthKey(0), takeHome: 90000 }]);
});
