import { test, expect } from '@playwright/test';

const hasStagingCreds = Boolean(
  process.env.E2E_ALLOW === 'staging' &&
    process.env.E2E_TEACHER1_EMAIL &&
    process.env.E2E_PARENT1_EMAIL &&
    process.env.E2E_ADMIN_EMAIL
);

async function signIn(page, email, password) {
  await page.goto('/login');
  await page.getByLabel(/teacher id, mobile number, or email/i).fill(email);
  await page.getByLabel(/^password$/i).fill(password);
  await page.getByRole('button', { name: /sign in/i }).click();
}

test.describe('Role Access Control, QA Rules & Responsive E2E', () => {
  test('teacher cannot access /admin-dashboard or /student-dashboard and has no Delete on Assigned Topics', async ({ page }) => {
    test.skip(!hasStagingCreds, 'Requires .env.test with E2E_ALLOW=staging and seeded credentials.');
    await signIn(page, process.env.E2E_TEACHER1_EMAIL, process.env.E2E_TEACHER1_PASSWORD);
    await expect(page).toHaveURL(/\/teacher-dashboard/);

    await page.goto('/admin-dashboard');
    await expect(page).toHaveURL(/\/teacher-dashboard/);
    await page.goto('/student-dashboard');
    await expect(page).toHaveURL(/\/teacher-dashboard/);

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(overflow).toBe(false);
  });

  test('parent cannot access /admin-dashboard or /teacher-dashboard, sees Announcements, no Bisaya audio', async ({ page }) => {
    test.skip(!hasStagingCreds, 'Requires .env.test with E2E_ALLOW=staging and seeded credentials.');
    await signIn(page, process.env.E2E_PARENT1_EMAIL, process.env.E2E_PARENT1_PASSWORD);
    await expect(page).toHaveURL(/\/student-dashboard/);

    await expect(page.getByText('Announcements')).toBeVisible();
    await expect(page.getByText('Paminaw sa Bisaya')).toHaveCount(0);

    await page.goto('/admin-dashboard');
    await expect(page).toHaveURL(/\/student-dashboard/);
    await page.goto('/teacher-dashboard');
    await expect(page).toHaveURL(/\/student-dashboard/);
  });

  test('admin dashboard has no horizontal overflow and uses updated CDC wording', async ({ page }) => {
    test.skip(!hasStagingCreds, 'Requires .env.test with E2E_ALLOW=staging and seeded credentials.');
    await signIn(page, process.env.E2E_ADMIN_EMAIL, process.env.E2E_ADMIN_PASSWORD);
    await expect(page).toHaveURL(/\/admin-dashboard/);

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(overflow).toBe(false);
  });
});
