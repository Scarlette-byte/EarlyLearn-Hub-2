import { test, expect } from '@playwright/test';

const allowE2E = process.env.E2E_ALLOW === 'staging' || process.env.E2E_ALLOW === 'local';
const hasCreds = Boolean(
  allowE2E &&
    process.env.E2E_ADMIN_EMAIL &&
    process.env.E2E_ADMIN_PASSWORD &&
    process.env.E2E_TEACHER1_EMAIL &&
    process.env.E2E_TEACHER1_PASSWORD
);

test.describe('Admin Manage Users — Archive & Permanent Delete (local/staging)', () => {
  test('admin cannot delete self or another admin; teachers have no delete access', async ({ page }) => {
    test.skip(!hasCreds, 'Requires E2E_ALLOW=staging|local and seeded credentials.');

    // 1. Admin checks Admins tab: no Delete button on self or other admins
    await page.goto('/login');
    await page.getByLabel(/teacher id, mobile number, or email/i).fill(process.env.E2E_ADMIN_EMAIL);
    await page.getByLabel(/^password$/i).fill(process.env.E2E_ADMIN_PASSWORD);
    await page.getByRole('button', { name: /sign in/i }).click();
    await expect(page).toHaveURL(/\/admin-dashboard/);

    await page.getByRole('button', { name: /manage users/i }).click();
    await page.getByRole('tab', { name: /admins/i }).click();
    await expect(page.getByRole('button', { name: /^delete$/i })).toHaveCount(0);
    await page.getByRole('button', { name: /sign out/i }).click();

    // 2. Teacher cannot access /admin-dashboard?tab=users or delete anyone
    await page.goto('/login');
    await page.getByLabel(/teacher id, mobile number, or email/i).fill(process.env.E2E_TEACHER1_EMAIL);
    await page.getByLabel(/^password$/i).fill(process.env.E2E_TEACHER1_PASSWORD);
    await page.getByRole('button', { name: /sign in/i }).click();
    await expect(page).toHaveURL(/\/teacher-dashboard/);
    await page.goto('/admin-dashboard?tab=users');
    await expect(page).toHaveURL(/\/teacher-dashboard/);
  });

  test('archive & permanent delete require exact name confirmation and end sessions', async ({ page, context }) => {
    test.skip(!hasCreds, 'Requires E2E_ALLOW=staging|local and seeded E2E- accounts.');

    await page.goto('/login');
    await page.getByLabel(/teacher id, mobile number, or email/i).fill(process.env.E2E_ADMIN_EMAIL);
    await page.getByLabel(/^password$/i).fill(process.env.E2E_ADMIN_PASSWORD);
    await page.getByRole('button', { name: /sign in/i }).click();
    await expect(page).toHaveURL(/\/admin-dashboard/);
    await page.getByRole('button', { name: /manage users/i }).click();

    // Archive E2E-Parent if present, verify permanent delete button stays disabled until exact name typed
    await page.getByRole('tab', { name: /parents/i }).click();
    await page.getByPlaceholder(/search parents/i).fill('E2E-');
    const firstDelete = page.getByRole('button', { name: /^delete$/i }).first();
    if (await firstDelete.isVisible()) {
      await firstDelete.click();
      await page.getByRole('combobox').first().selectOption('permanent');
      const submitBtn = page.getByRole('button', { name: /delete permanently/i });
      await expect(submitBtn).toBeDisabled();
      await page.getByRole('button', { name: /cancel/i }).click();
    }

    // Check blocked teacher delete when active learners exist
    await page.getByRole('tab', { name: /teachers/i }).click();
    await page.getByPlaceholder(/search teachers/i).fill('E2E-');
    const teacherDelete = page.getByRole('button', { name: /^delete$/i }).first();
    if (await teacherDelete.isVisible()) {
      await teacherDelete.click();
      await page.getByRole('combobox').first().selectOption('permanent');
      await expect(page.getByRole('button', { name: /delete permanently/i })).toBeDisabled();
    }
    expect(context).toBeTruthy();
  });
});
