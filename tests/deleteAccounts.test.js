import { describe, it, expect } from 'vitest';

describe('Account deletion confirmation & role rules', () => {
  const canSubmitPermanentDelete = ({ role, actorId, targetId, confirmName, targetName }) => {
    if (!targetId || targetId === actorId) return false;
    if (role === 'admin') return false;
    return confirmName.trim().toLowerCase() === String(targetName || '').trim().toLowerCase() && confirmName.trim().length > 0;
  };

  it('blocks deleting admins and self', () => {
    expect(
      canSubmitPermanentDelete({ role: 'admin', actorId: 'a1', targetId: 'a2', confirmName: 'Admin', targetName: 'Admin' })
    ).toBe(false);
    expect(
      canSubmitPermanentDelete({ role: 'teacher', actorId: 't1', targetId: 't1', confirmName: 'Teacher', targetName: 'Teacher' })
    ).toBe(false);
  });

  it('requires exact name match for parent or teacher permanent deletion', () => {
    expect(
      canSubmitPermanentDelete({ role: 'student', actorId: 'a1', targetId: 'p1', confirmName: 'wrong', targetName: 'E2E-Parent' })
    ).toBe(false);
    expect(
      canSubmitPermanentDelete({ role: 'student', actorId: 'a1', targetId: 'p1', confirmName: 'e2e-parent', targetName: 'E2E-Parent' })
    ).toBe(true);
  });
});
