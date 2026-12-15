import { useState, useMemo, useCallback, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  downloadOfficialTemplate,
  exportFormattedReportPdf,
} from '../../lib/templateExport.js';
import { supabase, barangays } from '../../lib/supabaseClient';
import { REPORT_REGISTRY, exportReportToCsv, logReportExport } from '../../lib/reportRegistry.js';
import { Button, Table, FormField, Badge, EmptyState, feedback } from '../ui/index.js';

export default function Reports({
  learners = [],
  cdcs = [],
  teachers = [],
  assessments = [],
  activityReports = [],
  classes = [],
  userRole = 'admin',
}) {
  const scopedReports = useMemo(
    () => REPORT_REGISTRY.filter((r) => !r.allowedRoles || r.allowedRoles.includes(userRole)),
    [userRole]
  );

  const [searchParams, setSearchParams] = useSearchParams();
  const selectedReportId = searchParams.get('type') || scopedReports[0]?.id || 'class_enrollment';
  const schoolYear = searchParams.get('sy') || '2026-2027';
  const barangay = searchParams.get('barangay') || '';
  const cdcId = searchParams.get('cdc') || '';
  const classId = searchParams.get('class') || '';
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const updateReportParams = useCallback(
    (patch) => {
      const next = new URLSearchParams(searchParams);
      Object.entries(patch).forEach(([k, v]) => {
        if (!v || (k === 'sy' && v === '2026-2027')) next.delete(k);
        else next.set(k, String(v));
      });
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams]
  );

  const setSelectedReportId = (v) => updateReportParams({ type: v });
  const setSchoolYear = (v) => updateReportParams({ sy: v });
  const setBarangay = (v) => updateReportParams({ barangay: v });
  const setCdcId = (v) => updateReportParams({ cdc: v });
  const setClassId = (v) => updateReportParams({ class: v });

  const activeReport = useMemo(
    () => scopedReports.find((r) => r.id === selectedReportId) || scopedReports[0],
    [scopedReports, selectedReportId]
  );

  const filters = useMemo(
    () => ({ schoolYear, barangay, cdcId, classId, dateFrom, dateTo }),
    [schoolYear, barangay, cdcId, classId, dateFrom, dateTo]
  );

  const rows = useMemo(() => {
    if (!activeReport) return [];
    return activeReport.buildRows(
      { learners, cdcs, teachers, assessments, activityReports, classes },
      filters
    );
  }, [activeReport, learners, cdcs, teachers, assessments, activityReports, classes, filters]);

  const [generating, setGenerating] = useState(false);
  const [exportErr, setExportErr] = useState('');

  const REPORT_TEMPLATE_MAP = {
    class_enrollment: 'community_mapping',
    student_development: 'nutritional_status',
    student_progress: 'nutritional_status',
    teachers_list: 'cdc_monitoring',
    activity: 'cdc_monitoring',
  };

  const handleGenerateReport = async () => {
    if (!activeReport) return;
    setExportErr('');
    setGenerating(true);
    try {
      await feedback.withLoader(async () => {
        const serviceUrl =
          (typeof import.meta !== 'undefined' && import.meta.env?.VITE_REPORT_SERVICE_URL) || '';
        let generatedViaService = false;

        if (serviceUrl) {
          try {
            const tplKey = REPORT_TEMPLATE_MAP[activeReport.id] || 'cdc_monitoring';
            await downloadOfficialTemplate(tplKey, barangay || 'MSWDO', {
              school_year: schoolYear,
              barangay,
              cdc_id: cdcId,
              format: 'pdf',
            });
            generatedViaService = true;
          } catch {
            // Fall back to formatted client-side PDF reflecting exact filtered rows
          }
        }

        if (!generatedViaService) {
          await exportFormattedReportPdf({
            reportTitle: activeReport.title,
            description: activeReport.description,
            columns: activeReport.columns,
            rows,
            filenamePrefix: activeReport.id,
            filters,
          });
        }
        await logReportExport(supabase, {
          reportId: activeReport.id,
          title: activeReport.title,
          format: 'pdf',
          filters,
          rowCount: rows.length,
        });
        loadReportHistory();
      });
    } catch (err) {
      setExportErr(err?.message || 'Unable to generate PDF.');
    } finally {
      setGenerating(false);
    }
  };

  const handleExportCsv = async () => {
    if (!activeReport) return;
    await feedback.withLoader(async () => {
      await logReportExport(supabase, {
        reportId: activeReport.id,
        title: activeReport.title,
        format: 'csv',
        filters,
        rowCount: rows.length,
      });
      exportReportToCsv(`${activeReport.id}_${schoolYear}.csv`, activeReport.columns, rows);
      loadReportHistory();
    });
  };

  const [reportHistory, setReportHistory] = useState([]);
  const loadReportHistory = useCallback(async () => {
    try {
      const { data } = await supabase
        .from('generated_reports')
        .select('id, report_type, title, format, school_year, filters, row_count, status, created_at, generator:profiles(full_name)')
        .order('created_at', { ascending: false })
        .limit(25);
      if (Array.isArray(data)) setReportHistory(data);
    } catch {
      // Optional until 025 is applied
    }
  }, []);

  useEffect(() => {
    loadReportHistory();
    const onSync = (e) => {
      if (e?.detail?.table === 'generated_reports') {
        loadReportHistory();
      }
    };
    window.addEventListener('earlylearn_realtime_sync', onSync);
    return () => window.removeEventListener('earlylearn_realtime_sync', onSync);
  }, [loadReportHistory]);

  return (
    <div className="space-y-5 min-w-0">
      <div className="bg-white rounded-2xl border border-[#ece6da] p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-lg font-bold text-[#2b261c] m-0 break-words">
              Reports
            </h3>
            <p className="text-xs text-[#7c725e] mt-1 m-0 break-words">
              Role-scoped MSWD &amp; ECCD formatted PDF and CSV reports.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Button
              variant="secondary"
              size="sm"
              onClick={handleExportCsv}
              disabled={rows.length === 0 || generating}
            >
              Export CSV
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={handleGenerateReport}
              disabled={generating}
            >
              {generating ? 'Generating PDF...' : 'Generate Report (PDF)'}
            </Button>
          </div>
        </div>
        {exportErr && (
          <div role="alert" className="text-xs font-semibold text-status-error bg-status-error-bg border border-status-error-border rounded-xl px-3 py-2">
            {exportErr}
          </div>
        )}

        {/* Report Selector */}
        <div className="flex flex-wrap gap-2">
          {scopedReports.map((rep) => (
            <button
              key={rep.id}
              type="button"
              onClick={() => setSelectedReportId(rep.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                activeReport?.id === rep.id
                  ? 'bg-[#f4b41a] text-[#2b261c] border-[#e0a210]'
                  : 'bg-[#faf8f4] text-[#5c5342] border-[#ece6da] hover:bg-[#f2ede3]'
              }`}
            >
              {rep.title}
            </button>
          ))}
        </div>

        {/* Filters */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 pt-2 border-t border-[#f2ede3]">
          <FormField label="School Year" htmlFor="rep-sy">
            <select
              id="rep-sy"
              value={schoolYear}
              onChange={(e) => setSchoolYear(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-[#ddd5c5] bg-white"
            >
              <option value="2026-2027">2026-2027</option>
              <option value="2025-2026">2025-2026</option>
            </select>
          </FormField>

          <FormField label="Barangay" htmlFor="rep-brgy">
            <select
              id="rep-brgy"
              value={barangay}
              onChange={(e) => setBarangay(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-[#ddd5c5] bg-white"
            >
              <option value="">All Barangays</option>
              {barangays.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>
          </FormField>

          <FormField label="CDC" htmlFor="rep-cdc">
            <select
              id="rep-cdc"
              value={cdcId}
              onChange={(e) => setCdcId(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-[#ddd5c5] bg-white"
            >
              <option value="">All CDCs</option>
              {cdcs.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </FormField>

          <FormField label="Class" htmlFor="rep-class">
            <select
              id="rep-class"
              value={classId}
              onChange={(e) => setClassId(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-[#ddd5c5] bg-white"
            >
              <option value="">All Classes</option>
              {classes.map((cls) => (
                <option key={cls.id} value={cls.id}>
                  {cls.name}
                </option>
              ))}
            </select>
          </FormField>

          <FormField label="Date From" htmlFor="rep-from">
            <input
              id="rep-from"
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-[#ddd5c5] bg-white"
            />
          </FormField>

          <FormField label="Date To" htmlFor="rep-to">
            <input
              id="rep-to"
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-[#ddd5c5] bg-white"
            />
          </FormField>
        </div>
      </div>

      {/* Report Output */}
      {activeReport && (
        <div className="bg-white rounded-2xl border border-[#ece6da] p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <h4 className="text-base font-bold text-[#2b261c] m-0 break-words">
                {activeReport.title}
              </h4>
              <p className="text-xs text-[#7c725e] m-0 break-words">{activeReport.description}</p>
            </div>
            <Badge variant="info">{rows.length} record(s)</Badge>
          </div>

          {rows.length === 0 ? (
            <EmptyState
              icon="bar-chart"
              title="No matching records"
              description="Adjust the school year, barangay, CDC, class, or date range filters to view data."
            />
          ) : (
            <Table
              columns={activeReport.columns}
              data={rows}
              keyField={rows.some((r) => r?.id) ? 'id' : activeReport.columns[0]?.key || 'id'}
            />
          )}
        </div>
      )}

      {reportHistory.length > 0 && (
        <div className="bg-white rounded-2xl border border-[#ece6da] p-5 space-y-3">
          <div>
            <h4 className="text-sm font-bold text-[#2b261c] m-0">
              Generated Report History ({reportHistory.length})
            </h4>
            <p className="text-xs text-[#7c725e] m-0 mt-0.5">
              {userRole === 'admin'
                ? 'All reports generated across MSWD admins and Day Care Teachers.'
                : 'Reports you have generated.'}
            </p>
          </div>
          <div className="space-y-2">
            {reportHistory.map((h) => (
              <div
                key={h.id}
                className="p-3 rounded-xl border border-[#ece6da] bg-[#FAF5EC]/50 flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <div>
                  <div className="font-bold text-[#2b261c]">
                    {h.title} <span className="uppercase font-mono text-[10px] px-1.5 py-0.5 rounded bg-white border border-[#ece6da] ml-1">{h.format}</span>
                  </div>
                  <div className="text-[11px] text-[#7c725e]">
                    {new Date(h.created_at).toLocaleString()} • {h.row_count} row(s)
                    {h.generator?.full_name ? ` • By ${h.generator.full_name}` : ''}
                    {h.school_year ? ` • SY ${h.school_year}` : ''}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const tpl = scopedReports.find((r) => r.id === h.report_type);
                    if (!tpl) return;
                    const histRows = tpl.buildRows(
                      { learners, cdcs, teachers, assessments, activityReports, classes },
                      h.filters || {}
                    );
                    if (h.format === 'csv') {
                      exportReportToCsv(`${h.report_type}_${h.school_year || 'report'}.csv`, tpl.columns, histRows);
                    } else {
                      exportFormattedReportPdf({
                        reportTitle: tpl.title,
                        description: tpl.description,
                        columns: tpl.columns,
                        rows: histRows,
                        filenamePrefix: h.report_type,
                        filters: h.filters || {},
                      });
                    }
                  }}
                  className="px-3 py-1.5 rounded-lg bg-brand-forest text-white font-bold border-none cursor-pointer"
                >
                  Download Again
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
