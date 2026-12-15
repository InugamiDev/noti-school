import { test, expect, type Locator, type Page } from '../../apps/web/node_modules/@playwright/test/index.mjs';
import { fixture, fixtureInstitution, invitedPreview, noOverflow, password, prepareArtifacts, shot, signInButton, startDemo, stored, type Demo } from './auth-fixtures';
import { choose, interfaceLanguage } from './choose';

// The language switch lives in the header (in the menu on phones); the card has none.
async function toVietnamese(page: Page) {
  // The choice is remembered; switching again would toggle back to English.
  if ((await page.evaluate(() => document.documentElement.lang)) === 'vi') return;
  const bar = page.getByRole('button', { name: 'Chuyển sang tiếng Việt' }).first();
  if (await bar.isVisible()) return bar.click();
  await page.locator('.site-menu-toggle').click();
  await page.locator('.site-mobile-lang').click();
}


// intent: the self-serve SaaS screens (owner decisions and contract of 24 Nov 2026): an invitation
// link that shows who invites and locks the invited address, university-email sign-up with its
// eligibility check and "Check your inbox", the public request-a-space form, the Members /
// Invitations / Email domains tabs, the operator page, and the review items that came with them
// (signed-out History, account email, language preference, access copy from capabilities, alerts).
// English and Vietnamese, 1280px and 390px. Intercepted fixtures plus the synthetic demo server on a
// free loopback port; no mail, provider, database or real account, and never the live stack.
// status: done | next: the same journeys against the real Rust and auth services belong to the coordinator
// confidence: medium (a passing mock says nothing about the real services)
test.beforeAll(prepareArtifacts);

const card = (page: Page) => page.locator('.auth-card');
const emailField = (page: Page) => page.getByLabel('Email', { exact: true });
const secretField = (page: Page) => page.getByLabel('Password', { exact: true });
const createButton = (page: Page) => page.locator('form').getByRole('button', { name: 'Create account', exact: true });
const guest = { user: null, available: ['identity', 'password'] as ('identity' | 'password')[] };
const box = async (locator: Locator) => {
  const rect = await locator.boundingBox();
  if (!rect) throw new Error('Not rendered');
  return rect;
};
/** Controls inside `root` that are smaller than a 44px touch target. */
const smallTargets = (root: Locator) => root.evaluate((element) =>
  [...element.querySelectorAll<HTMLElement>('button, a, input, textarea, [role="tab"], [role="combobox"]')]
    .filter((control) => control.getClientRects().length > 0 && !control.closest('.sr-only'))
    .map((control) => ({ name: control.textContent?.trim() || control.getAttribute('aria-label') || control.getAttribute('name') || control.tagName, rect: control.getBoundingClientRect() }))
    .filter(({ rect }) => rect.height < 44 || rect.width < 44)
    .map(({ name, rect }) => `${name}: ${Math.round(rect.width)}x${Math.round(rect.height)}`));
const vietnamese = async (page: Page) => {
  await toVietnamese(page);
  await expect(page.locator('section.auth')).toHaveAttribute('lang', 'vi');
};

// ---- 1 and 2: the invitation link.
test('an invitation link shows who invites, locks the invited address and asks only for a password, inside the full site chrome', async ({ page }) => {
  const state = await fixture(page, { ...guest, signUpSession: true, previews: { 'synthetic-invite': invitedPreview() } });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/#/auth?invitation=synthetic-invite');
  await expect(page.locator('form h2')).toHaveText('Accept your invitation');
  expect(page.url()).not.toContain('synthetic-invite');
  // The public header and footer stay (owner feedback: the navigation was gone on this screen).
  const header = page.locator('header.site-header');
  for (const name of ['Product', 'Students', 'Universities', 'Pricing']) await expect(header.getByRole('navigation', { name: 'Product navigation' }).getByRole('link', { name, exact: true })).toBeVisible();
  await expect(header).not.toHaveClass(/site-header-app/);
  await expect(page.locator('footer.site-footer')).not.toHaveClass(/site-footer-slim/);

  await expect(page.locator('.auth-invited')).toHaveText('You’re invited to Synthetic School as a student.');
  await expect(page.locator('.auth-chip')).toHaveText('Invitation to Synthetic School');
  await expect(page.getByText('Choose a password to create your account.')).toBeVisible();
  // The address is there, locked: it cannot be typed over, and it says why.
  const email = emailField(page);
  await expect(email).toHaveValue('invited.student@example.test');
  await expect(email).toHaveAttribute('readonly', '');
  await expect(email).toHaveAccessibleDescription('This address comes from your invitation and cannot be changed here.');
  await expect(page.getByText('Not you?')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Use a different invitation', exact: true })).toBeVisible();
  // Nothing else is asked for: no token, link or name field.
  await expect(page.locator('form input')).toHaveCount(2);
  await expect(page.getByLabel('Invitation link', { exact: true })).toHaveCount(0);
  // The password is the only thing left to type, so the cursor starts there.
  const secret = secretField(page);
  await expect(secret).toBeFocused();
  await expect(secret).toHaveAttribute('autocomplete', 'new-password');
  await email.pressSequentially('x');
  await expect(email).toHaveValue('invited.student@example.test');
  const rule = page.locator('.auth-rule');
  await expect(rule).toHaveText('Use 12 to 128 characters.');
  await secret.fill(password);
  await expect(rule).toHaveText('Length is good (12 to 128 characters).');
  expect(await noOverflow(page)).toBe(true);
  await shot(page, 'saas-invitation-locked-1280');

  await createButton(page).click();
  await expect(page.getByRole('heading', { name: 'Your account' })).toBeVisible();
  await expect(page.getByRole('status')).toHaveText('Account created. You are signed in and your invitation is redeemed.');
  // The preview is a CSRF-protected POST carrying only the token; sign-up uses the locked address.
  expect(state.api.filter((call) => call.path === '/api/v1/invitations/preview')).toEqual([{ method: 'POST', path: '/api/v1/invitations/preview', body: { token: 'synthetic-invite' }, csrf: '1' }]);
  const signUp = state.calls.find((call) => call.path === 'sign-up/email')!;
  expect((signUp.body as { email: string }).email).toBe('invited.student@example.test');
  expect(signUp.invitation).toBe('synthetic-invite');
  expect(state.calls.filter((call) => call.path === 'invitations/redeem').map((call) => call.body)).toEqual([{ token: 'synthetic-invite' }]);
  expect(await stored(page)).not.toContain('synthetic-invite');
  expect(await stored(page)).not.toContain(password);
});

test('the older #invitation= link shape opens the same screen and is rewritten to the account route', async ({ page }) => {
  await fixture(page, { ...guest, previews: { 'synthetic-invite': invitedPreview({ role: 'admin' }) } });
  await page.goto('/#invitation=synthetic-invite');
  await expect(page.locator('form h2')).toHaveText('Accept your invitation');
  await expect(page.locator('.auth-invited')).toHaveText('You’re invited to Synthetic School as an admin.');
  await expect(emailField(page)).toHaveValue('invited.student@example.test');
  expect(new URL(page.url()).hash).toBe('#/auth');
  expect(await stored(page)).not.toContain('synthetic-invite');
});

test('an address that already has an account signs in to accept, with the invitation still in view', async ({ page }) => {
  const state = await fixture(page, { ...guest, previews: { 'synthetic-invite': invitedPreview({ account_exists: true }) } });
  await page.goto('/#/auth?invitation=synthetic-invite');
  await expect(page.locator('form h2')).toHaveText('Sign in to accept');
  await expect(page.getByText('An account already exists for this address. Sign in and the invitation is added to it.')).toBeVisible();
  await expect(page.locator('.auth-chip')).toHaveText('Invitation to Synthetic School');
  await expect(page.locator('.auth-invited')).toHaveText('You’re invited to Synthetic School as a student.');
  await expect(emailField(page)).toHaveValue('invited.student@example.test');
  await expect(emailField(page)).toHaveAttribute('readonly', '');
  await expect(secretField(page)).toHaveAttribute('autocomplete', 'current-password');
  // It is a sign-in: no length rule and no "Create account" action.
  await expect(page.locator('.auth-rule')).toHaveCount(0);
  await expect(createButton(page)).toHaveCount(0);
  await secretField(page).fill(password);
  await signInButton(page).click();
  await expect(page.getByRole('heading', { name: 'Your account' })).toBeVisible();
  await expect(page.getByRole('status')).toHaveText('Signed in and invitation redeemed. Your new institution is selected.');
  expect(state.calls.some((call) => call.path === 'sign-up/email')).toBe(false);
  expect(state.calls.filter((call) => call.path === 'invitations/redeem').map((call) => call.body)).toEqual([{ token: 'synthetic-invite' }]);
});

test('an expired, used or withdrawn invitation says so and how to get a new one; a pasted link is previewed', async ({ page }) => {
  const state = await fixture(page, { ...guest, previews: { 'synthetic-gone': 'gone', 'synthetic-fresh': invitedPreview() } });
  await page.goto('/#/auth?invitation=synthetic-gone');
  await expect(page.getByRole('heading', { name: 'This invitation can’t be used' })).toBeVisible();
  await expect(page.getByRole('alert')).toHaveText('The link has expired, was already used, or was withdrawn.');
  await expect(page.getByText('Ask the person who invited you, or an administrator at your university, to send a new invitation. Each link works once.')).toBeVisible();
  // Nothing to fill in for a dead invitation.
  await expect(page.locator('.auth-card input')).toHaveCount(0);
  await expect(page.getByText('Already have an account?')).toBeVisible();

  await page.getByRole('button', { name: 'Use a different invitation', exact: true }).click();
  await expect(page.locator('form h2')).toHaveText('Create account');
  await expect(page.getByText('New accounts start from an invitation. Paste the link from your invitation email.')).toBeVisible();
  const link = page.getByLabel('Invitation link', { exact: true });
  await expect(link).toBeFocused();
  await expect(page.getByRole('link', { name: 'Request a space for your university' })).toHaveAttribute('href', '#/universities');
  // Something that is not an invitation is refused before any request, as an alert on that field.
  await link.fill('two words');
  await page.locator('form').getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText('That does not look like an invitation link. Copy it again from your invitation email.');
  await expect(link).toHaveAttribute('aria-invalid', 'true');
  await link.fill('https://noti.school/#/auth?invitation=synthetic-fresh');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(link).not.toHaveAttribute('aria-invalid', 'true');
  await page.locator('form').getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.locator('form h2')).toHaveText('Accept your invitation');
  await expect(emailField(page)).toHaveValue('invited.student@example.test');
  expect(state.api.map((call) => call.body)).toEqual([{ token: 'synthetic-gone' }, { token: 'synthetic-fresh' }]);
  expect(await stored(page)).not.toContain('synthetic-fresh');
});

test('an older invitation that stores no address falls back to typing it, still naming the institution', async ({ page }) => {
  const state = await fixture(page, { ...guest, signUpSession: true, previews: { 'synthetic-invite': invitedPreview({ email: null }) } });
  await page.goto('/#/auth?invitation=synthetic-invite');
  await expect(page.locator('form h2')).toHaveText('Accept your invitation');
  await expect(page.locator('.auth-invited')).toHaveText('You’re invited to Synthetic School as a student.');
  const email = emailField(page);
  await expect(email).toHaveValue('');
  await expect(email).not.toHaveAttribute('readonly', '');
  await expect(email).toBeFocused();
  await expect(email).toHaveAccessibleDescription('Use the address the invitation was sent to.');
  await email.fill('typed.student@example.test');
  await secretField(page).fill(password);
  await createButton(page).click();
  await expect(page.getByRole('heading', { name: 'Your account' })).toBeVisible();
  expect((state.calls.find((call) => call.path === 'sign-up/email')!.body as { email: string }).email).toBe('typed.student@example.test');
});

test('signed in, an invitation is one confirm card naming the institution and role, with no token field', async ({ page }) => {
  const state = await fixture(page, { user: 'synthetic-member', available: ['identity', 'password'], email: 'invited.student@example.test', previews: { 'synthetic-second': invitedPreview({ institution_name: 'Second Synthetic School', role: 'admin' }) } });
  await page.goto('/#/auth?invitation=synthetic-second');
  expect(page.url()).not.toContain('synthetic-second');
  const confirm = page.locator('.auth-confirm');
  await expect(confirm.getByRole('heading', { name: 'Add Second Synthetic School (Admin) to this account?' })).toBeVisible();
  await expect(confirm).toContainText('You are signed in as invited.student@example.test. Accepting adds this membership to that account.');
  // The account names the address, never the internal user id.
  await expect(page.locator('.account-id')).toHaveText('invited.student@example.test');
  await expect(page.locator('.auth-card')).not.toContainText('synthetic-member');
  await expect(page.locator('.auth-card input')).toHaveCount(0);
  await expect(page.locator('.auth-card form')).toHaveCount(0);
  await confirm.getByRole('button', { name: 'Add to this account', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Invitation redeemed.');
  await expect(confirm).toHaveCount(0);
  expect(state.calls.filter((call) => call.path === 'invitations/redeem').map((call) => call.body)).toEqual([{ token: 'synthetic-second' }]);
});

test('signed in as someone else, the invitation explains the mismatch with both addresses and cannot be accepted', async ({ page }) => {
  const state = await fixture(page, { user: 'synthetic-member', available: ['identity', 'password'], email: 'other.person@example.test', previews: { 'synthetic-second': invitedPreview() } });
  await page.goto('/#/auth?invitation=synthetic-second');
  const confirm = page.locator('.auth-confirm');
  await expect(confirm.getByRole('heading', { name: 'This invitation is for a different address' })).toBeVisible();
  await expect(confirm.getByRole('alert')).toHaveText('The invitation was sent to invited.student@example.test, but you are signed in as other.person@example.test. Sign out, then open the invitation link again to use the invited address.');
  await expect(confirm.getByRole('button', { name: 'Add to this account', exact: true })).toHaveCount(0);
  await expect(page.locator('.auth-card input')).toHaveCount(0);
  // "Not now" sets it aside calmly; signing out instead leads to the invited address's own screen.
  await confirm.getByRole('button', { name: 'Sign out to switch account', exact: true }).click();
  await expect(page.locator('form h2')).toHaveText('Accept your invitation');
  await expect(emailField(page)).toHaveValue('invited.student@example.test');
  expect(state.calls.some((call) => call.path === 'invitations/redeem')).toBe(false);
});

for (const size of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) test(`Vietnamese at ${size.width}px: the invitation screen reads in Vietnamese, fits and keeps 44px targets`, async ({ page }) => {
  await fixture(page, { ...guest, previews: { 'synthetic-invite': invitedPreview() } });
  await page.setViewportSize(size);
  await page.goto('/#/auth?invitation=synthetic-invite');
  await expect(page.locator('form h2')).toBeVisible();
  await vietnamese(page);
  await expect(page.locator('form h2')).toHaveText('Chấp nhận lời mời của bạn');
  await expect(page.locator('.auth-invited')).toHaveText('Bạn được mời tham gia Synthetic School với vai trò sinh viên.');
  await expect(page.locator('.auth-chip')).toHaveText('Lời mời tham gia Synthetic School');
  await expect(page.getByLabel('Email', { exact: true })).toHaveAccessibleDescription('Địa chỉ này lấy từ lời mời của bạn và không thể thay đổi tại đây.');
  await expect(page.getByText('Không phải bạn?')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Dùng lời mời khác', exact: true })).toBeVisible();
  await expect(page.locator('form').getByRole('button', { name: 'Tạo tài khoản', exact: true })).toBeEnabled();
  // The document language follows the choice, and so does the site chrome around the card.
  expect(await page.evaluate(() => document.documentElement.lang)).toBe('vi');
  // Signed out, the header shows no Sources link; its language switch marks Vietnamese as chosen.
  await expect(page.locator('header.site-header .site-lang-opt.on')).toHaveText('VI');
  expect(await page.locator('section.auth').innerText()).not.toMatch(/[–—]/);
  expect(await noOverflow(page)).toBe(true);
  expect(await smallTargets(card(page))).toEqual([]);
  const cardBox = await box(card(page));
  for (const part of [page.locator('.auth-chip'), page.locator('.auth-invited'), page.getByLabel('Email', { exact: true }), page.locator('.auth-notyou')]) {
    const rect = await box(part);
    expect(rect.x).toBeGreaterThanOrEqual(cardBox.x);
    expect(rect.x + rect.width).toBeLessThanOrEqual(cardBox.x + cardBox.width + 0.5);
  }
  await shot(page, `saas-invitation-locked-vi-${size.width}`);
});

// ---- 3: university-email sign-up.
const open = { user: null, available: ['identity', 'password', 'email'] as ('identity' | 'password' | 'email')[], registration: 'institution_domains' as const, eligible: { 'synthetic.example': 'Synthetic School' } };

test('with university-email registration, Sign in and Create account are two tabs with no duplicate call to action', async ({ page }) => {
  await fixture(page, open);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/#/auth');
  const tabs = page.getByRole('tablist', { name: 'Sign in or create an account' });
  await expect(tabs.getByRole('tab')).toHaveText(['Sign in', 'Create account']);
  await expect(tabs.getByRole('tab', { name: 'Sign in' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.auth-badge')).toHaveText('University email sign-up');
  await expect(page.locator('.auth-intro').getByRole('listitem').first()).toHaveText('Students join with their university email address. Staff join by invitation.');
  await expect(page.locator('form h2')).toHaveText('Sign in');
  // One way to each action: the tabs replace the "New to noti.school? Create account" line.
  await expect(page.getByText('New to noti.school?')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Create account', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toHaveCount(1);

  // Arrow keys move between the tabs.
  await tabs.getByRole('tab', { name: 'Sign in' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(tabs.getByRole('tab', { name: 'Create account' })).toHaveAttribute('aria-selected', 'true');
  await expect(tabs.getByRole('tab', { name: 'Create account' })).toBeFocused();
  await expect(page.locator('form h2')).toHaveText('Create account');
  await expect(page.getByText('Use your university email. We send a link to confirm it, then you join your university as a student.')).toBeVisible();
  await expect(page.getByLabel('University email', { exact: true })).toHaveAccessibleDescription('The address your university gave you. Personal addresses such as Gmail do not work here.');
  await expect(page.getByRole('button', { name: 'Create account', exact: true })).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toHaveCount(0);
  await expect(page.getByText('Already have an account?')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'I have an invitation link', exact: true })).toBeVisible();
  expect(await noOverflow(page)).toBe(true);
  await shot(page, 'saas-signup-tabs-1280');
});

test('an invitation-only server shows no tabs and keeps its invitation wording', async ({ page }) => {
  await fixture(page, { user: null, available: ['identity', 'password', 'email'], registration: 'invite_only' });
  await page.goto('/#/auth');
  await expect(page.locator('form h2')).toHaveText('Sign in');
  await expect(page.getByRole('tablist')).toHaveCount(0);
  await expect(page.locator('.auth-badge')).toHaveText('Invitation-only pilot');
  await expect(page.getByText('New to noti.school?')).toBeVisible();
});

test('a domain that is not registered gets a generic message with the way to ask for a space, and no account request', async ({ page }) => {
  const state = await fixture(page, open);
  await page.goto('/#/auth');
  await page.getByRole('tab', { name: 'Create account' }).click();
  const email = page.getByLabel('University email', { exact: true });
  await email.fill('someone@gmail.com');
  await secretField(page).fill(password);
  await createButton(page).click();
  const verdict = page.locator('.auth-verdict[data-state="not"]');
  await expect(verdict).toHaveAttribute('role', 'alert');
  await expect(verdict).toContainText('This email domain is not registered with noti.school yet.');
  await expect(verdict).toContainText('Ask your university to request a space, or use an invitation link if you have one.');
  await expect(verdict.getByRole('link', { name: 'Request a space for your university' })).toHaveAttribute('href', '#/universities');
  await expect(email).toHaveAttribute('aria-invalid', 'true');
  await expect(email).toBeFocused();
  // Eligibility was asked; the account request was never sent.
  expect(state.api).toEqual([{ method: 'POST', path: '/api/v1/registration/eligibility', body: { email: 'someone@gmail.com' }, csrf: '1' }]);
  expect(state.calls.some((call) => call.path === 'sign-up/email')).toBe(false);
  // Editing the address clears the verdict.
  await email.fill('student@synthetic.example');
  await expect(verdict).toHaveCount(0);
  await expect(email).not.toHaveAttribute('aria-invalid', 'true');
});

test('a registered university address is checked first, then signs up without an invitation and waits on "Check your inbox"', async ({ page }) => {
  const state = await fixture(page, { ...open, signUpSession: false });
  const order: string[] = [];
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (request.method() === 'POST' && (path.endsWith('/eligibility') || path.endsWith('/sign-up/email'))) order.push(path);
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/#/auth');
  await page.getByRole('tab', { name: 'Create account' }).click();
  const email = page.getByLabel('University email', { exact: true });
  await email.fill('Student.One@Synthetic.Example');
  // Leaving the field says which university the address belongs to.
  await secretField(page).focus();
  await expect(page.locator('.auth-verdict[data-state="eligible"]')).toHaveText('You will join Synthetic School as a student.');
  await secretField(page).fill(password);
  await createButton(page).click();

  await expect(page.getByRole('heading', { name: 'Check your inbox' })).toBeVisible();
  await expect(page.getByText('We sent a confirmation link to student.one@synthetic.example. Open it to finish creating your account.')).toBeVisible();
  await expect(page.getByText('After you confirm, you join Synthetic School as a student.')).toBeVisible();
  await expect(page.locator('.auth-card form')).toHaveCount(0);
  expect(order).toEqual(['/api/v1/registration/eligibility', '/api/auth/sign-up/email']);
  const signUp = state.calls.find((call) => call.path === 'sign-up/email')!;
  expect(signUp.invitation).toBeUndefined();
  expect((signUp.body as { email: string }).email).toBe('student.one@synthetic.example');
  expect(await noOverflow(page)).toBe(true);
  await shot(page, 'saas-check-inbox-1280');

  await page.getByRole('button', { name: 'Send the link again', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('If that address can receive it, a new link is on its way.');
  expect(state.calls.filter((call) => call.path === 'send-verification-email').map((call) => (call.body as { email: string }).email)).toEqual(['student.one@synthetic.example']);
  // "Already confirmed? Sign in" carries the address over.
  await page.locator('.auth-switch').getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.locator('form h2')).toHaveText('Sign in');
  await expect(emailField(page)).toHaveValue('student.one@synthetic.example');
  expect(await stored(page)).not.toContain(password);
});

for (const size of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) test(`Vietnamese at ${size.width}px: tabs, university-email sign-up and "Check your inbox" fit and read in Vietnamese`, async ({ page }) => {
  await fixture(page, { ...open, signUpSession: false });
  await page.setViewportSize(size);
  await page.goto('/#/auth');
  await expect(page.locator('form h2')).toBeVisible();
  await vietnamese(page);
  const tabs = page.getByRole('tablist', { name: 'Đăng nhập hoặc tạo tài khoản' });
  await expect(tabs.getByRole('tab')).toHaveText(['Đăng nhập', 'Tạo tài khoản']);
  await expect(page.locator('.auth-badge')).toHaveText('Đăng ký bằng email trường');
  await tabs.getByRole('tab', { name: 'Tạo tài khoản' }).click();
  const email = page.getByLabel('Email trường', { exact: true });
  await email.fill('someone@gmail.com');
  await page.getByLabel('Mật khẩu', { exact: true }).fill(password);
  await page.locator('form').getByRole('button', { name: 'Tạo tài khoản', exact: true }).click();
  await expect(page.locator('.auth-verdict[data-state="not"]')).toContainText('Tên miền email này chưa được đăng ký với noti.school.');
  await expect(page.getByRole('link', { name: 'Đăng ký không gian cho trường của bạn' })).toBeVisible();
  expect(await noOverflow(page)).toBe(true);
  expect(await smallTargets(card(page))).toEqual([]);
  await shot(page, `saas-signup-refused-vi-${size.width}`);
  await email.fill('student@synthetic.example');
  await page.locator('form').getByRole('button', { name: 'Tạo tài khoản', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Hãy kiểm tra hộp thư' })).toBeVisible();
  await expect(page.getByText('Chúng tôi đã gửi liên kết xác nhận tới student@synthetic.example.', { exact: false })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Gửi lại liên kết', exact: true })).toBeVisible();
  expect(await page.locator('section.auth').innerText()).not.toMatch(/[–—]/);
  expect(await noOverflow(page)).toBe(true);
  expect(await smallTargets(card(page))).toEqual([]);
  await shot(page, `saas-check-inbox-vi-${size.width}`);
});

// ---- 6b: alerts, account email, History, language, access copy, composer.
test('a refused sign-in is an alert tied to the fields, and typing clears it', async ({ page }) => {
  await fixture(page, { ...guest, signInStatus: 401 });
  await page.goto('/#/auth');
  await emailField(page).fill('synthetic@example.test');
  await secretField(page).fill('wrong-passphrase-1');
  await signInButton(page).click();
  const alert = page.getByRole('alert');
  await expect(alert).toHaveText('Email or password is incorrect.');
  // Nothing is left in the polite status line: a failure is announced once, as the alert.
  await expect(page.getByRole('status')).toHaveCount(0);
  for (const field of [emailField(page), secretField(page)]) {
    await expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(await field.getAttribute('aria-describedby')).toContain(await alert.getAttribute('id'));
  }
  await secretField(page).pressSequentially('x');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(secretField(page)).not.toHaveAttribute('aria-invalid', 'true');
});

test('History signed out says to sign in instead of showing an empty list', async ({ page }) => {
  await fixture(page, guest);
  const conversations: string[] = [];
  page.on('request', (request) => { if (request.url().includes('/conversations')) conversations.push(request.url()); });
  await page.goto('/#/history');
  await expect(page.getByRole('heading', { level: 1, name: 'Your conversations' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Sign in to see your conversations' })).toBeVisible();
  await expect(page.locator('.history-signed-out').getByRole('link', { name: 'Sign in', exact: true })).toHaveAttribute('href', '#/auth');
  await expect(page.getByText('No conversations yet.')).toHaveCount(0);
  expect(conversations).toEqual([]);
  // The tab regaining focus re-reads the session without flashing a loader or the empty list.
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByRole('heading', { name: 'Sign in to see your conversations' })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await noOverflow(page)).toBe(true);
});

test('the chosen language sets the document language, localises the site chrome and is remembered across tabs', async ({ page, context }) => {
  await fixture(page, guest);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  expect(await page.evaluate(() => document.documentElement.lang)).toBe('en');
  await expect(page.getByRole('link', { name: 'Skip to content' })).toHaveCount(1);
  // The interface language comes from the header switch only; the composer picker sets the answer language.
  await interfaceLanguage(page, 'vi');
  await expect.poll(() => page.evaluate(() => document.documentElement.lang)).toBe('vi');
  expect(await page.evaluate(() => localStorage.getItem('noti.language'))).toBe('vi');
  const header = page.locator('header.site-header');
  await expect(header.getByRole('navigation', { name: 'Điều hướng sản phẩm' }).getByRole('link')).toHaveText(['Sản phẩm', 'Sinh viên', 'Trường đại học', 'Bảng giá']);
  await expect(header.getByRole('navigation', { name: 'Điều hướng chính' }).getByRole('link')).toHaveText(['Đăng nhập']);
  await expect(page.getByRole('link', { name: 'Chuyển đến nội dung chính' })).toHaveCount(1);
  await expect(page.locator('.promise')).toHaveText(/Câu hỏi về trường của bạn,\s*được trả lời kèm nguồn\./);
  await expect(page.locator('.suggestions > span')).toHaveText('Bắt đầu bằng một câu hỏi');
  const footer = page.locator('footer.site-footer');
  await expect(footer).toContainText('Không trực thuộc trường đại học nào.');
  await expect(footer.getByRole('link', { name: 'Đăng ký không gian', exact: true })).toHaveAttribute('href', '#/universities');
  expect(await noOverflow(page)).toBe(true);
  await page.goto('/#/history');
  await expect(page.getByRole('heading', { level: 1, name: 'Cuộc trò chuyện của bạn' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Đăng nhập để xem các cuộc trò chuyện của bạn' })).toBeVisible();

  // A second tab has no tab-local state: the remembered choice applies there too.
  const second = await context.newPage();
  await fixture(second, guest);
  await second.goto('/#/auth');
  await expect(second.getByRole('heading', { level: 1, name: 'Chào mừng đến với noti.school' })).toBeVisible();
  expect(await second.evaluate(() => document.documentElement.lang)).toBe('vi');
  await second.close();
});

test.describe('a browser set to Vietnamese', () => {
  test.use({ locale: 'vi-VN' });
  test('starts in Vietnamese with nothing saved', async ({ page }) => {
    await fixture(page, guest);
    await page.goto('/#/auth');
    await expect(page.getByRole('heading', { level: 1, name: 'Chào mừng đến với noti.school' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.lang)).toBe('vi');
    expect(await page.evaluate(() => localStorage.getItem('noti.language'))).toBeNull();
  });
});

test('public access copy follows the registration mode and names only available sign-in methods', async ({ page }) => {
  const state = await fixture(page, { user: null, available: ['identity', 'password'], registration: 'invite_only' });
  await page.goto('/#/pricing');
  const pricing = page.locator('[data-site-page="pricing"]');
  await expect(pricing).toContainText('noti.school is in an invitation-only pilot.');
  await expect(pricing.locator('dl > div').first()).toContainText('By invitation. Sign in with your email and password.');
  await expect(pricing.getByRole('heading', { name: 'Already invited?' })).toBeVisible();
  // Google is not configured, so no public page offers it.
  for (const route of ['pricing', 'help', 'changelog', 'terms', '']) {
    await page.goto(`/#/${route}`);
    await expect(page.locator('[data-site-page]')).toBeVisible();
    await expect(page.locator('main'), route || 'home').not.toContainText(/Google/);
  }
  await page.goto('/#/help');
  const join = page.locator('[data-site-page="help"] details').filter({ hasText: 'How do I join the pilot?' });
  await join.locator('summary').click();
  await expect(join.locator('p')).toHaveText('Your university decides who can join. If you have an invitation, open its link to create your account. If you do not, ask your university for an invitation. Sign in with your email and password.');

  state.registration = 'institution_domains';
  state.available = ['identity', 'password', 'email', 'passkey'];
  await page.goto('/#/pricing');
  await page.reload();
  await expect(pricing).toContainText('Students at a registered university join with their university email.');
  await expect(pricing.locator('dl > div').first()).toContainText('With a confirmed university email, or by invitation. Sign in with your email and password or a passkey.');
  await expect(pricing.getByRole('heading', { name: 'Already have an account?' })).toBeVisible();
  await page.goto('/#/help');
  await join.locator('summary').click();
  await expect(join.locator('p')).toContainText('create an account with your university email and confirm it from your inbox');
  // The home page no longer repeats the access copy; Pricing and Help above carry it.
});

test('"Answers are not enabled yet" is explained in the chosen language', async ({ page }) => {
  await fixture(page, guest);
  await page.route('**/api/v1/capabilities', (route) => {
    const on = { state: 'available', reason: 'ready' }, off = { state: 'disabled', reason: 'not_configured' };
    return route.fulfill({ json: { mode: 'disabled', answers: off, indexing: off, discovery: off, google: off, email: off, password: on, passkey: off, identity: on } });
  });
  await page.goto('/');
  const state = page.locator('.answer-state').first();
  await expect(state).toContainText('Answers are not enabled yet. noti.school is still being set up here; you can read the source documents now.');
  await expect(state.getByRole('link', { name: 'Browse sources' })).toHaveAttribute('href', '#/sources');
  await expect(page.getByRole('button', { name: 'Ask', exact: true })).toBeDisabled();
  await interfaceLanguage(page, 'vi');
  await expect(state).toContainText('Tính năng trả lời chưa được bật. noti.school vẫn đang được thiết lập tại đây; bạn có thể đọc tài liệu nguồn ngay bây giờ.');
  await expect(state.getByRole('link', { name: 'Xem thư viện tài liệu' })).toBeVisible();
});

test('the composer shows a solid 2px cyan focus ring with at least 3:1 contrast', async ({ page }) => {
  await fixture(page, guest);
  await page.goto('/');
  const composer = page.locator('form.composer');
  await page.getByRole('textbox', { name: 'Your question' }).focus();
  const ring = await composer.evaluate((element) => {
    const style = getComputedStyle(element), root = getComputedStyle(document.documentElement);
    return { style: style.outlineStyle, width: style.outlineWidth, colour: style.outlineColor, cyan: root.getPropertyValue('--cyan').trim(), page: root.getPropertyValue('--bg').trim() };
  });
  expect([ring.style, ring.width]).toEqual(['solid', '2px']);
  const channels = (value: string) => (value.startsWith('#') ? [1, 3, 5].map((at) => parseInt(value.slice(at, at + 2), 16)) : value.match(/\d+/g)!.slice(0, 3).map(Number));
  expect(channels(ring.colour)).toEqual(channels(ring.cyan));
  const luminance = (rgb: number[]) => {
    const [r, g, b] = rgb.map((value) => (value / 255 <= 0.03928 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  expect((luminance(channels(ring.page)) + 0.05) / (luminance(channels(ring.cyan)) + 0.05)).toBeGreaterThanOrEqual(3);
});

// ---- 4: request a space.
const requestForm = (page: Page) => page.locator('.site-request');
const fillRequest = async (page: Page, values: Record<string, string>) => {
  for (const [name, value] of Object.entries(values)) await requestForm(page).locator(`[name="${name}"]`).fill(value);
};

test('Universities: the request form validates, requires a contact at the claimed domain and reports the 201', async ({ page }) => {
  const state = await fixture(page, guest);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/#/universities');
  const form = requestForm(page);
  await expect(form.getByRole('heading', { name: 'Request a space for your university' })).toBeVisible();
  await expect(form).toContainText('A person at noti.school reviews every request.');
  // Empty: every required field is marked, the first takes focus, and nothing is sent.
  await form.getByRole('button', { name: 'Send request', exact: true }).click();
  await expect(form.getByRole('alert')).toHaveText('Please correct the marked fields.');
  for (const name of ['name', 'website', 'email_domain', 'contact_name', 'contact_email']) await expect(form.locator(`[name="${name}"]`)).toHaveAttribute('aria-invalid', 'true');
  await expect(form.locator('[name="name"]')).toBeFocused();
  await expect(form.locator('[name="name"]')).toHaveAccessibleDescription('Enter the university name (2 to 200 characters).');
  expect(state.api).toEqual([]);

  // A contact outside the claimed domain is refused with the reason.
  await fillRequest(page, { name: 'Synthetic University', website: 'https://synthetic.example', email_domain: 'synthetic.example', contact_name: 'Synthetic Registrar', contact_email: 'registrar@gmail.com' });
  await expect(form.locator('[name="name"]')).not.toHaveAttribute('aria-invalid', 'true');
  await form.getByRole('button', { name: 'Send request', exact: true }).click();
  const contact = form.getByLabel('Your university email', { exact: true });
  await expect(contact).toHaveAttribute('aria-invalid', 'true');
  await expect(contact).toBeFocused();
  await expect(form.getByText('Use an address at synthetic.example. We can only accept a request from someone with a mailbox at the university.')).toBeVisible();
  await expect(form.getByText('Use an address at the domain above.', { exact: false })).toBeVisible();
  expect(state.api).toEqual([]);
  await shot(page, 'saas-request-space-1280');

  await fillRequest(page, { contact_email: 'Registrar@Staff.Synthetic.Example', role_title: 'Registrar', message: 'Synthetic request.' });
  await form.getByRole('button', { name: 'Send request', exact: true }).click();
  await expect(form.getByRole('heading', { name: 'Request received' })).toBeVisible();
  await expect(form.getByRole('heading', { name: 'Request received' })).toBeFocused();
  await expect(form).toContainText('If it is approved, an administrator invitation is emailed to registrar@staff.synthetic.example.');
  expect(state.api).toEqual([{ method: 'POST', path: '/api/v1/institution-requests', csrf: '1', body: { name: 'Synthetic University', website: 'https://synthetic.example/', email_domain: 'synthetic.example', contact_name: 'Synthetic Registrar', contact_email: 'registrar@staff.synthetic.example', role_title: 'Registrar', message: 'Synthetic request.' } }]);
  expect(await noOverflow(page)).toBe(true);
});

test('Universities: a request that is already waiting, or a busy service, is said plainly and nothing claims success', async ({ page }) => {
  const state = await fixture(page, { ...guest, requestStatus: 409 });
  await page.goto('/#/universities');
  const form = requestForm(page);
  await fillRequest(page, { name: 'Synthetic University', website: 'https://synthetic.example', email_domain: 'synthetic.example', contact_name: 'Synthetic Registrar', contact_email: 'registrar@synthetic.example' });
  await form.getByRole('button', { name: 'Send request', exact: true }).click();
  await expect(form.getByRole('alert')).toHaveText('A request for this university domain, or from this address, is already waiting for review.');
  state.requestStatus = 429;
  await form.getByRole('button', { name: 'Send request', exact: true }).click();
  await expect(form.getByRole('alert')).toHaveText('Too many attempts. Please wait a minute and try again.');
  await expect(form.getByRole('heading', { name: 'Request received' })).toHaveCount(0);
  // What was typed is still there to send again.
  await expect(form.locator('[name="contact_email"]')).toHaveValue('registrar@synthetic.example');
});

test('Universities in Vietnamese at 390px: the form reads in Vietnamese, fits and keeps 44px targets', async ({ page }) => {
  await fixture(page, guest);
  await page.addInitScript(() => localStorage.setItem('noti.language', 'vi'));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/universities');
  const form = requestForm(page);
  await expect(form).toHaveAttribute('lang', 'vi');
  await expect(form.getByRole('heading', { name: 'Đăng ký không gian cho trường của bạn' })).toBeVisible();
  for (const name of ['Tên trường', 'Trang web chính thức', 'Tên miền email của trường', 'Họ tên của bạn', 'Email trường của bạn']) await expect(form.getByLabel(name, { exact: true })).toBeVisible();
  await fillRequest(page, { name: 'Trường Đại học Ví Dụ', website: 'https://vidu.example', email_domain: 'gmail.com', contact_name: 'Nguyễn Văn A', contact_email: 'a@gmail.com' });
  await form.getByRole('button', { name: 'Gửi yêu cầu', exact: true }).click();
  await expect(form.getByText('Không thể dùng dịch vụ email công cộng như Gmail làm tên miền của trường.')).toBeVisible();
  await fillRequest(page, { email_domain: 'vidu.example' });
  await form.getByRole('button', { name: 'Gửi yêu cầu', exact: true }).click();
  await expect(form.getByText('Hãy dùng địa chỉ thuộc vidu.example. Chúng tôi chỉ nhận yêu cầu từ người có hộp thư của trường.')).toBeVisible();
  expect(await noOverflow(page)).toBe(true);
  expect(await smallTargets(form)).toEqual([]);
  expect(await form.innerText()).not.toMatch(/[–—]/);
  await shot(page, 'saas-request-space-vi-390');
  await fillRequest(page, { contact_email: 'a@vidu.example' });
  await form.getByRole('button', { name: 'Gửi yêu cầu', exact: true }).click();
  await expect(form.getByRole('heading', { name: 'Đã nhận yêu cầu' })).toBeVisible();
  expect(await noOverflow(page)).toBe(true);
});

// ---- 5: management tabs and the operator page, against the synthetic demo server.
test.describe('synthetic demo server: administrator and operator', () => {
  let demo: Demo;
  test.beforeEach(async ({ page }) => {
    demo = await startDemo();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 1280, height: 900 });
  });
  test.afterEach(() => { demo?.stop(); });
  const tab = (page: Page, name: string) => page.getByRole('tablist', { name: 'Manage this institution' }).getByRole('tab', { name, exact: true });
  const row = (page: Page, text: string) => page.locator('.people-row').filter({ hasText: text });

  test('Members: listed with roles, a role change and a removal work, and both guards are explained', async ({ page }) => {
    await page.goto(`${demo.site}/#/admin`);
    await expect(page.getByRole('tablist', { name: 'Manage this institution' }).getByRole('tab')).toHaveText(['Documents', 'Members', 'Invitations', 'Email domains', 'Usage and feedback']);
    // Documents is the first tab, with what needs review beside the document list; budget and feedback have their own tab.
    await expect(tab(page, 'Documents')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('heading', { name: /^Needs review/ })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Monthly AI budget' })).toBeHidden();
    await tab(page, 'Usage and feedback').click();
    await expect(page.getByRole('heading', { name: 'Monthly AI budget' })).toBeVisible();
    await tab(page, 'Documents').click();
    await tab(page, 'Documents').focus();
    await page.keyboard.press('ArrowRight');
    await expect(tab(page, 'Members')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('heading', { name: 'Monthly AI budget' })).toBeHidden();
    const list = page.getByRole('list', { name: 'Members' });
    await expect(list.locator('.people-row')).toHaveCount(3);
    // Your own row cannot be changed, and says why.
    const self = row(page, 'Demo Student (synthetic)');
    await expect(self).toContainText('You');
    await expect(self).toContainText('demo.student@example.edu');
    await expect(self).toContainText('You cannot change your own role or remove yourself. Ask another admin.');
    await expect(self.getByRole('button', { name: 'Remove Demo Student (synthetic)' })).toBeDisabled();
    await expect(self.getByRole('combobox')).toBeDisabled();

    const lan = row(page, 'Lan Nguyen (synthetic)');
    await choose(lan.getByRole('combobox', { name: 'Role for Lan Nguyen (synthetic)' }), 'Admin');
    await expect(page.getByRole('status').filter({ hasText: 'Role updated.' })).toBeVisible();
    await expect(lan.getByRole('combobox')).toContainText('Admin');
    // Removal asks first.
    const minh = row(page, 'Minh Tran (synthetic)');
    await minh.getByRole('button', { name: 'Remove Minh Tran (synthetic)' }).click();
    await expect(minh.getByText('Remove Minh Tran (synthetic) from this institution? They lose access at once, and an invitation cannot restore it.')).toBeVisible();
    await minh.getByRole('button', { name: 'Remove member', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Member removed.' })).toBeVisible();
    await expect(minh).toContainText('Removed');
    await expect(minh.getByRole('button')).toHaveCount(0);
    expect(await noOverflow(page)).toBe(true);
    await shot(page, 'saas-admin-members-1280');
  });

  test('Members: a change the server refuses is explained as a guard, as an alert', async ({ page }) => {
    await page.route('**/api/v1/institutions/*/members/*', (route) => route.fulfill({ status: 409, json: { error: { code: 'conflict', message: 'Synthetic guard', request_id: fixtureInstitution, retryable: false } } }));
    await page.goto(`${demo.site}/#/admin`);
    await tab(page, 'Members').click();
    await choose(row(page, 'Lan Nguyen (synthetic)').getByRole('combobox'), 'Admin');
    await expect(page.getByRole('alert')).toHaveText('That change was refused. An institution always keeps at least one admin, and you cannot change your own access.');
    await expect(page.getByRole('alert')).not.toContainText('Synthetic guard');
  });

  test('Invitations: invite by email, hand over the link once when mail is off, then revoke; the link opens the locked screen', async ({ page }) => {
    await page.goto(`${demo.site}/#/admin`);
    await tab(page, 'Invitations').click();
    const section = page.locator('section.people').filter({ has: page.getByRole('heading', { name: 'Invitations' }) });
    await expect(page.getByRole('list', { name: 'Invitations' }).locator('.people-row')).toHaveCount(2);
    await expect(row(page, 'new.student@example.edu')).toContainText('Pending');
    await expect(row(page, 'Address no longer stored')).toContainText('Expired');
    // An address that is not one is refused on the field.
    await section.getByLabel('Email address', { exact: true }).fill('not-an-address');
    await section.getByRole('button', { name: 'Send invitation', exact: true }).click();
    await expect(section.getByLabel('Email address', { exact: true })).toHaveAttribute('aria-invalid', 'true');
    await expect(section.getByText('Enter a complete email address, such as name@example.edu.')).toBeVisible();

    await section.getByLabel('Email address', { exact: true }).fill('Fresh.Admin@Example.edu');
    await choose(section.getByRole('combobox', { name: 'Role', exact: true }), 'Admin');
    await section.getByRole('button', { name: 'Send invitation', exact: true }).click();
    // The demo has no mail: the outcome says so and shows the link once.
    const issued = section.locator('.people-issued');
    await expect(issued).toHaveAttribute('data-emailed', 'false');
    await expect(issued.getByRole('alert')).toHaveText('The email could not be sent. Copy the link below and give it to fresh.admin@example.edu yourself.');
    await expect(issued).toContainText('This link is shown only once.');
    const linkField = issued.getByLabel('Invitation link', { exact: true });
    const link = await linkField.inputValue();
    expect(link).toMatch(/#\/auth\?invitation=demo-invite-[0-9a-f]+$/);
    await expect(issued.getByRole('button', { name: 'Copy link' })).toBeVisible();
    await expect(row(page, 'fresh.admin@example.edu')).toContainText('Admin');
    await expect(row(page, 'fresh.admin@example.edu')).toContainText('Pending');
    await shot(page, 'saas-admin-invitation-link-1280');
    // Dismissed, the link is gone from the page; the list never carried it.
    await issued.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(issued).toHaveCount(0);
    expect(await page.locator('main').innerHTML()).not.toContain(link.split('invitation=')[1]!);
    expect(await stored(page)).not.toContain(link.split('invitation=')[1]!);

    // Resend makes a new link and the old one stops working.
    await row(page, 'fresh.admin@example.edu').getByRole('button', { name: 'Resend invitation to fresh.admin@example.edu' }).click();
    await expect(section.locator('.people-issued').getByRole('alert')).toContainText('A new link was made, but the email could not be sent.');
    const fresh = await section.locator('.people-issued').getByLabel('Invitation link', { exact: true }).inputValue();
    expect(fresh).not.toBe(link);
    expect((await demo.call('POST', '/api/v1/invitations/preview', { token: link.split('invitation=')[1] })).status).toBe(404);

    // Revoke asks first, then the row says Revoked and offers nothing more.
    const seeded = row(page, 'new.student@example.edu');
    await seeded.getByRole('button', { name: 'Revoke invitation to new.student@example.edu' }).click();
    await seeded.getByRole('button', { name: 'Revoke invitation', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Invitation revoked.' })).toBeVisible();
    await expect(page.getByRole('list', { name: 'Invitations' }).locator('.people-row').filter({ hasText: 'Revoked' })).toHaveCount(1);

    // The invitee opens the link signed out: the address is locked and only a password is asked.
    expect((await demo.call('POST', '/api/auth/sign-out', {})).status).toBe(200);
    await page.goto(fresh);
    await expect(page.locator('form h2')).toHaveText('Accept your invitation');
    await expect(page.locator('.auth-invited')).toHaveText('You’re invited to Example University as an admin.');
    await expect(emailField(page)).toHaveValue('fresh.admin@example.edu');
    await expect(emailField(page)).toHaveAttribute('readonly', '');
    await secretField(page).fill(password);
    await createButton(page).click();
    await expect(page.getByRole('heading', { name: 'Your account' })).toBeVisible();
    await expect(page.locator('.account-id')).toHaveText('fresh.admin@example.edu');
    const membership = page.getByRole('list', { name: 'Institution memberships' }).getByRole('listitem').filter({ hasText: 'Example University' });
    await expect(membership).toContainText('Admin');
    // An administrator reaches the console from their account; a used link no longer works.
    await expect(membership.getByRole('link', { name: 'Manage Example University' })).toHaveAttribute('href', '#/admin');
    expect((await demo.call('POST', '/api/v1/invitations/preview', { token: fresh.split('invitation=')[1] })).status).toBe(404);
  });

  test('Email domains: verified and waiting states are named, a domain is added and removed, and conflicts are explained', async ({ page }) => {
    await page.goto(`${demo.site}/#/admin`);
    await tab(page, 'Email domains').click();
    const section = page.locator('section.people').filter({ has: page.getByRole('heading', { name: 'Email domains' }) });
    await expect(section).toContainText('Students with a confirmed address at one of these domains can create an account and join this institution as students. Admins are never added by domain; invite them instead.');
    // The demo is invitation-only by default, and the tab says what that means for domains.
    await expect(section).toContainText('Sign-up with a university email is switched off on this site right now.');
    await expect(row(page, '@example.edu').first()).toContainText('Verified');
    const waiting = row(page, '@alumni.example.edu');
    await expect(waiting).toContainText('Waiting for noti.school to verify');
    await expect(waiting).toContainText('Until a domain is verified, people with an address there cannot sign up on their own.');

    const field = section.getByLabel('Email domain', { exact: true });
    await field.fill('https://example.edu/path');
    await section.getByRole('button', { name: 'Add domain', exact: true }).click();
    await expect(section.getByRole('alert')).toHaveText('Enter a domain such as example.edu, without @, https:// or a path.');
    await expect(field).toHaveAttribute('aria-invalid', 'true');
    await field.fill('gmail.com');
    await section.getByRole('button', { name: 'Add domain', exact: true }).click();
    await expect(section.getByRole('alert')).toHaveText('Public email services such as Gmail cannot be used as a university domain.');
    await field.fill('tech.example.edu');
    await section.getByRole('button', { name: 'Add domain', exact: true }).click();
    await expect(section.getByRole('alert')).toHaveText('Another institution already uses this domain. Contact noti.school if that is a mistake.');
    await field.fill('@Students.Example.edu');
    await section.getByRole('button', { name: 'Add domain', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Domain added. It admits sign-ups once noti.school has verified it.' })).toBeVisible();
    const added = row(page, '@students.example.edu');
    await expect(added).toContainText('Waiting for noti.school to verify');
    await shot(page, 'saas-admin-email-domains-1280');
    await added.getByRole('button', { name: 'Remove domain students.example.edu' }).click();
    await expect(added.getByText('Remove students.example.edu? New people with this address can no longer sign up on their own. Current members keep their access.')).toBeVisible();
    await added.getByRole('button', { name: 'Remove domain', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Domain removed.' })).toBeVisible();
    await expect(row(page, '@students.example.edu')).toHaveCount(0);
    expect(await noOverflow(page)).toBe(true);
  });

  test('Vietnamese at 390px: the management tabs read in Vietnamese, fit and keep 44px targets', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('noti.language', 'vi'));
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${demo.site}/#/admin`);
    const tabs = page.getByRole('tablist', { name: 'Quản lý trường này' });
    await expect(tabs.getByRole('tab')).toHaveText(['Tài liệu', 'Thành viên', 'Lời mời', 'Tên miền email', 'Mức dùng và góp ý']);
    expect(await noOverflow(page)).toBe(true);
    for (const [name, text] of [['Thành viên', 'Bạn không thể tự đổi vai trò hay tự gỡ mình.'], ['Lời mời', 'Mời một người qua email.'], ['Tên miền email', 'Đang chờ noti.school xác minh']] as const) {
      await tabs.getByRole('tab', { name, exact: true }).click();
      const panel = page.locator('section.people');
      await expect(panel).toContainText(text);
      await expect(panel).toHaveAttribute('lang', 'vi');
      expect(await noOverflow(page), name).toBe(true);
      expect(await smallTargets(panel), name).toEqual([]);
      expect(await panel.innerText()).not.toMatch(/[–—]/);
    }
    expect(await smallTargets(tabs)).toEqual([]);
    await tabs.getByRole('tab', { name: 'Lời mời', exact: true }).click();
    const section = page.locator('section.people');
    await section.getByLabel('Địa chỉ email', { exact: true }).fill('moi@example.edu');
    await section.getByRole('button', { name: 'Gửi lời mời', exact: true }).click();
    await expect(section.locator('.people-issued')).toContainText('Chưa gửi được email. Hãy sao chép liên kết bên dưới và tự chuyển cho moi@example.edu.');
    expect(await noOverflow(page)).toBe(true);
    expect(await smallTargets(section.locator('.people-issued'))).toEqual([]);
    await shot(page, 'saas-admin-invitations-vi-390');
  });

  test('Operator: a pending request is approved with an edited short name, another is rejected, and a claimed domain is verified', async ({ page }) => {
    expect((await demo.call('POST', '/api/v1/institution-requests', { name: 'Second Synthetic College', website: 'https://second.example', email_domain: 'second.example', contact_name: 'Second Registrar', contact_email: 'registrar@second.example' })).status).toBe(201);
    // The account page offers the console to operators.
    await page.goto(`${demo.site}/#/auth`);
    await page.getByRole('link', { name: 'Operator console', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Platform operator' })).toBeVisible();
    await expect(page).toHaveTitle(/Platform operator/);
    const requests = page.getByRole('list', { name: 'Institution requests' });
    await expect(requests.locator('.operator-request')).toHaveCount(2);
    const poly = requests.locator('.operator-request').filter({ hasText: 'Synthetic Polytechnic (demo request)' });
    await expect(poly).toContainText('@polytechnic.example');
    await expect(poly).toContainText('Registrar Demo, Registrar · registrar@polytechnic.example');
    await expect(poly.getByRole('link', { name: 'https://polytechnic.example/' })).toHaveAttribute('rel', /noopener/);
    // The short name is suggested from the domain and can be edited; a bad one is refused on the field.
    const slug = poly.getByLabel('Short name for the institution (slug)', { exact: true });
    await expect(slug).toHaveValue('polytechnic');
    await slug.fill('Not A Slug');
    await poly.getByRole('button', { name: 'Approve Synthetic Polytechnic (demo request)' }).click();
    await expect(poly.getByRole('alert')).toHaveText('Use 1 to 40 lowercase letters, digits or hyphens, starting and ending with a letter or digit.');
    await expect(slug).toHaveAttribute('aria-invalid', 'true');
    await shot(page, 'saas-operator-1280');
    await slug.fill('synthetic-poly');
    await poly.getByLabel('Reason (optional, kept with the decision)', { exact: true }).fill('Checked by hand.');
    await poly.getByRole('button', { name: 'Approve Synthetic Polytechnic (demo request)' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Approved. The institution now exists and an administrator invitation is issued to registrar@polytechnic.example.' })).toBeVisible();
    await expect(requests.locator('.operator-request')).toHaveCount(1);
    // M2: the approval reports its admin invitation once, above the list; with mail off the link is the way.
    const issued = page.getByRole('group', { name: 'Administrator invitation for Synthetic Polytechnic (demo request)' });
    await expect(issued.getByRole('alert')).toHaveText('The administrator invitation for Synthetic Polytechnic (demo request) could not be emailed. Copy the link below and send it to the contact yourself.');
    await expect(issued.getByRole('textbox', { name: 'Invitation link', exact: true })).toHaveValue(/#\/auth\?invitation=demo-invite-/);
    await issued.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(issued).toHaveCount(0);
    const institutions = (await demo.call('GET', '/api/v1/institutions')).json as { items: { slug: string; name: string }[] };
    expect(institutions.items.some((item) => item.slug === 'synthetic-poly' && item.name === 'Synthetic Polytechnic (demo request)')).toBe(true);

    // Reject asks first. Enter in the reason field never approves (code review 16 Dec 2026, M1),
    // neither before Reject is pressed nor while its confirmation is open.
    const second = requests.locator('.operator-request').filter({ hasText: 'Second Synthetic College' });
    const reason = second.getByLabel('Reason (optional, kept with the decision)', { exact: true });
    await reason.fill('Not a real university');
    await reason.press('Enter');
    await second.getByRole('button', { name: 'Reject Second Synthetic College' }).click();
    await reason.press('Enter');
    // Still pending: its decision buttons remain and the server still lists it as pending.
    await expect(second.getByRole('button', { name: 'Approve Second Synthetic College' })).toBeVisible();
    const pending = (await demo.call('GET', '/api/v1/operator/institution-requests?status=pending')).json as { items: { name: string }[] };
    expect(pending.items.map((item) => item.name)).toContain('Second Synthetic College');
    await expect(second.getByText('Reject the request from Second Synthetic College?')).toBeVisible();
    await second.getByRole('button', { name: 'Reject request', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Request rejected.' })).toBeVisible();
    await expect(requests).toContainText('No requests here.');
    // Decided requests stay readable under their status.
    await choose(page.getByRole('combobox', { name: 'Show', exact: true }), 'Approved');
    await expect(requests.locator('.operator-request')).toContainText('Checked by hand.');
    // M2: no decision buttons on a decided request, only the reissue of a lost first admin invitation.
    const approved = requests.locator('.operator-request');
    await expect(approved.getByRole('button')).toHaveCount(1);
    await approved.getByRole('button', { name: 'Send the administrator invitation for Synthetic Polytechnic (demo request) again' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'A new administrator invitation was issued.' })).toBeVisible();
    await expect(issued.getByRole('alert')).toHaveText('The administrator invitation for Synthetic Polytechnic (demo request) could not be emailed. Copy the link below and send it to the contact yourself.');
    await expect(issued.getByRole('textbox', { name: 'Invitation link', exact: true })).toHaveValue(/#\/auth\?invitation=demo-invite-/);
    await issued.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(issued).toHaveCount(0);

    // Unverified domains name the institution that claimed them.
    const domains = page.getByRole('list', { name: 'Domains waiting for verification' });
    const alumni = domains.locator('.people-row').filter({ hasText: '@alumni.example.edu' });
    await expect(alumni).toContainText('Claimed by Example University');
    await alumni.getByRole('button', { name: 'Verify alumni.example.edu' }).click();
    await expect(alumni.getByText('Verify alumni.example.edu for Example University? Anyone with an address at this domain can then join as a student.')).toBeVisible();
    await alumni.getByRole('button', { name: 'Verify domain', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Domain verified.' })).toBeVisible();
    await expect(domains).toContainText('No domains are waiting.');
    expect(await noOverflow(page)).toBe(true);
  });

  test('Operator in Vietnamese at 390px fits and keeps 44px targets', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('noti.language', 'vi'));
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${demo.site}/#/operator`);
    await expect(page.getByRole('heading', { level: 1, name: 'Điều hành nền tảng' })).toBeVisible();
    const operator = page.locator('.operator-page');
    await expect(operator).toContainText('Yêu cầu từ các trường');
    await expect(operator.locator('.operator-request')).toContainText('Tên ngắn của trường (slug)');
    await expect(operator).toContainText('Do Example University đăng ký');
    expect(await noOverflow(page)).toBe(true);
    expect(await smallTargets(operator)).toEqual([]);
    expect(await operator.innerText()).not.toMatch(/[–—]/);
    await shot(page, 'saas-operator-vi-390');
  });

  test('the sources aside is not a live region; one short line announces its sources', async ({ page }) => {
    await page.goto(`${demo.site}/`);
    await page.getByRole('textbox', { name: 'Your question' }).fill('How do I get an official transcript?');
    await page.getByRole('button', { name: 'Ask', exact: true }).click();
    const aside = page.locator('aside').filter({ has: page.getByRole('heading', { name: 'Supporting sources' }) });
    await expect(aside.locator('.source-citation').first()).toBeVisible();
    expect(await aside.getAttribute('aria-live')).toBeNull();
    await expect(aside.getByRole('status')).toHaveCount(1);
    await expect(aside.getByRole('status')).toHaveText('1 supporting source');
  });
});

test.describe('synthetic demo server with university-email registration', () => {
  let demo: Demo;
  test.beforeEach(async ({ page }) => {
    demo = await startDemo({ registration: 'institution_domains' });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    expect((await demo.call('POST', '/api/auth/sign-out', {})).status).toBe(200);
  });
  test.afterEach(() => { demo?.stop(); });

  test('a student signs up with a university address, confirms from the emailed link and joins as a student', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${demo.site}/#/auth`);
    await page.getByRole('tab', { name: 'Create account' }).click();
    await page.getByLabel('University email', { exact: true }).fill('student.one@example.edu');
    await secretField(page).fill(password);
    await createButton(page).click();
    await expect(page.getByRole('heading', { name: 'Check your inbox' })).toBeVisible();
    await expect(page.getByText('After you confirm, you join Example University as a student.')).toBeVisible();
    // Not signed in until the address is confirmed.
    expect((await demo.call('GET', '/api/v1/me')).status).toBe(401);
    const outbox = (await demo.call('GET', '/api/demo/outbox')).json as { items: { to: string; kind: string; link: string }[] };
    expect(outbox.items.map((item) => [item.to, item.kind])).toEqual([['student.one@example.edu', 'verification']]);
    // The emailed link confirms the address and returns to the account page, with the navigation in place.
    await page.goto(outbox.items[0]!.link);
    await expect(page).toHaveURL(/#\/auth$/);
    await expect(page.locator('form h2')).toHaveText('Sign in');
    await expect(page.locator('header.site-header').getByRole('link', { name: 'Universities', exact: true })).toBeVisible();
    await emailField(page).fill('student.one@example.edu');
    await secretField(page).fill(password);
    await signInButton(page).click();
    await expect(page.getByRole('heading', { name: 'Your account' })).toBeVisible();
    await expect(page.locator('.account-id')).toHaveText('student.one@example.edu');
    const membership = page.getByRole('list', { name: 'Institution memberships' }).getByRole('listitem');
    await expect(membership).toHaveCount(1);
    await expect(membership).toContainText('Example University');
    // A domain never makes an administrator or an operator.
    await expect(membership).toContainText('Student');
    await expect(membership.getByRole('link')).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Operator console' })).toHaveCount(0);
    await page.goto(`${demo.site}/#/operator`);
    await expect(page.getByRole('heading', { name: 'Operators only' })).toBeVisible();
  });

  test('with mail on, an invitation is reported as emailed and the Email domains tab drops its "switched off" note', async ({ page }) => {
    expect((await demo.call('POST', '/api/auth/sign-in/email', { email: 'demo.student@example.edu', password })).status).toBe(200);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`${demo.site}/#/admin`);
    const tabs = page.getByRole('tablist', { name: 'Manage this institution' });
    await tabs.getByRole('tab', { name: 'Invitations', exact: true }).click();
    const section = page.locator('section.people');
    await section.getByLabel('Email address', { exact: true }).fill('staff.member@example.edu');
    await section.getByRole('button', { name: 'Send invitation', exact: true }).click();
    const issued = section.locator('.people-issued');
    await expect(issued).toHaveAttribute('data-emailed', 'true');
    await expect(issued.getByRole('status').first()).toHaveText('Invitation emailed to staff.member@example.edu.');
    await expect(issued.getByRole('alert')).toHaveCount(0);
    await tabs.getByRole('tab', { name: 'Email domains', exact: true }).click();
    await expect(page.locator('section.people')).toContainText('Students with a confirmed address');
    await expect(page.locator('section.people')).not.toContainText('switched off');
  });
});

// ---- Gates: who may see the management and operator pages.
test('students and signed-out visitors get no management tabs and no operator data', async ({ page }) => {
  const state = await fixture(page, { user: 'synthetic-student', available: ['identity', 'password'], email: 'student@example.test', operator: false, memberships: [{ institution_id: fixtureInstitution, role: 'student' }] });
  const operatorCalls: string[] = [];
  page.on('request', (request) => { if (/\/(operator|members|invitations|email-domains)(\/|\?|$)/.test(new URL(request.url()).pathname)) operatorCalls.push(request.url()); });
  await page.goto('/#/admin');
  await expect(page.getByRole('heading', { name: 'Admins only' })).toBeVisible();
  await expect(page.getByRole('tablist')).toHaveCount(0);
  await page.goto('/#/operator');
  await expect(page.getByRole('heading', { name: 'Operators only' })).toBeVisible();
  await expect(page.getByText('Your account is not a platform operator.')).toBeVisible();
  await page.goto('/#/auth');
  await expect(page.getByRole('heading', { name: 'Your account' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Operator console' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: /^Manage / })).toHaveCount(0);
  state.user = null;
  await page.goto('/#/operator');
  await page.reload();
  await expect(page.getByText('Sign in with an operator account to review requests.')).toBeVisible();
  expect(operatorCalls).toEqual([]);
});
