// intent: go-to-market smoke test against a REAL running stack (Better Auth + Rust API + Postgres),
//         not the mocked fixtures in tests/web. It signs up dedicated QA accounts through their
//         operator-issued invitations, signs out and in again, and checks role-scoped screens.
// status: done | confidence: medium (depends on live data; accounts are created once, then reused)
// next: answer/citation checks once approved sources exist and AI_MODE=live (answers.live.ts).
// Run: LIVE_ACK=qa-accounts LIVE_ACCOUNTS=/private/path/live-accounts.json \
//      pnpm --dir apps/web exec playwright test -c playwright.live.config.ts
// LIVE_ACCOUNTS holds {baseURL, admin:{email,token,password}, student:{...}}; it is never committed.
import { expect, test, type Page } from '../../apps/web/node_modules/@playwright/test/index.mjs';
import { readFileSync } from 'node:fs';

type Account = { email: string; token: string; password: string };
const accounts = JSON.parse(readFileSync(process.env.LIVE_ACCOUNTS ?? '', 'utf8')) as { admin: Account; student: Account };
const email = (page: Page) => page.getByLabel('Email', { exact: true });
const password = (page: Page) => page.getByLabel('Password', { exact: true });
const accountHeading = (page: Page) => page.getByRole('heading', { name: 'Your account' });

// First run redeems the invitation; later runs find it spent and sign in instead. Either way the
// account must end up signed in, which is what a returning customer needs.
async function enter(page: Page, who: Account) {
  if (process.env.LIVE_ACCOUNTS_EXIST === '1') return signIn(page, who);
  await page.goto(`/#/auth?invitation=${who.token}`);
  const heading = page.locator('form h2');
  await expect(heading).toBeVisible();
  if ((await heading.textContent())?.includes('Accept your invitation')) {
    if (await email(page).isEditable()) await email(page).fill(who.email);
    await password(page).fill(who.password);
    await page.locator('form').getByRole('button', { name: 'Create account', exact: true }).click();
    await expect(accountHeading(page)).toBeVisible();
    return 'signed-up';
  }
  await signIn(page, who);
  return 'signed-in';
}
async function signIn(page: Page, who: Account) {
  await page.goto('/#/auth');
  await email(page).fill(who.email);
  await password(page).fill(who.password);
  await page.locator('form').getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(accountHeading(page)).toBeVisible();
}

test.describe.configure({ mode: 'serial' });

for (const role of ['admin', 'student'] as const) {
  test(`${role}: invitation sign-up (or returning sign-in), sign-out, password sign-in`, async ({ page }) => {
    const who = accounts[role];
    await enter(page, who);
    await expect(page.locator('.account-id')).toHaveText(who.email);
    await expect(page.getByRole('list', { name: 'Institution memberships' })).toContainText('HCMIU');
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(page.getByRole('status')).toHaveText('Signed out.');
    await signIn(page, who);
    await expect(page.locator('.account-id')).toHaveText(who.email);
  });
}

test('wrong password is refused with a readable message and no session', async ({ page }) => {
  await page.goto('/#/auth');
  await email(page).fill(accounts.student.email);
  await password(page).fill(`${accounts.student.password}x`);
  await page.locator('form').getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('alert').first()).toBeVisible();
  await expect(accountHeading(page)).toHaveCount(0);
});

test('admin sees every admin tab load without an error', async ({ page }) => {
  await signIn(page, accounts.admin);
  await page.goto('/#/admin');
  const tabs = page.getByRole('tablist', { name: 'Manage this institution' });
  await expect(tabs).toBeVisible();
  for (const name of ['Collection', 'Members', 'Invitations', 'Email domains']) {
    await tabs.getByRole('tab', { name, exact: true }).click();
    await expect(tabs.getByRole('tab', { name, exact: true })).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('.notice-error, [role="alert"]')).toHaveCount(0);
  }
  await tabs.getByRole('tab', { name: 'Members', exact: true }).click();
  await expect(page.getByText(accounts.admin.email)).toBeVisible();
});

test('student gets no admin controls', async ({ page }) => {
  await signIn(page, accounts.student);
  await page.goto('/#/admin');
  await expect(page.getByRole('tablist', { name: 'Manage this institution' })).toHaveCount(0);
});

test('signed-in question gets an answer or an honest unavailable state, never a blank screen', async ({ page }) => {
  await signIn(page, accounts.student);
  await page.goto('/#/');
  await page.getByRole('textbox', { name: /^(Your question|Câu hỏi của bạn)$/ }).fill('When does semester 1 of 2026-2027 start?');
  // AI_MODE=disabled: the composer says so plainly and offers the sources instead of a dead button.
  const disabled = page.getByText('Answers are not enabled yet', { exact: false });
  if (await disabled.isVisible()) {
    await expect(page.getByRole('link', { name: 'Browse sources' })).toBeVisible();
    return;
  }
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#\/answer/);
  // Either a cited answer, an "insufficient evidence" reply, or a visible unavailable state.
  await expect(page.locator('main')).toContainText(/\S{20,}/, { timeout: 90_000 });
  await expect(page.getByRole('button', { name: /^(Stop waiting|Dừng chờ)$/ })).toHaveCount(0, { timeout: 90_000 });
});
