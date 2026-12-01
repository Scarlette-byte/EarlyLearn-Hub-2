import { test, expect } from '@playwright/test';

const allowE2E = process.env.E2E_ALLOW === 'staging' || process.env.E2E_ALLOW === 'local';
const hasCreds = Boolean(allowE2E && process.env.E2E_ADMIN_EMAIL && process.env.E2E_ADMIN_PASSWORD);

test.describe('Manage Users Screen — Contrast, Center Resolution, Overflow Menu & Safe Reset', () => {
  test('selected tab text is visible with high contrast, Center column populated, overflow menu & safe reset work', async ({ page }) => {
    test.skip(!hasCreds, 'Requires E2E_ALLOW=staging|local and seeded admin credentials.');

    await page.goto('/login');
    await page.getByLabel(/teacher id, mobile number, or email/i).fill(process.env.E2E_ADMIN_EMAIL);
    await page.getByLabel(/^password$/i).fill(process.env.E2E_ADMIN_PASSWORD);
    await page.getByRole('button', { name: /sign in/i }).click();
    await expect(page).toHaveURL(/\/admin-dashboard/);

    await page.getByRole('button', { name: /manage users/i }).click();

    // 1. Check each segment tab renders visible, high-contrast active state
    for (const label of ['Teachers', 'Parents', 'Admins']) {
      const tab = page.getByRole('tab', { name: new RegExp(label, 'i') });
      await tab.click();
      await expect(tab).toHaveAttribute('aria-selected', 'true');
      const colors = await tab.evaluate((el) => {
        const st = window.getComputedStyle(el);
        return { bg: st.backgroundColor, color: st.color };
      });
      // Must NOT be white-on-white or transparent-on-white
      expect(colors.bg).not.toBe('rgba(0, 0, 0, 0)');
      expect(colors.bg).not.toBe('rgb(255, 255, 255)');
      expect(colors.color).toBe('rgb(255, 255, 255)');
    }

    // 2. Check Teachers tab shows Center name or "No center assigned" (never raw "-")
    await page.getByRole('tab', { name: /teachers/i }).click();
    const firstRow = page.locator('tbody tr').first();
    if (await firstRow.isVisible()) {
      const centerCellText = await firstRow.locator('td').nth(1).innerText();
      expect(centerCellText.trim()).not.toBe('-');

      // 3. Overflow menu ("···") opens and shows Reset Password -> safe flow (no password input)
      await firstRow.getByRole('button', { name: /actions for/i }).click();
      await page.getByRole('menuitem', { name: /reset password/i }).click();
      await expect(page.getByText(/reset reason/i)).toBeVisible();
      await expect(page.locator('input[type="password"]')).toHaveCount(0);
      await page.getByRole('button', { name: /cancel/i }).click();
    }
  });
});
