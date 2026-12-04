import { useState, useEffect, useMemo, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { supabase, barangays } from '../../lib/supabaseClient';
import { cleanTeacherDisplayName } from '../../lib/curriculumData.js';
import { checkReportServiceHealth } from '../../lib/templateExport.js';
import Icon from '../Icons.jsx';
import Loader from '../ui/Loader.jsx';
import { EmptyState, feedback } from '../ui/index.js';

export default function DaycareCenterMonitoring({
  cdcs = [],
  learners = [],
  teachers = [],
}) {
  const [dbCdcs, setDbCdcs] = useState([]);
  const [monitoringRows, setMonitoringRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [searchParams, setSearchParams] = useSearchParams();

  // URL-synced Filters & Selected Center
  const searchTerm = searchParams.get('q') || '';
  const selectedBarangay = searchParams.get('barangay') || 'ALL';
  const selectedStatus = searchParams.get('status') || 'ALL';
  const selectedCdcParam = searchParams.get('cdc') || '';

  const updateParams = useCallback(
    (patch) => {
      const next = new URLSearchParams(searchParams);
      Object.entries(patch).forEach(([k, v]) => {
        if (!v || v === 'ALL') next.delete(k);
        else next.set(k, String(v));
      });
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams]
  );

  const setSearchTerm = (v) => updateParams({ q: v });
  const setSelectedBarangay = (v) => updateParams({ barangay: v });
  const setSelectedStatus = (v) => updateParams({ status: v });

  // Detail modal / view (CDC Monitoring Report template)
  const [selectedCdcState, setSelectedCdcState] = useState(null);
  const setSelectedCdc = (cdcObj) => {
    setSelectedCdcState(cdcObj);
    updateParams({ cdc: cdcObj?.id || '' });
  };
  const [reportForm, setReportForm] = useState(null); // { id?, monitoring_date, teacher_name, observations, areas_for_improvement, recommendations, saving }
  const [downloadingId, setDownloadingId] = useState(null);
  const [reportServiceStatus, setReportServiceStatus] = useState({
    checked: false,
    available: true,
    reason: '',
  });

  // Add / Edit / Delete CDC modal
  const [cdcModal, setCdcModal] = useState(null); // { id?, name, center_type, barangay, address, status, permit_number, recognition_status, capacity, saving, error }
  const [deleteCdcModal, setDeleteCdcModal] = useState(null); // { cdc, loading, error }

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [cdcRes, monRes] = await Promise.all([
        supabase
          .from('child_development_centers')
          .select('id, name, center_type, status, permit_number, recognition_status, capacity, address, deleted_at, barangay_id, barangays(id, name)')
          .is('deleted_at', null)
          .order('name', { ascending: true }),
        supabase
          .from('cdc_monitoring_reports')
          .select('*')
          .is('deleted_at', null)
          .order('monitoring_date', { ascending: false }),
      ]);

      if (Array.isArray(cdcRes.data)) setDbCdcs(cdcRes.data);
      if (Array.isArray(monRes.data)) setMonitoringRows(monRes.data);
    } catch {
      // Fallback to prop CDCs if DB unavailable
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
    checkReportServiceHealth().then((res) =>
      setReportServiceStatus({ checked: true, available: res.available, reason: res.reason })
    );
  }, [loadData]);

  const effectiveCdcs = useMemo(() => {
    const source = dbCdcs.length > 0 ? dbCdcs : cdcs;
    return source
      .filter((c) => !c.deleted_at)
      .map((c) => {
        const brgyName = c.barangays?.name || c.barangay || 'Manolo Fortich';
        const cdcNameLower = String(c.name || '').toLowerCase().trim();
        const assignedTeachers = (teachers || []).filter(
          (t) =>
            t.cdc_id === c.id ||
            (t.cdc_name && String(t.cdc_name).toLowerCase().trim() === cdcNameLower)
        );
        const enrolledLearners = (learners || []).filter(
          (l) =>
            l.cdc_id === c.id ||
            (l.cdc_name && String(l.cdc_name).toLowerCase().trim() === cdcNameLower)
        );
        const reports = monitoringRows.filter((r) => r.cdc_id === c.id);
        return {
          ...c,
          barangayName: brgyName,
          assignedTeachers,
          enrolledCount: enrolledLearners.length,
          reports,
          latestMonitoringDate: reports[0]?.monitoring_date || null,
        };
      });
  }, [dbCdcs, cdcs, teachers, learners, monitoringRows]);

  const selectedCdc = useMemo(() => {
    if (selectedCdcState) return selectedCdcState;
    if (selectedCdcParam) {
      return effectiveCdcs.find((c) => String(c.id) === selectedCdcParam) || null;
    }
    return null;
  }, [selectedCdcState, selectedCdcParam, effectiveCdcs]);

  const filteredCdcs = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return effectiveCdcs.filter((c) => {
      if (selectedBarangay !== 'ALL' && c.barangayName.toLowerCase() !== selectedBarangay.toLowerCase()) {
        return false;
      }
      if (selectedStatus !== 'ALL' && String(c.status || 'active').toLowerCase() !== selectedStatus.toLowerCase()) {
        return false;
      }
      if (q) {
        const teacherNames = c.assignedTeachers.map((t) => t.full_name).join(' ').toLowerCase();
        return (
          String(c.name || '').toLowerCase().includes(q) ||
          c.barangayName.toLowerCase().includes(q) ||
          teacherNames.includes(q)
        );
      }
      return true;
    });
  }, [effectiveCdcs, searchTerm, selectedBarangay, selectedStatus]);

  async function handleSaveCdc(e) {
    e.preventDefault();
    if (!cdcModal) return;
    setCdcModal((p) => ({ ...p, saving: true, error: '' }));
    try {
      const { data: brgyRow } = await supabase
        .from('barangays')
        .select('id')
        .ilike('name', cdcModal.barangay)
        .maybeSingle();

      if (!brgyRow?.id) {
        throw new Error(`Barangay "${cdcModal.barangay}" was not found in the database.`);
      }

      const payload = {
        name: cdcModal.name.trim(),
        center_type: cdcModal.center_type,
        barangay_id: brgyRow.id,
        address: cdcModal.address.trim() || null,
        status: cdcModal.status,
        permit_number: cdcModal.permit_number.trim() || null,
        recognition_status: cdcModal.recognition_status.trim() || 'Recognized',
        capacity: cdcModal.capacity ? Number(cdcModal.capacity) : null,
        updated_at: new Date().toISOString(),
      };

      if (cdcModal.id) {
        const { error } = await supabase.from('child_development_centers').update(payload).eq('id', cdcModal.id);
        if (error) throw error;
        await supabase.rpc('log_event', {
          p_event_type: 'cdc_updated',
          p_metadata: { cdc_id: cdcModal.id, name: payload.name },
        });
      } else {
        const { error } = await supabase.from('child_development_centers').insert(payload);
        if (error) throw error;
        await supabase.rpc('log_event', {
          p_event_type: 'cdc_created',
          p_metadata: { name: payload.name, barangay: cdcModal.barangay },
        });
      }

      await feedback.withLoader(async () => {});
      setCdcModal(null);
      loadData();
    } catch (err) {
      setCdcModal((p) => ({ ...p, saving: false, error: err.message }));
    }
  }

  async function handleDeleteCdc() {
    if (!deleteCdcModal) return;
    const target = deleteCdcModal.cdc;
    if (target.assignedTeachers.length > 0 || target.enrolledCount > 0) {
      setDeleteCdcModal((p) => ({
        ...p,
        error: `Cannot delete "${target.name}" while it has ${target.assignedTeachers.length} active teacher(s) and ${target.enrolledCount} enrolled learner(s). Reassign them first.`,
      }));
      return;
    }
    setDeleteCdcModal((p) => ({ ...p, loading: true, error: '' }));
    try {
      const { error } = await supabase
        .from('child_development_centers')
        .update({ deleted_at: new Date().toISOString(), status: 'inactive' })
        .eq('id', target.id);
      if (error) throw error;

      await supabase.rpc('log_event', {
        p_event_type: 'cdc_deleted',
        p_metadata: { cdc_id: target.id, name: target.name },
      });
      await feedback.withLoader(async () => {});
      setDeleteCdcModal(null);
      setSelectedCdc(null);
      loadData();
    } catch (err) {
      setDeleteCdcModal((p) => ({ ...p, loading: false, error: err.message }));
    }
  }

  async function handleSaveMonitoringReport(e) {
    e.preventDefault();
    if (!selectedCdc || !reportForm) return;
    setReportForm((p) => ({ ...p, saving: true }));
    try {
      const payload = {
        cdc_id: selectedCdc.id,
        barangay: selectedCdc.barangayName,
        teacher_name: reportForm.teacher_name.trim(),
        monitoring_date: reportForm.monitoring_date,
        observations: reportForm.observations.trim(),
        areas_for_improvement: reportForm.areas_for_improvement.trim(),
        recommendations: reportForm.recommendations.trim(),
        updated_at: new Date().toISOString(),
      };

      if (reportForm.id) {
        const { error } = await supabase
          .from('cdc_monitoring_reports')
          .update(payload)
          .eq('id', reportForm.id);
        if (error) throw error;
      } else {
        const { error } = await supabase.from('cdc_monitoring_reports').insert(payload);
        if (error) throw error;
      }

      await feedback.withLoader(async () => {});
      setReportForm(null);
      await loadData();
    } catch (err) {
      feedback.error({ title: 'Save Failed', message: err.message || 'Failed to save monitoring record.', showAdminDetails: true });
      setReportForm((p) => (p ? { ...p, saving: false } : null));
    }
  }

  async function handleDeleteMonitoringReport(id) {
    const ok = await feedback.confirm({
      title: 'Delete Monitoring Record?',
      message: 'This monitoring record will be archived and removed from the active list.',
      confirmLabel: 'Delete Record',
    });
    if (!ok) return;
    const { error } = await supabase
      .from('cdc_monitoring_reports')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', id);
    if (!error) {
      await feedback.withLoader(async () => {});
      loadData();
    }
  }

  async function handleDownloadDocx(report) {
    const serviceUrl =
      (typeof import.meta !== 'undefined' && import.meta.env?.VITE_REPORT_SERVICE_URL) || '';
    if (!serviceUrl || !reportServiceStatus.available) {
      feedback.error({
        title: 'Report Downloads Unavailable',
        message: 'Report downloads are temporarily unavailable. Please try again later or contact the MSWDO.',
        technicalDetails: reportServiceStatus.reason || 'VITE_REPORT_SERVICE_URL is not set.',
        showAdminDetails: true,
      });
      return;
    }
    setDownloadingId(report.id);
    try {
      await feedback.withLoader(async () => {
        const { data: sessionData } = await supabase.auth.getSession();
        const token = sessionData?.session?.access_token;
        const resp = await fetch(`${serviceUrl.replace(/\/$/, '')}/reports/cdc-monitoring`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({
            cdc_name: selectedCdc.name,
            barangay: report.barangay || selectedCdc.barangayName,
            teacher_name: report.teacher_name,
            monitoring_date: report.monitoring_date,
            observations: report.observations,
            areas_for_improvement: report.areas_for_improvement,
            recommendations: report.recommendations,
            format: 'docx',
          }),
        });
        if (!resp.ok) throw new Error(`Report service returned ${resp.status}`);
        const blob = await resp.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `CDC-Monitoring-${selectedCdc.name.replace(/\s+/g, '_')}-${report.monitoring_date}.docx`;
        a.click();
        URL.revokeObjectURL(url);
        try {
          await supabase.rpc('log_event', {
            p_event_type: 'report_exported',
            p_metadata: {
              report_id: report.id,
              template: 'cdc_monitoring',
              cdc_id: selectedCdc.id,
            },
          });
        } catch {
          // Non-blocking audit log
        }
      });
    } catch (err) {
      feedback.error({
        title: 'Report Downloads Unavailable',
        message: 'Report downloads are temporarily unavailable. Please try again later or contact the MSWDO.',
        technicalDetails: err.message || 'Could not reach report service.',
        showAdminDetails: true,
      });
    } finally {
      setDownloadingId(null);
    }
  }

  const activeSelectedCdc = useMemo(() => {
    if (!selectedCdc) return null;
    return effectiveCdcs.find((c) => c.id === selectedCdc.id) || selectedCdc;
  }, [selectedCdc, effectiveCdcs]);

  return (
    <div className="space-y-5">
      <div className="bg-white rounded-2xl border border-card-border p-5 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="font-fraunces text-lg font-bold text-dash-ink m-0">
              Daycare Centers &amp; Monitoring Reports
            </h3>
            <p className="text-xs text-dash-ink-soft m-0 mt-0.5">
              Select a Child Development Center card to view or record monitoring reports, or add and manage centers.
            </p>
          </div>
          <button
            type="button"
            onClick={() =>
              setCdcModal({
                name: '',
                center_type: 'CDC',
                barangay: barangays[0] || '',
                address: '',
                status: 'active',
                permit_number: '',
                recognition_status: 'Recognized',
                capacity: '30',
                saving: false,
                error: '',
              })
            }
            className="px-4 py-2 rounded-xl bg-brand-forest text-white font-bold text-xs border-none cursor-pointer inline-flex items-center gap-1.5 self-start sm:self-auto"
          >
            <Icon name="plus" size={14} />
            <span>Add Daycare Center</span>
          </button>
        </div>

        {/* Search & Filters */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <input
            type="search"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search center, barangay, or teacher..."
            className="px-3 py-2 rounded-xl border border-ui-border text-xs outline-none focus:border-brand-forest"
          />
          <select
            aria-label="Filter by barangay"
            value={selectedBarangay}
            onChange={(e) => setSelectedBarangay(e.target.value)}
            className="px-3 py-2 rounded-xl border border-ui-border text-xs bg-white outline-none"
          >
            <option value="ALL">All Barangays</option>
            {barangays.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </select>
          <select
            aria-label="Filter by status"
            value={selectedStatus}
            onChange={(e) => setSelectedStatus(e.target.value)}
            className="px-3 py-2 rounded-xl border border-ui-border text-xs bg-white outline-none"
          >
            <option value="ALL">All Statuses</option>
            <option value="active">Active</option>
            <option value="pending">Pending</option>
            <option value="inactive">Inactive</option>
          </select>
        </div>
      </div>

      {/* Cards Grid */}
      {loading ? (
        <div className="py-12 flex justify-center">
          <Loader size="md" label="Loading daycare centers..." />
        </div>
      ) : filteredCdcs.length === 0 ? (
        <EmptyState
          title="No daycare centers match your filters"
          description="Try clearing your search or add a new center."
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredCdcs.map((cdc) => {
            const teacherLabel =
              cdc.assignedTeachers.length > 0
                ? cdc.assignedTeachers.map((t) => cleanTeacherDisplayName(t.full_name) || t.full_name).join(', ')
                : 'Unassigned';
            return (
              <div
                key={cdc.id}
                onClick={() => {
                  setSelectedCdc(cdc);
                  setReportForm(null);
                }}
                className="bg-white rounded-2xl border border-card-border p-4 shadow-xs hover:border-brand-forest transition-all cursor-pointer flex flex-col justify-between gap-3"
              >
                <div className="space-y-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <h4 className="font-fraunces text-base font-bold text-dash-ink m-0 leading-snug">
                      {cdc.name}
                    </h4>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold capitalize shrink-0 ${
                        cdc.status === 'active'
                          ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                          : 'bg-amber-50 text-amber-800 border border-amber-200'
                      }`}
                    >
                      {cdc.status || 'active'}
                    </span>
                  </div>
                  <div className="text-xs text-dash-ink-soft">
                    Barangay {cdc.barangayName} • {cdc.center_type || 'CDC'}
                  </div>
                </div>

                <div className="pt-2 border-t border-slate-100 text-xs space-y-1">
                  <div>
                    <span className="text-dash-ink-soft">CDW / Teacher:</span>{' '}
                    <strong className="text-dash-ink">{teacherLabel}</strong>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-dash-ink-soft">
                    <span>
                      Learners: <strong className="text-dash-ink">{cdc.enrolledCount}</strong>
                    </span>
                    <span>
                      Latest Monitoring:{' '}
                      <strong className="text-dash-ink">
                        {cdc.latestMonitoringDate || 'None yet'}
                      </strong>
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* CDC Detail View (Matches CHILD-DEVELOPMENT-CENTER-MONITORING-REPORT.docx) */}
      {activeSelectedCdc && (
        <div className="fixed inset-0 bg-black/45 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-3xl w-full max-h-[90vh] overflow-y-auto shadow-2xl p-6 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-ui-border pb-3">
              <div>
                <h3 className="font-fraunces text-lg font-bold text-ui-ink m-0">
                  {activeSelectedCdc.name}
                </h3>
                <p className="text-xs text-dash-ink-soft m-0 mt-0.5">
                  Barangay {activeSelectedCdc.barangayName} • {activeSelectedCdc.center_type || 'CDC'} • Capacity: {activeSelectedCdc.capacity || '-'}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setCdcModal({
                      id: activeSelectedCdc.id,
                      name: activeSelectedCdc.name,
                      center_type: activeSelectedCdc.center_type || 'CDC',
                      barangay: activeSelectedCdc.barangayName,
                      address: activeSelectedCdc.address || '',
                      status: activeSelectedCdc.status || 'active',
                      permit_number: activeSelectedCdc.permit_number || '',
                      recognition_status: activeSelectedCdc.recognition_status || 'Recognized',
                      capacity: activeSelectedCdc.capacity ? String(activeSelectedCdc.capacity) : '',
                      saving: false,
                      error: '',
                    })
                  }
                  className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs font-bold border-none cursor-pointer"
                >
                  Edit Center
                </button>
                <button
                  type="button"
                  onClick={() => setDeleteCdcModal({ cdc: activeSelectedCdc, loading: false, error: '' })}
                  className="px-3 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold border border-rose-200 cursor-pointer"
                >
                  Delete Center
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedCdc(null)}
                  className="px-3.5 py-1.5 rounded-lg bg-brand-forest text-white text-xs font-bold border-none cursor-pointer"
                >
                  CLOSE
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between">
              <h4 className="font-fraunces text-sm font-bold text-ui-ink m-0">
                Child Development Center Monitoring Reports
              </h4>
              {!reportForm && (
                <button
                  type="button"
                  onClick={() =>
                    setReportForm({
                      monitoring_date: new Date().toISOString().slice(0, 10),
                      teacher_name:
                        activeSelectedCdc.assignedTeachers[0]?.full_name || '',
                      observations: '',
                      areas_for_improvement: '',
                      recommendations: '',
                      saving: false,
                    })
                  }
                  className="px-3 py-1.5 rounded-xl bg-brand-forest text-white text-xs font-bold border-none cursor-pointer"
                >
                  + Add Monitoring Record
                </button>
              )}
            </div>

            {/* Monitoring Report Form (Exact Template Structure) */}
            {reportForm && (
              <form
                onSubmit={handleSaveMonitoringReport}
                className="p-4 rounded-2xl bg-ui-surface-subtle border border-ui-border space-y-3"
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div>
                    <label className="block font-bold mb-1">Child Development Center</label>
                    <input
                      type="text"
                      disabled
                      value={activeSelectedCdc.name}
                      className="w-full px-3 py-2 rounded-xl border border-ui-border bg-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block font-bold mb-1">Barangay</label>
                    <input
                      type="text"
                      disabled
                      value={activeSelectedCdc.barangayName}
                      className="w-full px-3 py-2 rounded-xl border border-ui-border bg-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block font-bold mb-1">Child Development Worker *</label>
                    <input
                      type="text"
                      required
                      value={reportForm.teacher_name}
                      onChange={(e) => setReportForm((p) => ({ ...p, teacher_name: e.target.value }))}
                      className="w-full px-3 py-2 rounded-xl border border-ui-border bg-white"
                    />
                  </div>
                  <div>
                    <label className="block font-bold mb-1">Date of Monitoring *</label>
                    <input
                      type="date"
                      required
                      value={reportForm.monitoring_date}
                      onChange={(e) => setReportForm((p) => ({ ...p, monitoring_date: e.target.value }))}
                      className="w-full px-3 py-2 rounded-xl border border-ui-border bg-white"
                    />
                  </div>
                </div>

                <div className="text-xs space-y-2.5">
                  <div>
                    <label className="block font-bold mb-1">1. MONITORING OBSERVATIONS *</label>
                    <textarea
                      required
                      rows={3}
                      value={reportForm.observations}
                      onChange={(e) => setReportForm((p) => ({ ...p, observations: e.target.value }))}
                      placeholder="The following observations were noted during the monitoring visit..."
                      className="w-full px-3 py-2 rounded-xl border border-ui-border bg-white"
                    />
                  </div>
                  <div>
                    <label className="block font-bold mb-1">2. AREAS FOR IMPROVEMENT</label>
                    <textarea
                      rows={2}
                      value={reportForm.areas_for_improvement}
                      onChange={(e) => setReportForm((p) => ({ ...p, areas_for_improvement: e.target.value }))}
                      className="w-full px-3 py-2 rounded-xl border border-ui-border bg-white"
                    />
                  </div>
                  <div>
                    <label className="block font-bold mb-1">3. RECOMMENDATIONS / ACTION NEEDED</label>
                    <textarea
                      rows={2}
                      value={reportForm.recommendations}
                      onChange={(e) => setReportForm((p) => ({ ...p, recommendations: e.target.value }))}
                      className="w-full px-3 py-2 rounded-xl border border-ui-border bg-white"
                    />
                  </div>
                </div>

                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setReportForm(null)}
                    className="px-4 py-2 rounded-xl bg-white border border-ui-border text-xs font-bold cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={reportForm.saving}
                    className="px-4 py-2 rounded-xl bg-brand-forest text-white text-xs font-bold border-none cursor-pointer"
                  >
                    {reportForm.saving ? 'Saving...' : 'Save Monitoring Record'}
                  </button>
                </div>
              </form>
            )}

            {/* Existing Monitoring Records */}
            {activeSelectedCdc.reports.length === 0 ? (
              <p className="text-xs text-dash-ink-soft py-4 text-center m-0">
                No monitoring records for this center yet.
              </p>
            ) : (
              <div className="space-y-3">
                {activeSelectedCdc.reports.map((rep) => (
                  <div
                    key={rep.id}
                    className="p-4 rounded-2xl border border-ui-border bg-white space-y-2 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <strong>Date of Monitoring:</strong> {rep.monitoring_date} •{' '}
                        <strong>Child Development Worker:</strong> {rep.teacher_name || '-'}
                      </div>
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          disabled={
                            downloadingId === rep.id ||
                            (reportServiceStatus.checked && !reportServiceStatus.available)
                          }
                          onClick={() => handleDownloadDocx(rep)}
                          title={
                            reportServiceStatus.checked && !reportServiceStatus.available
                              ? 'Report downloads are temporarily unavailable. Please try again later or contact the MSWDO.'
                              : 'Download official monitoring report (.docx)'
                          }
                          className="px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-bold border border-emerald-200 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                        >
                          {downloadingId === rep.id ? 'Downloading...' : 'Download (.docx)'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setReportForm({ ...rep, saving: false })}
                          className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 font-bold border-none cursor-pointer"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteMonitoringReport(rep.id)}
                          className="px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold border border-rose-200 cursor-pointer"
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                    <div>
                      <strong>1. Monitoring Observations:</strong> {rep.observations || '-'}
                    </div>
                    {rep.areas_for_improvement && (
                      <div>
                        <strong>2. Areas for Improvement:</strong> {rep.areas_for_improvement}
                      </div>
                    )}
                    {rep.recommendations && (
                      <div>
                        <strong>3. Recommendations / Action Needed:</strong> {rep.recommendations}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Add / Edit CDC Modal */}
      {cdcModal && (
        <div className="fixed inset-0 bg-black/45 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-xl space-y-4">
            <h4 className="font-fraunces text-base font-bold m-0">
              {cdcModal.id ? 'Edit Daycare Center' : 'Add Daycare Center'}
            </h4>
            <form onSubmit={handleSaveCdc} className="space-y-3 text-xs">
              <div>
                <label className="block font-bold mb-1">Center Name *</label>
                <input
                  type="text"
                  required
                  value={cdcModal.name}
                  onChange={(e) => setCdcModal((p) => ({ ...p, name: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl border border-ui-border"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold mb-1">Type *</label>
                  <select
                    value={cdcModal.center_type}
                    onChange={(e) => setCdcModal((p) => ({ ...p, center_type: e.target.value }))}
                    className="w-full px-3 py-2 rounded-xl border border-ui-border bg-white"
                  >
                    <option value="CDC">Child Development Center (CDC)</option>
                    <option value="Learning Center">Learning Center</option>
                  </select>
                </div>
                <div>
                  <label className="block font-bold mb-1">Barangay *</label>
                  <select
                    value={cdcModal.barangay}
                    onChange={(e) => setCdcModal((p) => ({ ...p, barangay: e.target.value }))}
                    className="w-full px-3 py-2 rounded-xl border border-ui-border bg-white"
                  >
                    {barangays.map((b) => (
                      <option key={b} value={b}>
                        {b}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="block font-bold mb-1">Address</label>
                <input
                  type="text"
                  value={cdcModal.address}
                  onChange={(e) => setCdcModal((p) => ({ ...p, address: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl border border-ui-border"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-bold mb-1">Status</label>
                  <select
                    value={cdcModal.status}
                    onChange={(e) => setCdcModal((p) => ({ ...p, status: e.target.value }))}
                    className="w-full px-3 py-2 rounded-xl border border-ui-border bg-white"
                  >
                    <option value="active">Active</option>
                    <option value="pending">Pending</option>
                    <option value="inactive">Inactive</option>
                  </select>
                </div>
                <div>
                  <label className="block font-bold mb-1">Permit No.</label>
                  <input
                    type="text"
                    value={cdcModal.permit_number}
                    onChange={(e) => setCdcModal((p) => ({ ...p, permit_number: e.target.value }))}
                    className="w-full px-3 py-2 rounded-xl border border-ui-border"
                  />
                </div>
                <div>
                  <label className="block font-bold mb-1">Capacity</label>
                  <input
                    type="number"
                    min={1}
                    value={cdcModal.capacity}
                    onChange={(e) => setCdcModal((p) => ({ ...p, capacity: e.target.value }))}
                    className="w-full px-3 py-2 rounded-xl border border-ui-border"
                  />
                </div>
              </div>
              {cdcModal.error && (
                <p className="text-rose-700 font-semibold m-0">{cdcModal.error}</p>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCdcModal(null)}
                  className="px-4 py-2 rounded-xl bg-slate-100 font-bold border-none cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={cdcModal.saving}
                  className="px-4 py-2 rounded-xl bg-brand-forest text-white font-bold border-none cursor-pointer"
                >
                  {cdcModal.saving ? 'Saving...' : 'Save Center'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete CDC Confirmation */}
      {deleteCdcModal && (
        <div className="fixed inset-0 bg-black/45 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-xl space-y-4">
            <h4 className="font-fraunces text-base font-bold text-rose-800 m-0">
              Delete Daycare Center: {deleteCdcModal.cdc.name}?
            </h4>
            <p className="text-xs text-dash-ink-soft m-0">
              This will archive the center. Centers with active teachers or enrolled learners cannot be deleted until reassigned.
            </p>
            {deleteCdcModal.error && (
              <p className="text-xs text-rose-700 font-semibold m-0">{deleteCdcModal.error}</p>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteCdcModal(null)}
                className="px-4 py-2 rounded-xl bg-slate-100 text-xs font-bold border-none cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleteCdcModal.loading}
                onClick={handleDeleteCdc}
                className="px-4 py-2 rounded-xl bg-rose-700 text-white text-xs font-bold border-none cursor-pointer"
              >
                {deleteCdcModal.loading ? 'Archiving...' : 'Confirm Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
