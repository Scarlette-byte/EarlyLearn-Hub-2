import { describe, it, expect } from 'vitest';
import { REPORT_REGISTRY, buildOverviewSummaryRows } from './reportRegistry.js';

describe('REPORT_REGISTRY', () => {
  it('includes all 6 required reports', () => {
    const ids = REPORT_REGISTRY.map((r) => r.id);
    expect(ids).toEqual([
      'class_enrollment',
      'activity',
      'teachers_list',
      'student_progress',
      'student_development',
      'eccd_form_1_1',
    ]);
  });

  it('scopes teachers_list to admin', () => {
    const rep = REPORT_REGISTRY.find((r) => r.id === 'teachers_list');
    expect(rep.allowedRoles).toEqual(['admin']);
  });

  it('builds ECCD Form 1.1 rows with domain scaled and standard scores', () => {
    const rep = REPORT_REGISTRY.find((r) => r.id === 'eccd_form_1_1');
    const rows = rep.buildRows(
      {
        assessments: [
          {
            cdc_name: 'Dalirig CDC',
            barangay: 'Dalirig',
            gross_motor: 10,
            fine_motor: 12,
            self_help: 11,
            receptive_language: 10,
            expressive_language: 9,
            cognitive: 11,
            social_emotional: 12,
            standard_score: 105,
            improvement_delta: 8,
          },
        ],
      },
      {}
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].cdc_name).toBe('Dalirig CDC');
    expect(rows[0].avg_standard_score).toBe('105.0');
    expect(rows[0].improvement_3_6_mo).toBe('+8.0 pts');
  });

  it('builds Overview (counts only) rows with zero per-child PII fields', () => {
    const ov = buildOverviewSummaryRows({
      scope: { barangay: '' },
      totals: { total_children: 7, approved_children: 5, pending_children: 2, total_cdcs: 2, total_barangays: 1 },
      by_barangay: [
        { barangay: 'Dalirig', cdc_count: 2, total_children: 7, approved_children: 5, pending_children: 2, ited_count: 1, prek1_count: 3, prek2_count: 3, kinder_count: 0 },
      ],
      by_cdc: [
        { cdc_id: 'cdc-1', cdc_name: 'Dalirig CDC', barangay: 'Dalirig', total_children: 7, approved_children: 5, pending_children: 2, ited_count: 1, prek1_count: 3, prek2_count: 3, kinder_count: 0 },
      ],
    });
    expect(ov).toHaveLength(3);
    expect(ov[0].scope_level).toBe('Overall Total');
    expect(ov[0].total_children).toBe(7);
    const serialized = JSON.stringify(ov);
    for (const forbidden of ['full_name', 'birthdate', 'parent_name', 'contact_number', 'address', 'lrn', 'weight_kg']) {
      expect(serialized).not.toContain(forbidden);
    }
    expect(buildOverviewSummaryRows({ totals: { total_children: 0 }, by_barangay: [], by_cdc: [] })).toEqual([]);
  });
});
