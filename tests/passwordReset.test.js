import { describe, it, expect } from 'vitest';
import { generateStrongPassword, validatePassword } from '../src/lib/passwordPolicy.js';
import { issuePasswordReset } from '../src/lib/teacherAuthService.js';

describe('Password policy & reset safeguards', () => {
  it('generateStrongPassword produces >= 12 char CSPRNG passwords passing validatePassword', () => {
    const pw = generateStrongPassword(12);
    expect(pw.length).toBeGreaterThanOrEqual(12);
    const check = validatePassword(pw);
    expect(check.valid).toBe(true);
  });

  it('issuePasswordReset rejects missing or short reset reasons client-side before invoking Edge Function', async () => {
    await expect(issuePasswordReset({ userId: '00000000-0000-0000-0000-000000000001', reason: '' })).rejects.toThrow(
      /reason/i
    );
    await expect(issuePasswordReset({ userId: '00000000-0000-0000-0000-000000000001', reason: 'ok' })).rejects.toThrow(
      /reason/i
    );
  });
});
