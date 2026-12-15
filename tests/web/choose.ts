import type { Locator, Page } from '../../apps/web/node_modules/@playwright/test/index.mjs';

// The clay select is a combobox with a listbox popup, not a native <select>.
export async function choose(control: Locator, option: string) {
  await control.click();
  await control.page().getByRole('option', { name: option, exact: true }).click();
}

// The interface language comes only from the header switch (council, 15 Dec 2026); the composer's
// answer-language picker no longer changes labels. On a phone the switch sits in the site menu.
export async function interfaceLanguage(page: Page, lang: 'en' | 'vi') {
  const name = lang === 'vi' ? 'Chuyển sang tiếng Việt' : 'Switch to English';
  const bar = page.getByRole('button', { name, exact: true });
  if (await bar.isVisible()) return bar.click();
  await page.getByRole('button', { name: /^(Open navigation|Mở menu điều hướng)$/ }).click();
  await page.getByRole('button', { name: lang === 'vi' ? 'Tiếng Việt' : 'English', exact: true }).click();
}
