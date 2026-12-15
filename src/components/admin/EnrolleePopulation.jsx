import { useState, useMemo, useCallback } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { barangays as referenceBarangays } from '../../lib/supabaseClient';
import {
  computeAgeBracket,
  AGE_BRACKET_ITED,
  AGE_BRACKET_PREK1,
  AGE_BRACKET_PREK2,
  AGE_BRACKET_KINDER,
  getAgeBracketDisplayLabel,
} from '../../lib/ageBrackets.js';
import { exportReportToCsv } from '../../lib/reportRegistry.js';
import { safeLogEvent } from '../../lib/auditService.js';
import {
  computeChildAge,
  formatAgeLabel,
  formatAgeLongLabel,
  formatBirthdateDisplay,
  MIN_CHILD_BIRTHDATE,
  getTodayLocalIso,
} from '../../lib/age.js';
import Icon from '../Icons.jsx';
import { feedback } from '../ui/index.js';

export default function EnrolleePopulation({
  learners = [],
  learnersLoading = false,
  learnersError = '',
  onRetryLearners,
  cdcs = [],
  cdcsLoading = false,
  cdcsError = '',
  barangaysList = [],
  routeSubView = null,
  onAddLearner,
  onUpdateLearner,
  onDeleteLearner,
}) {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeSubView =
    routeSubView || (searchParams.get('view') === 'roster' ? 'roster' : 'population');
  const selectedBarangay = searchParams.get('barangay') || 'ALL';
  const selectedSchoolYear = searchParams.get('sy') || 'ALL';
  const selectedStatus = searchParams.get('status') || 'active_and_pending';
  const searchTerm = searchParams.get('q') || '';

  const updateParams = useCallback(
    (patch) => {
      const next = new URLSearchParams(searchParams);
      Object.entries(patch).forEach(([k, v]) => {
        if (!v || v === 'ALL' || (k === 'status' && v === 'active_and_pending')) next.delete(k);
        else next.set(k, String(v));
      });
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams]
  );

  const setActiveSubView = (viewKey) => {
    const qs = searchParams.toString();
    const base = viewKey === 'roster' ? '/admin/enrollees/learners' : '/admin/enrollees/census';
    navigate(`${base}${qs ? `?${qs}` : ''}`);
  };
  const setSelectedBarangay = (v) => updateParams({ barangay: v });
  const setSelectedSchoolYear = (v) => updateParams({ sy: v });
  const setSelectedStatus = (v) => updateParams({ status: v });
  const setSearchTerm = (v) => updateParams({ q: v });

  // Learner modal state
  const [showAddModal, setShowAddModal] = useState(false);
  const [editingLearner, setEditingLearner] = useState(null);
  const [viewingLearner, setViewingLearner] = useState(null);
  const [savingLearner, setSavingLearner] = useState(false);
  const [formError, setFormError] = useState('');
  const [onlyNeedsReview, setOnlyNeedsReview] = useState(false);

  const [formData, setFormData] = useState({
    full_name: '',
    birthdate: '',
    gender: 'Female',
    age: 3,
    level: 'PRE-K 1',
    barangay: '',
    cdc_id: '',
    cdc_name: '',
    parent_name: '',
    relationship: 'Mother',
    parent_contact: '',
    address: '',
    enrollment_status: 'active',
  });

  const activeCdcs = useMemo(
    () => (cdcs || []).filter((c) => c && !c.deleted_at),
    [cdcs]
  );

  const barangayOptions = useMemo(() => {
    const set = new Set();
    (barangaysList.length > 0 ? barangaysList : referenceBarangays).forEach((b) => {
      const name = typeof b === 'string' ? b : b?.name;
      if (name) set.add(name.trim());
    });
    activeCdcs.forEach((c) => {
      const name = (c.barangay || c.barangays?.name || '').trim();
      if (name) set.add(name);
    });
    (learners || []).forEach((l) => {
      const name = (l.barangay || '').trim();
      if (name) set.add(name);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [barangaysList, activeCdcs, learners]);

  const schoolYearOptions = useMemo(() => {
    const years = new Set(['2026-2027']);
    (learners || []).forEach((l) => {
      if (l.school_year) years.add(String(l.school_year));
    });
    return Array.from(years).sort().reverse();
  }, [learners]);

  // Base live learners filtered by School Year & Status
  const scopedLearners = useMemo(() => {
    return (learners || []).filter((l) => {
      if (selectedSchoolYear !== 'ALL' && String(l.school_year || '') !== selectedSchoolYear) {
        return false;
      }
      if (selectedStatus === 'approved') return l.approval_status === 'approved';
      if (selectedStatus === 'pending') return l.approval_status === 'pending';
      return l.approval_status !== 'rejected';
    });
  }, [learners, selectedSchoolYear, selectedStatus]);

  // Live ECCD age-bracket summary computed strictly from DB learners via canonical computeAgeBracket
  const liveSummary = useMemo(() => {
    const totals = { ited: 0, preK1: 0, preK2: 0, fiveYearsOld: 0, grandTotal: 0 };
    let latestMs = 0;
    scopedLearners.forEach((l) => {
      const bracket = l.age_bracket || computeAgeBracket(l.birthdate, l.level);
      if (bracket === AGE_BRACKET_ITED) totals.ited += 1;
      else if (bracket === AGE_BRACKET_PREK1) totals.preK1 += 1;
      else if (bracket === AGE_BRACKET_PREK2) totals.preK2 += 1;
      else if (bracket === AGE_BRACKET_KINDER) totals.fiveYearsOld += 1;
      totals.grandTotal += 1;
      const dt = l.created_at ? new Date(l.created_at).getTime() : 0;
      if (dt > latestMs) latestMs = dt;
    });
    const asOfDate =
      latestMs > 0
        ? new Date(latestMs).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
        : new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
    return { ...totals, asOfDate };
  }, [scopedLearners]);

  // Build live per-CDC population breakdown strictly from live CDCs & live learners
  const livePopulationRows = useMemo(() => {
    const rowsByKey = new Map();

    activeCdcs.forEach((c) => {
      const brgy = (c.barangay || c.barangays?.name || 'Unassigned Barangay').trim();
      const key = String(c.id || `${brgy.toLowerCase()}::${(c.name || '').toLowerCase().trim()}`);
      rowsByKey.set(key, {
        key,
        cdcId: c.id || null,
        barangay: brgy,
        cdcName: c.name || 'Unnamed CDC',
        ited: 0,
        preK1: 0,
        preK2: 0,
        fiveYearsOld: 0,
        total: 0,
      });
    });

    scopedLearners.forEach((l) => {
      const brgy = (l.barangay || 'Unassigned Barangay').trim();
      const cdcIdKey = l.cdc_id ? String(l.cdc_id) : '';
      let target = cdcIdKey && rowsByKey.has(cdcIdKey) ? rowsByKey.get(cdcIdKey) : null;

      if (!target && l.cdc_name) {
        const targetName = l.cdc_name.toLowerCase().trim();
        for (const r of rowsByKey.values()) {
          if (r.cdcName.toLowerCase().trim() === targetName) {
            target = r;
            break;
          }
        }
      }

      if (!target) {
        const fallbackKey = `unassigned::${brgy.toLowerCase()}`;
        if (!rowsByKey.has(fallbackKey)) {
          rowsByKey.set(fallbackKey, {
            key: fallbackKey,
            cdcId: null,
            barangay: brgy,
            cdcName: 'Unassigned CDC',
            ited: 0,
            preK1: 0,
            preK2: 0,
            fiveYearsOld: 0,
            total: 0,
          });
        }
        target = rowsByKey.get(fallbackKey);
      }

      const bracket = l.age_bracket || computeAgeBracket(l.birthdate, l.level);
      if (bracket === AGE_BRACKET_ITED) target.ited += 1;
      else if (bracket === AGE_BRACKET_PREK1) target.preK1 += 1;
      else if (bracket === AGE_BRACKET_PREK2) target.preK2 += 1;
      else if (bracket === AGE_BRACKET_KINDER) target.fiveYearsOld += 1;
      target.total += 1;
    });

    const sorted = Array.from(rowsByKey.values()).sort(
      (a, b) => a.barangay.localeCompare(b.barangay) || a.cdcName.localeCompare(b.cdcName)
    );

    const brgyTotals = new Map();
    sorted.forEach((r) => {
      const k = r.barangay.toUpperCase();
      brgyTotals.set(k, (brgyTotals.get(k) || 0) + r.total);
    });

    return sorted.map((r, idx) => ({
      ...r,
      no: idx + 1,
      barangayTotal: brgyTotals.get(r.barangay.toUpperCase()) || 0,
    }));
  }, [activeCdcs, scopedLearners]);

  const liveBarangayEnrolleeCounts = useMemo(() => {
    const counts = new Map();
    livePopulationRows.forEach((r) => {
      counts.set(r.barangay.toUpperCase(), (counts.get(r.barangay.toUpperCase()) || 0) + r.total);
    });
    return counts;
  }, [livePopulationRows]);

  const filteredPopulation = useMemo(() => {
    return livePopulationRows.filter((row) => {
      const matchBarangay =
        selectedBarangay === 'ALL' ||
        row.barangay.toUpperCase() === selectedBarangay.toUpperCase();
      const matchSearch =
        !searchTerm ||
        row.cdcName.toLowerCase().includes(searchTerm.toLowerCase()) ||
        row.barangay.toLowerCase().includes(searchTerm.toLowerCase());
      return matchBarangay && matchSearch;
    });
  }, [livePopulationRows, selectedBarangay, searchTerm]);

  // Dynamic totals for currently displayed population table
  const populationTotals = useMemo(() => {
    return filteredPopulation.reduce(
      (acc, r) => {
        acc.ited += r.ited;
        acc.preK1 += r.preK1;
        acc.preK2 += r.preK2;
        acc.fiveYearsOld += r.fiveYearsOld;
        acc.total += r.total;
        return acc;
      },
      { ited: 0, preK1: 0, preK2: 0, fiveYearsOld: 0, total: 0 }
    );
  }, [filteredPopulation]);

  const needsReviewCount = useMemo(
    () => scopedLearners.filter((l) => computeChildAge(l.birthdate).needsReview).length,
    [scopedLearners]
  );

  // Filter enrolled real students
  const filteredLearners = useMemo(() => {
    return scopedLearners.filter((l) => {
      if (onlyNeedsReview && !computeChildAge(l.birthdate).needsReview) return false;
      const matchBarangay =
        selectedBarangay === 'ALL' ||
        (l.barangay || '').toUpperCase() === selectedBarangay.toUpperCase();
      const matchSearch =
        !searchTerm ||
        (l.full_name || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
        (l.cdc_name || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
        (l.parent_name || '').toLowerCase().includes(searchTerm.toLowerCase());
      return matchBarangay && matchSearch;
    });
  }, [scopedLearners, selectedBarangay, searchTerm, onlyNeedsReview]);

  function handleOpenEdit(learner) {
    setFormError('');
    setEditingLearner(learner);
    setFormData({
      first_name: learner.first_name || '',
      middle_name: learner.middle_name || '',
      last_name: learner.last_name || '',
      full_name: learner.full_name || '',
      birthdate: learner.birthdate || '',
      gender: learner.gender || (learner.sex === 'M' ? 'Male' : 'Female'),
      age: learner.age ?? '',
      level: learner.level || 'PRE-K 1',
      barangay_id: learner.barangay_id || '',
      barangay: learner.barangay || '',
      cdc_id: learner.cdc_id || '',
      cdc_name: learner.cdc_name || '',
      approval_status: learner.approval_status || 'approved',
      parent_name: learner.parent_name || '',
      relationship: learner.relationship || 'Mother',
      parent_contact: learner.parent_contact || '',
      address: learner.address || '',
      enrollment_status: learner.enrollment_status || 'active',
    });
  }

  async function handleSaveStudent(e) {
    e.preventDefault();
    setFormError('');

    const fullName =
      [formData.first_name, formData.middle_name, formData.last_name].filter(Boolean).join(' ').trim() ||
      formData.full_name.trim();
    if (!fullName) {
      setFormError('Learner name is required.');
      return;
    }

    if (editingLearner) {
      if (!onUpdateLearner) return;
      setSavingLearner(true);
      try {
        await onUpdateLearner({ ...editingLearner, ...formData, full_name: fullName });
        setEditingLearner(null);
        feedback.success({
          title: 'Learner Updated',
          message: `Updated ${fullName} and linked guardian details.`,
        });
      } catch (err) {
        setFormError(err.message || 'Could not update learner details.');
      } finally {
        setSavingLearner(false);
      }
    } else {
      const newStudent = {
        id: `lrn-${Date.now()}`,
        ...formData,
        full_name: fullName,
      };
      if (onAddLearner) {
        await onAddLearner(newStudent);
      }
      setShowAddModal(false);
    }
  }

  function handleDownloadReport() {
    const filename = `enrollee_population_${selectedBarangay.toLowerCase()}.csv`;
    exportReportToCsv(
      filename,
      [
        { key: 'no', label: 'No.' },
        { key: 'barangay', label: 'Barangay' },
        { key: 'cdcName', label: 'Child Development Center' },
        { key: 'ited', label: 'Infants & Toddlers (0-2 y/o)' },
        { key: 'preK1', label: 'Pre-K 1 (3-3.11 y/o)' },
        { key: 'preK2', label: 'Pre-K 2 (4-4.11 y/o)' },
        { key: 'fiveYearsOld', label: '5 Yrs Old & Above (Transition)' },
        { key: 'total', label: 'CDC Total' },
        { key: 'barangayTotal', label: 'Barangay Total' },
      ],
      filteredPopulation
    );
    safeLogEvent('report_export', {
      table_name: 'generated_reports',
      report_id: 'enrollee_population',
      mode: 'overview',
      format: 'csv',
      row_count: filteredPopulation.length,
    });
  }

  return (
    <div className="space-y-6">
      {/* Page Title & Actions */}
      <div className="bg-white p-6 rounded-2xl border border-card-border shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 mb-1.5">
            <span className="px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold text-[11px] tracking-wide uppercase">
              Live Municipal Enrollment
            </span>
            <span className="text-xs text-dash-ink-soft">
              As of {liveSummary.asOfDate}
            </span>
          </div>
          <h2 className="font-fraunces text-2xl font-bold text-dash-ink m-0">
            Population of Enrollees in Each Barangay
          </h2>
          <p className="text-xs text-dash-ink-soft mt-1 m-0">
            Live database count across {barangayOptions.length} Barangays and {activeCdcs.length} Child Development Centers (CDCs).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {learnersError && onRetryLearners && (
            <button
              type="button"
              onClick={onRetryLearners}
              className="px-3.5 py-2 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-800 font-bold text-xs flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Icon name="refresh" size={14} />
              <span>Retry</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleDownloadReport}
            disabled={learnersLoading || filteredPopulation.length === 0}
            className="px-3.5 py-2 rounded-xl border border-gray-300 bg-gray-50 hover:bg-gray-100 text-dash-ink font-bold text-xs flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
            title="Download Enrollee Population CSV Report"
          >
            <Icon name="download" size={14} />
            <span>Download Report</span>
          </button>
        </div>
      </div>

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3.5">
        {/* Total Enrollees */}
        <div className="bg-white p-4 rounded-xl border border-card-border shadow-xs space-y-1">
          <div className="text-[11px] font-bold text-dash-ink-soft uppercase tracking-wider">
            Total Enrollees
          </div>
          <div className="font-fraunces text-2xl font-bold text-dash-ink">
            {learnersLoading ? (
              <span className="inline-block w-14 h-7 rounded bg-slate-100 animate-pulse" />
            ) : learnersError ? (
              <span className="text-sm text-rose-700 font-semibold">Unavailable</span>
            ) : (
              liveSummary.grandTotal.toLocaleString()
            )}
          </div>
          <div className="text-[11px] text-emerald-700 font-semibold">
            {barangayOptions.length} Barangays • {activeCdcs.length} CDCs
          </div>
        </div>

        {/* Pre-K 1 */}
        <div className="bg-white p-4 rounded-xl border border-card-border shadow-xs space-y-1">
          <div className="text-[11px] font-bold text-dash-ink-soft uppercase tracking-wider">
            Pre-K 1 (3 – 3.11 y/o)
          </div>
          <div className="font-fraunces text-2xl font-bold text-accent">
            {learnersLoading ? (
              <span className="inline-block w-12 h-7 rounded bg-slate-100 animate-pulse" />
            ) : learnersError ? (
              <span className="text-sm text-rose-700 font-semibold">Unavailable</span>
            ) : (
              liveSummary.preK1.toLocaleString()
            )}
          </div>
          <div className="text-[11px] text-dash-ink-soft">
            ECCD Toddler Foundation
          </div>
        </div>

        {/* Pre-K 2 */}
        <div className="bg-white p-4 rounded-xl border border-card-border shadow-xs space-y-1">
          <div className="text-[11px] font-bold text-dash-ink-soft uppercase tracking-wider">
            Pre-K 2 (4 – 4.11 y/o)
          </div>
          <div className="font-fraunces text-2xl font-bold text-[#2563EB]">
            {learnersLoading ? (
              <span className="inline-block w-12 h-7 rounded bg-slate-100 animate-pulse" />
            ) : learnersError ? (
              <span className="text-sm text-rose-700 font-semibold">Unavailable</span>
            ) : (
              liveSummary.preK2.toLocaleString()
            )}
          </div>
          <div className="text-[11px] text-dash-ink-soft">
            School Readiness Cohort
          </div>
        </div>

        {/* Infants & Toddlers (0-2 y/o) */}
        <div className="bg-white p-4 rounded-xl border border-card-border shadow-xs space-y-1">
          <div className="text-[11px] font-bold text-dash-ink-soft uppercase tracking-wider">
            Infants &amp; Toddlers (0 – 2 y/o)
          </div>
          <div className="font-fraunces text-2xl font-bold text-[#D97706]">
            {learnersLoading ? (
              <span className="inline-block w-12 h-7 rounded bg-slate-100 animate-pulse" />
            ) : learnersError ? (
              <span className="text-sm text-rose-700 font-semibold">Unavailable</span>
            ) : (
              liveSummary.ited.toLocaleString()
            )}
          </div>
          <div className="text-[11px] text-dash-ink-soft">
            Early Care &amp; Development
          </div>
        </div>

        {/* 5 Years Old */}
        <div className="bg-white p-4 rounded-xl border border-card-border shadow-xs space-y-1 col-span-2 sm:col-span-1">
          <div className="text-[11px] font-bold text-dash-ink-soft uppercase tracking-wider">
            5 Yrs Old (Transition)
          </div>
          <div className="font-fraunces text-2xl font-bold text-[#7C3AED]">
            {learnersLoading ? (
              <span className="inline-block w-12 h-7 rounded bg-slate-100 animate-pulse" />
            ) : learnersError ? (
              <span className="text-sm text-rose-700 font-semibold">Unavailable</span>
            ) : (
              liveSummary.fiveYearsOld.toLocaleString()
            )}
          </div>
          <div className="text-[11px] text-dash-ink-soft">
            Kindergarten Prep
          </div>
        </div>
      </div>

      {/* View Switcher & Filters */}
      <div className="bg-white p-4 rounded-2xl border border-card-border shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-center gap-1.5 p-1 bg-gray-100 rounded-xl shrink-0">
          <button
            onClick={() => setActiveSubView('population')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer inline-flex items-center gap-1.5 ${
              activeSubView === 'population'
                ? 'bg-white text-dash-ink shadow-xs'
                : 'text-dash-ink-soft hover:text-dash-ink'
            }`}
          >
            <Icon name="landmark" size={14} />
            <span>
              Barangay Breakdown ({cdcsLoading ? '…' : cdcsError ? 'Unavailable' : `${activeCdcs.length} CDCs`})
            </span>
          </button>
          <button
            onClick={() => setActiveSubView('roster')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer inline-flex items-center gap-1.5 ${
              activeSubView === 'roster'
                ? 'bg-white text-dash-ink shadow-xs'
                : 'text-dash-ink-soft hover:text-dash-ink'
            }`}
          >
            <Icon name="child" size={14} />
            <span>
              Enrolled Learners (
              {learnersLoading ? '…' : learnersError ? 'Unavailable' : scopedLearners.length})
            </span>
          </button>
        </div>

        {/* Filters */}
        <div className="flex flex-wrap items-center gap-2.5">
          <select
            aria-label="Filter by School Year"
            value={selectedSchoolYear}
            onChange={(e) => setSelectedSchoolYear(e.target.value)}
            className="px-3 py-1.5 rounded-xl border border-gray-300 bg-white font-medium text-xs text-dash-ink outline-none focus:border-accent"
          >
            <option value="ALL">All School Years</option>
            {schoolYearOptions.map((sy) => (
              <option key={sy} value={sy}>
                SY {sy}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by Enrollment Status"
            value={selectedStatus}
            onChange={(e) => setSelectedStatus(e.target.value)}
            className="px-3 py-1.5 rounded-xl border border-gray-300 bg-white font-medium text-xs text-dash-ink outline-none focus:border-accent"
          >
            <option value="active_and_pending">All Active &amp; Pending</option>
            <option value="approved">Approved Only</option>
            <option value="pending">Pending Approval</option>
          </select>

          <select
            aria-label="Filter by Barangay"
            value={selectedBarangay}
            onChange={(e) => setSelectedBarangay(e.target.value)}
            className="px-3 py-1.5 rounded-xl border border-gray-300 bg-white font-medium text-xs text-dash-ink outline-none focus:border-accent"
          >
            <option value="ALL">All {barangayOptions.length} Barangays</option>
            {barangayOptions.map((bg) => (
              <option key={bg} value={bg}>
                {bg} ({liveBarangayEnrolleeCounts.get(bg.toUpperCase()) || 0})
              </option>
            ))}
          </select>

          <div className="relative min-w-[180px]">
            <input
              type="text"
              placeholder="Search CDC, Barangay, or Child..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-8 pr-7 py-1.5 rounded-xl border border-gray-300 bg-white text-xs outline-none focus:border-accent"
            />
            <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400">
              <Icon name="search" size={14} />
            </span>
            {searchTerm && (
              <button
                type="button"
                onClick={() => setSearchTerm('')}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 text-xs flex items-center justify-center"
              >
                <Icon name="close" size={13} />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* ==================================================================== */}
      {/* SUBVIEW 1: LIVE POPULATION OF ENROLLEES PER BARANGAY & CDC           */}
      {/* ==================================================================== */}
      {activeSubView === 'population' && (
        <div className="bg-white rounded-2xl border border-card-border shadow-xs overflow-hidden">
          <div className="p-4 bg-gray-50 border-b border-card-border flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="font-fraunces text-base font-bold text-dash-ink">
                Live Enrollee Breakdown (As of {liveSummary.asOfDate})
              </div>
              <div className="text-[11px] text-dash-ink-soft">
                Showing {filteredPopulation.length} Child Development Centers •{' '}
                {selectedBarangay === 'ALL'
                  ? `All ${barangayOptions.length} Barangays`
                  : `Filtered: ${selectedBarangay}`}
              </div>
            </div>

            <div className="flex items-center gap-3 text-xs font-semibold text-dash-ink">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-orange-50 border border-orange-200 text-orange-800">
                <span>Filtered Total:</span>
                <span className="font-bold">
                  {learnersLoading ? '…' : learnersError ? 'Unavailable' : populationTotals.total.toLocaleString()}
                </span>
              </span>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-dash-ink border-collapse">
              <thead>
                <tr className="bg-[#FAF5EC] border-b border-[#E5DCC9] text-dash-ink font-bold text-[11px] uppercase tracking-wider">
                  <th className="py-3 px-3 text-center w-12 border-r border-[#E5DCC9]">No.</th>
                  <th className="py-3 px-4 w-44 border-r border-[#E5DCC9]">Barangay</th>
                  <th className="py-3 px-4 min-w-[200px] border-r border-[#E5DCC9]">Name of CDC</th>
                  <th className="py-3 px-3 text-center border-r border-[#E5DCC9] bg-amber-50/50">
                    Infants &amp; Toddlers (0-2)
                  </th>
                  <th className="py-3 px-3 text-center border-r border-[#E5DCC9] bg-orange-50/50">
                    Pre-K 1 (3-3.11)
                  </th>
                  <th className="py-3 px-3 text-center border-r border-[#E5DCC9] bg-blue-50/50">
                    Pre-K 2 (4-4.11)
                  </th>
                  <th className="py-3 px-3 text-center border-r border-[#E5DCC9] bg-purple-50/50">
                    5 Yrs Old+
                  </th>
                  <th className="py-3 px-3 text-center font-black border-r border-[#E5DCC9] bg-stone-100">
                    CDC Total
                  </th>
                  <th className="py-3 px-4 text-center font-black bg-stone-200/70">
                    Barangay Total
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFE7D8]">
                {learnersLoading || cdcsLoading ? (
                  <tr>
                    <td colSpan={9} className="py-8 text-center text-dash-ink-soft">
                      Loading live enrollment breakdown from database...
                    </td>
                  </tr>
                ) : learnersError || cdcsError ? (
                  <tr>
                    <td colSpan={9} className="py-8 text-center text-rose-700 font-semibold">
                      Live enrollment breakdown is unavailable ({learnersError || cdcsError}).
                    </td>
                  </tr>
                ) : scopedLearners.length === 0 && filteredPopulation.every((r) => r.total === 0) ? (
                  <tr>
                    <td colSpan={9} className="py-8 text-center text-dash-ink-soft">
                      No enrollees yet. Children appear here once they are registered and approved by their teachers.
                    </td>
                  </tr>
                ) : filteredPopulation.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-8 text-center text-dash-ink-soft">
                      No Child Development Centers match your filter criteria.
                    </td>
                  </tr>
                ) : (
                  filteredPopulation.map((row) => (
                    <tr
                      key={row.key}
                      className="hover:bg-amber-50/40 transition-colors"
                    >
                      <td className="py-2.5 px-3 text-center font-mono text-gray-500 border-r border-[#EFE7D8]">
                        {row.no}
                      </td>
                      <td className="py-2.5 px-4 font-bold text-dash-ink border-r border-[#EFE7D8] whitespace-nowrap">
                        {row.barangay}
                      </td>
                      <td className="py-2.5 px-4 font-semibold text-dash-ink border-r border-[#EFE7D8]">
                        {row.cdcName}
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono font-medium border-r border-[#EFE7D8]">
                        {row.ited}
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono font-semibold text-accent border-r border-[#EFE7D8]">
                        {row.preK1}
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono font-semibold text-blue-700 border-r border-[#EFE7D8]">
                        {row.preK2}
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono font-medium border-r border-[#EFE7D8]">
                        {row.fiveYearsOld}
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono font-bold bg-stone-50 border-r border-[#EFE7D8]">
                        {row.total}
                      </td>
                      <td className="py-2.5 px-4 text-center font-mono font-black text-dash-ink bg-stone-100/60">
                        {row.barangayTotal}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
              <tfoot>
                <tr className="bg-[#FAF5EC] border-t-2 border-[#D5C7B0] font-black text-dash-ink text-xs">
                  <td colSpan={3} className="py-3 px-4 text-right uppercase tracking-wider text-dash-ink font-bold border-r border-[#E5DCC9]">
                    TOTAL (Live Database)
                  </td>
                  <td className="py-3 px-3 text-center font-mono border-r border-[#E5DCC9]">
                    {populationTotals.ited.toLocaleString()}
                  </td>
                  <td className="py-3 px-3 text-center font-mono text-accent border-r border-[#E5DCC9]">
                    {populationTotals.preK1.toLocaleString()}
                  </td>
                  <td className="py-3 px-3 text-center font-mono text-blue-700 border-r border-[#E5DCC9]">
                    {populationTotals.preK2.toLocaleString()}
                  </td>
                  <td className="py-3 px-3 text-center font-mono border-r border-[#E5DCC9]">
                    {populationTotals.fiveYearsOld}
                  </td>
                  <td className="py-3 px-3 text-center font-mono bg-stone-100 border-r border-[#E5DCC9]">
                    {populationTotals.total.toLocaleString()}
                  </td>
                  <td className="py-3 px-4 text-center font-mono bg-stone-200/70 font-black">
                    {populationTotals.total.toLocaleString()}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}

      {/* ==================================================================== */}
      {/* SUBVIEW 2: ENROLLED STUDENT ROSTER (CONCISE, AUTHENTIC REAL STUDENT) */}
      {/* ==================================================================== */}
      {activeSubView === 'roster' && (
        <div className="bg-white rounded-2xl border border-card-border shadow-xs overflow-hidden">
          <div className="p-4 bg-gray-50 border-b border-card-border flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="font-fraunces text-base font-bold text-dash-ink">
                Enrolled Students Register
              </div>
              <div className="text-[11px] text-dash-ink-soft">
                Showing {filteredLearners.length} registered child learner(s).
              </div>
            </div>
            {needsReviewCount > 0 && (
              <button
                type="button"
                onClick={() => setOnlyNeedsReview((v) => !v)}
                className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-bold border cursor-pointer transition-colors ${
                  onlyNeedsReview
                    ? 'bg-amber-600 text-white border-amber-700'
                    : 'bg-amber-50 text-amber-900 border-amber-300 hover:bg-amber-100'
                }`}
              >
                {onlyNeedsReview
                  ? `Showing Needs Review (${needsReviewCount}) — Show All`
                  : `Needs Review: ${needsReviewCount} birthdate${needsReviewCount === 1 ? '' : 's'}`}
              </button>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-dash-ink border-collapse">
              <thead>
                <tr className="bg-[#FAF5EC] border-b border-[#E5DCC9] text-dash-ink font-bold text-[11px] uppercase tracking-wider">
                  <th className="py-3 px-4">Student Name &amp; Level</th>
                  <th className="py-3 px-4">Daycare Center &amp; Barangay</th>
                  <th className="py-3 px-4">Parent / Guardian &amp; Contact</th>
                  <th className="py-3 px-3 text-center">Enrollment Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFE7D8]">
                {learnersLoading ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-dash-ink-soft">
                      Loading live learner records from database...
                    </td>
                  </tr>
                ) : learnersError ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-rose-700 font-semibold">
                      Learner records are temporarily unavailable ({learnersError}).
                    </td>
                  </tr>
                ) : filteredLearners.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-dash-ink-soft">
                      {learners.length === 0
                        ? 'No enrollees yet. Children appear here once they are registered and approved by their teachers.'
                        : 'No student records found matching filter criteria.'}
                    </td>
                  </tr>
                ) : (
                  filteredLearners.map((student) => {
                    const ageInfo = computeChildAge(student.birthdate);
                    return (
                    <tr
                      key={student.id}
                      className="hover:bg-[#FFFDF8] transition-colors"
                    >
                      <td className="py-3 px-4">
                        <div className="font-bold text-dash-ink text-sm">
                          {student.full_name}
                        </div>
                        <div className="text-[11px] text-dash-ink-soft flex flex-wrap items-center gap-2 mt-0.5">
                          <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-bold">
                            {getAgeBracketDisplayLabel(
                              student.age_bracket || computeAgeBracket(student.birthdate, student.level)
                            )}
                          </span>
                          <span className={!ageInfo.valid ? 'text-rose-700 font-bold' : ''}>
                            Age: {ageInfo.label}
                          </span>
                          <span>•</span>
                          <span>Birthdate: {formatBirthdateDisplay(student.birthdate)}</span>
                          <span>•</span>
                          <span>{student.gender}</span>
                          {ageInfo.needsReview && (
                            <span
                              title={ageInfo.eligibilityMessage || 'Birthdate missing, invalid, or outside Pre-K (3–4 yrs 11 mos)'}
                              className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-800 border border-rose-200 font-bold"
                            >
                              Needs review
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="py-3 px-4">
                        <div className="font-semibold text-dash-ink">
                          {student.cdc_name || 'Unassigned CDC'}
                        </div>
                        <div className="text-[11px] text-dash-ink-soft">
                          {student.barangay ? `Brgy. ${student.barangay}` : 'Barangay unassigned'}
                        </div>
                      </td>

                      <td className="py-3 px-4">
                        <div className="font-semibold text-dash-ink">
                          {student.parent_name || <span className="text-dash-ink-soft italic">No guardian linked</span>}
                          {student.parent_name && (
                            <span className="text-[11px] text-dash-ink-soft font-normal ml-1">
                              ({student.relationship || 'Parent'})
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-dash-ink-soft flex items-center gap-1 mt-0.5">
                          <Icon name="phone" size={11} />
                          <span>{student.parent_contact || 'No contact'}</span>
                        </div>
                      </td>

                      <td className="py-3 px-3 text-center">
                        <span className="inline-block px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800">
                          {student.enrollment_status || 'Enrolled'}
                        </span>
                      </td>

                      <td className="py-3 px-4 text-right space-x-1.5 whitespace-nowrap">
                        <button
                          onClick={() => setViewingLearner(student)}
                          className="px-2.5 py-1 rounded-lg border border-gray-300 hover:bg-gray-100 font-bold text-dash-ink text-xs transition-colors cursor-pointer"
                        >
                          Details
                        </button>
                        <button
                          onClick={() => handleOpenEdit(student)}
                          className="px-2.5 py-1 rounded-lg border border-gray-300 hover:bg-gray-100 font-bold text-dash-ink text-xs transition-colors cursor-pointer"
                        >
                          Edit
                        </button>
                        {onDeleteLearner && (
                          <button
                            onClick={() => onDeleteLearner(student.id)}
                            aria-label="Delete Record"
                            className="px-2 py-1 rounded-lg text-rose-600 hover:bg-rose-50 font-bold text-xs transition-colors cursor-pointer inline-flex items-center justify-center"
                            title="Delete Record"
                          >
                            <Icon name="close" size={13} />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ==================================================================== */}
      {/* MODAL: ADD / EDIT STUDENT                                            */}
      {/* ==================================================================== */}
      {(showAddModal || editingLearner) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 backdrop-blur-xs">
          <div className="bg-white w-full max-w-lg rounded-2xl p-6 border border-card-border shadow-xl space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-gray-200 pb-3">
              <div>
                <h3 className="font-fraunces text-lg font-bold text-dash-ink m-0">
                  {editingLearner ? 'Edit Learner & Guardian Record' : 'Enroll Learner'}
                </h3>
                <p className="text-xs text-dash-ink-soft m-0">
                  Update learner enrollment details and linked parent/guardian contact info (login/password cannot be changed here).
                </p>
              </div>
              <button
                onClick={() => {
                  setShowAddModal(false);
                  setEditingLearner(null);
                }}
                aria-label="Close student form"
                className="w-7 h-7 rounded-full bg-gray-100 hover:bg-gray-200 text-dash-ink font-bold text-xs flex items-center justify-center"
              >
                <Icon name="close" size={14} />
              </button>
            </div>

            <form onSubmit={handleSaveStudent} className="space-y-3.5 text-xs text-dash-ink">
              <div>
                <label className="block font-bold text-dash-ink mb-1">
                  Child's Full Name *
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Maria Santos"
                  value={formData.full_name}
                  onChange={(e) => setFormData({ ...formData, full_name: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-gray-300 font-bold text-dash-ink outline-none focus:border-accent"
                />
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block font-bold text-dash-ink mb-1">Birthdate</label>
                  <input
                    type="date"
                    min={MIN_CHILD_BIRTHDATE}
                    max={getTodayLocalIso()}
                    value={formData.birthdate}
                    onChange={(e) => setFormData({ ...formData, birthdate: e.target.value })}
                    className="w-full px-2.5 py-2 rounded-xl border border-gray-300 text-xs outline-none focus:border-accent"
                  />
                  <div className="text-[11px] text-dash-ink-soft mt-1">
                    Age: <strong>{formatAgeLongLabel(formData.birthdate)}</strong>
                  </div>
                </div>
                <div>
                  <label className="block font-bold text-dash-ink mb-1">Gender</label>
                  <select
                    value={formData.gender}
                    onChange={(e) => setFormData({ ...formData, gender: e.target.value })}
                    className="w-full px-2.5 py-2 rounded-xl border border-gray-300 text-xs outline-none focus:border-accent"
                  >
                    <option value="Female">Female</option>
                    <option value="Male">Male</option>
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-dash-ink mb-1">Level</label>
                  <select
                    value={formData.level}
                    onChange={(e) => setFormData({ ...formData, level: e.target.value })}
                    className="w-full px-2.5 py-2 rounded-xl border border-gray-300 text-xs outline-none focus:border-accent"
                  >
                    <option value="PRE-K 1">Pre-K 1 (3-3.11)</option>
                    <option value="PRE-K 2">Pre-K 2 (4-4.11)</option>
                    <option value="ITED">Infants &amp; Toddlers (0-2)</option>
                    <option value="5 YRS OLD">5 Yrs Old</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-dash-ink mb-1">Barangay</label>
                  <select
                    value={formData.barangay}
                    onChange={(e) => setFormData({ ...formData, barangay: e.target.value })}
                    className="w-full px-2.5 py-2 rounded-xl border border-gray-300 text-xs outline-none focus:border-accent"
                  >
                    {barangayOptions.map((bg) => (
                      <option key={bg} value={bg}>
                        {bg}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-dash-ink mb-1">Child Development Center</label>
                  {cdcs.length > 0 ? (
                    <select
                      value={formData.cdc_id || ''}
                      onChange={(e) => {
                        const selected = cdcs.find((c) => c.id === e.target.value);
                        setFormData({
                          ...formData,
                          cdc_id: e.target.value,
                          cdc_name: selected?.name || formData.cdc_name,
                          barangay_id: selected?.barangay_id || formData.barangay_id,
                        });
                      }}
                      className="w-full px-2.5 py-2 rounded-xl border border-gray-300 text-xs outline-none focus:border-accent bg-white"
                    >
                      <option value="">-- Select CDC --</option>
                      {cdcs.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type="text"
                      required
                      placeholder="e.g. Maluko Child Development Center"
                      value={formData.cdc_name}
                      onChange={(e) => setFormData({ ...formData, cdc_name: e.target.value })}
                      className="w-full px-2.5 py-2 rounded-xl border border-gray-300 text-xs outline-none focus:border-accent"
                    />
                  )}
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div className="col-span-2">
                  <label className="block font-bold text-dash-ink mb-1">Parent / Guardian Name</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Lovey Guinevere Tion"
                    value={formData.parent_name}
                    onChange={(e) => setFormData({ ...formData, parent_name: e.target.value })}
                    className="w-full px-2.5 py-2 rounded-xl border border-gray-300 text-xs outline-none focus:border-accent"
                  />
                </div>
                <div>
                  <label className="block font-bold text-dash-ink mb-1">Relationship</label>
                  <select
                    value={formData.relationship}
                    onChange={(e) => setFormData({ ...formData, relationship: e.target.value })}
                    className="w-full px-2.5 py-2 rounded-xl border border-gray-300 text-xs outline-none focus:border-accent"
                  >
                    <option value="Mother">Mother</option>
                    <option value="Father">Father</option>
                    <option value="Grandmother">Grandmother</option>
                    <option value="Grandfather">Grandfather</option>
                    <option value="Guardian">Guardian</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-dash-ink mb-1">Contact Number</label>
                  <input
                    type="text"
                    placeholder="09XXXXXXXXX"
                    value={formData.parent_contact}
                    onChange={(e) => setFormData({ ...formData, parent_contact: e.target.value })}
                    className="w-full px-2.5 py-2 rounded-xl border border-gray-300 text-xs outline-none focus:border-accent"
                  />
                </div>
                <div>
                  <label className="block font-bold text-dash-ink mb-1">Enrollment Status</label>
                  <select
                    value={formData.enrollment_status}
                    onChange={(e) => setFormData({ ...formData, enrollment_status: e.target.value })}
                    className="w-full px-2.5 py-2 rounded-xl border border-gray-300 text-xs outline-none focus:border-accent bg-white"
                  >
                    <option value="active">Active / Enrolled</option>
                    <option value="transferred">Transferred</option>
                    <option value="completed">Completed</option>
                    <option value="dropped">Dropped</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-bold text-dash-ink mb-1">Home Address / Purok</label>
                <input
                  type="text"
                  placeholder="e.g. Purok 1, Maluko, Manolo Fortich"
                  value={formData.address}
                  onChange={(e) => setFormData({ ...formData, address: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-gray-300 text-xs outline-none focus:border-accent"
                />
              </div>

              {formError && (
                <p className="text-rose-700 font-semibold text-xs m-0">{formError}</p>
              )}

              <div className="flex justify-end gap-2 pt-3 border-t border-gray-200">
                <button
                  type="button"
                  onClick={() => {
                    setShowAddModal(false);
                    setEditingLearner(null);
                  }}
                  className="px-4 py-2 rounded-xl border border-gray-300 hover:bg-gray-100 font-bold text-xs"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingLearner}
                  className="px-4 py-2 rounded-xl bg-accent hover:bg-[#B5673C] text-white font-bold text-xs shadow-xs disabled:opacity-50"
                >
                  {savingLearner ? 'Saving...' : editingLearner ? 'Save Changes' : 'Enroll Learner'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ==================================================================== */}
      {/* MODAL: VIEW STUDENT DETAILS                                          */}
      {/* ==================================================================== */}
      {viewingLearner && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 backdrop-blur-xs">
          <div className="bg-white w-full max-w-md rounded-2xl p-6 border border-card-border shadow-xl space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-gray-200 pb-3">
              <div className="font-fraunces text-lg font-bold text-dash-ink">
                Student Profile Information
              </div>
              <button
                onClick={() => setViewingLearner(null)}
                aria-label="Close student details"
                className="w-7 h-7 rounded-full bg-gray-100 hover:bg-gray-200 text-dash-ink font-bold text-xs flex items-center justify-center"
              >
                <Icon name="close" size={14} />
              </button>
            </div>

            <div className="space-y-3 text-xs text-dash-ink">
              <div className="bg-amber-50 p-3.5 rounded-xl border border-amber-200 space-y-1">
                <div className="text-base font-bold text-dash-ink">
                  {viewingLearner.full_name}
                </div>
                <div className="text-dash-ink-soft">
                  Level: <span className="font-bold text-accent">{viewingLearner.level || 'PRE-K 1'}</span> • Age: {formatAgeLabel(viewingLearner.birthdate)} • Birthdate: {formatBirthdateDisplay(viewingLearner.birthdate)} • {viewingLearner.gender}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div className="p-2.5 rounded-lg bg-gray-50 border border-gray-200">
                  <div className="text-[10px] font-bold text-dash-ink-soft uppercase">Daycare Center</div>
                  <div className="font-semibold text-dash-ink mt-0.5">{viewingLearner.cdc_name}</div>
                </div>
                <div className="p-2.5 rounded-lg bg-gray-50 border border-gray-200">
                  <div className="text-[10px] font-bold text-dash-ink-soft uppercase">Barangay</div>
                  <div className="font-semibold text-dash-ink mt-0.5">{viewingLearner.barangay}</div>
                </div>
              </div>

              <div className="p-3 rounded-lg bg-gray-50 border border-gray-200 space-y-1">
                <div className="text-[10px] font-bold text-dash-ink-soft uppercase">Parent / Guardian Contact</div>
                <div className="font-semibold text-dash-ink">
                  {viewingLearner.parent_name} ({viewingLearner.relationship})
                </div>
                <div className="text-dash-ink-soft font-mono flex items-center gap-1.5">
                  <Icon name="phone" size={12} />
                  <span>{viewingLearner.parent_contact}</span>
                </div>
                {viewingLearner.address && (
                  <div className="text-dash-ink-soft mt-1 flex items-center gap-1.5">
                    <Icon name="pin" size={12} />
                    <span>{viewingLearner.address}</span>
                  </div>
                )}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  const target = viewingLearner;
                  setViewingLearner(null);
                  handleOpenEdit(target);
                }}
                className="px-4 py-2 rounded-xl bg-brand-forest text-white font-bold text-xs border-none cursor-pointer"
              >
                Edit Learner &amp; Guardian
              </button>
              <button
                onClick={() => setViewingLearner(null)}
                className="px-4 py-2 rounded-xl bg-gray-100 hover:bg-gray-200 font-bold text-xs"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
