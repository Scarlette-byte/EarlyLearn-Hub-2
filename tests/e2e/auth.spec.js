import { test, expect } from '@playwright/test';

const hasStagingCreds = Boolean(
  process.env.E2E_ALLOW === 'staging' &&
    process.env.E2E_ADMIN_EMAIL &&
    process.env.E2E_ADMIN_PASSWORD
);

test.describe('Auth & Protected Route E2E', () => {
  test('unauthenticated visitor on / or protected routes redirects to /login with no pageerror', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message));

    for (const route of ['/', '/admin-dashboard', '/teacher-dashboard', '/student-dashboard']) {
      await page.goto(route);
      await expect(page).toHaveURL(/\/login$/);
    }
    await expect(page.getByRole('heading', { name: /sign in/i })).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('wrong password shows accessible error alert', async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel(/teacher id, mobile number, or email/i).fill('nonexistent@earlylearn.test');
    await page.getByLabel(/^password$/i).fill('WrongPassword!123');
    await page.getByRole('button', { name: /sign in/i }).click();
    await expect(page.getByRole('alert').first()).toBeVisible();
  });

  test('registration code validation rejects invalid/blank codes cleanly on /signup', async ({ page }) => {
    await page.goto('/signup');
    const verifyBtn = page.getByRole('button', { name: /verify/i });
    if (await verifyBtn.isVisible()) {
      await verifyBtn.click();
      await expect(page.getByText(/enter the registration code/i)).toBeVisible();
    }
  });

  test('staging role logins redirect to the right dashboard and logout returns to /login', async ({ page }) => {
    test.skip(!hasStagingCreds, 'Requires .env.test with E2E_ALLOW=staging and seeded credentials.');

    const roles = [
      { email: process.env.E2E_SUPERADMIN_EMAIL, password: process.env.E2E_SUPERADMIN_PASSWORD, url: /\/admin-dashboard/ },
      { email: process.env.E2E_ADMIN_EMAIL, password: process.env.E2E_ADMIN_PASSWORD, url: /\/admin-dashboard/ },
      { email: process.env.E2E_TEACHER1_EMAIL, password: process.env.E2E_TEACHER1_PASSWORD, url: /\/teacher-dashboard/ },
      { email: process.env.E2E_PARENT1_EMAIL, password: process.env.E2E_PARENT1_PASSWORD, url: /\/student-dashboard/ },
    ];

    for (const r of roles) {
      await page.goto('/login');
      await page.getByLabel(/teacher id, mobile number, or email/i).fill(r.email);
      await page.getByLabel(/^password$/i).fill(r.password);
      await page.getByRole('button', { name: /sign in/i }).click();
      await expect(page).toHaveURL(r.url);
      await page.getByRole('button', { name: /sign out/i }).click();
      await expect(page).toHaveURL(/\/login$/);
    }
  });
});
