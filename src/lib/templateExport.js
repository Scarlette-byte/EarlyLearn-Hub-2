import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { supabase } from './supabaseClient.js';
import leftLogoUrl from '../assets/logos/left_logo.jpg';
import rightLogoUrl from '../assets/logos/right_logo.jpg';

/**
 * Official DOCX Template & Formatted PDF Export Helper
 */
export const OFFICIAL_TEMPLATES = [
  {
    key: 'cdc_monitoring',
    endpoint: '/reports/cdc-monitoring',
    label: 'CDC Monitoring Report (.docx)',
    file: 'CHILD-DEVELOPMENT-CENTER-MONITORING-REPORT.docx',
  },
  {
    key: 'nutritional_status',
    endpoint: '/reports/nutritional-status',
    label: 'Upon-Entry Nutritional Status (.docx)',
    file: 'UPON-ENTRY-Nutritional-Status.docx',
  },
  {
    key: 'community_mapping',
    endpoint: '/reports/community-mapping',
    label: 'Community Mapping 2.0 (.docx)',
    file: 'COMMUNITY-MAPPING-2.0.docx',
  },
];

export async function checkReportServiceHealth() {
  const serviceUrl =
    (typeof import.meta !== 'undefined' && import.meta.env?.VITE_REPORT_SERVICE_URL) || '';
  if (!serviceUrl) {
    return {
      available: false,
      reason: 'VITE_REPORT_SERVICE_URL is not configured in this build.',
    };
  }
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), 3500) : null;
  try {
    const res = await fetch(`${serviceUrl.replace(/\/$/, '')}/health`, {
      signal: controller?.signal,
    });
    if (!res.ok) {
      return { available: false, reason: `Health check returned HTTP ${res.status}.` };
    }
    return { available: true, reason: '' };
  } catch (err) {
    return {
      available: false,
      reason: err?.message || 'Report service health check timed out or failed CORS.',
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function downloadOfficialTemplate(templateKey, contextLabel = '', filters = {}) {
  const tpl = OFFICIAL_TEMPLATES.find((t) => t.key === templateKey);
  if (!tpl) throw new Error('Unknown template');

  const serviceUrl =
    (typeof import.meta !== 'undefined' && import.meta.env?.VITE_REPORT_SERVICE_URL) || '';

  let blob;
  let ext = 'docx';

  if (serviceUrl) {
    const { data: sessionData } = await supabase.auth.getSession();
    const token = sessionData?.session?.access_token;
    if (!token) throw new Error('You must be signed in to generate official reports.');

    const qs = new URLSearchParams();
    Object.entries(filters || {}).forEach(([k, v]) => {
      if (v) qs.set(k, String(v));
    });
    const url = `${serviceUrl.replace(/\/$/, '')}${tpl.endpoint}${qs.toString() ? `?${qs.toString()}` : ''}`;
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      const msg = await res.text().catch(() => '');
      throw new Error(msg || `Report service error (${res.status})`);
    }
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    ext = contentType.includes('pdf') ? 'pdf' : 'docx';
    blob = await res.blob();
  } else {
    const res = await fetch(`/templates/reports/${encodeURIComponent(tpl.file)}`);
    if (!res.ok) throw new Error(`Failed to load template (${res.status})`);
    blob = await res.blob();
  }

  const safeCtx = String(contextLabel || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  const dateStr = new Date().toISOString().slice(0, 10);
  const filename = `${tpl.key}${safeCtx ? `_${safeCtx}` : ''}_${dateStr}.${ext}`;

  const objUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(objUrl);
  return filename;
}

async function loadImageAsset(url) {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const blob = await res.blob();
    const dataUrl = await new Promise((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
    if (!dataUrl) return null;
    return await new Promise((resolve) => {
      const img = new Image();
      img.onload = () =>
        resolve({
          dataUrl,
          width: img.naturalWidth || 100,
          height: img.naturalHeight || 100,
        });
      img.onerror = () => resolve({ dataUrl, width: 100, height: 100 });
      img.src = dataUrl;
    });
  } catch {
    return null;
  }
}

/**
 * Generates an official MSWDO-formatted PDF matching the LGU Manolo Fortich
 * report templates (official left/right seals, formal government header, grid table, signature block).
 */
export async function exportFormattedReportPdf({
  reportTitle,
  description = '',
  columns = [],
  rows = [],
  filenamePrefix = 'report',
  filters = {},
  notedBy = '',
}) {
  const doc = new jsPDF({
    orientation: columns.length > 5 ? 'landscape' : 'portrait',
    unit: 'pt',
    format: 'a4',
  });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const centerX = pageWidth / 2;

  const [leftLogo, rightLogo] = await Promise.all([
    loadImageAsset(leftLogoUrl),
    loadImageAsset(rightLogoUrl),
  ]);

  const targetH = 54;
  if (leftLogo) {
    const w = (leftLogo.width / leftLogo.height) * targetH;
    doc.addImage(leftLogo.dataUrl, 'JPEG', 44, 24, w, targetH);
  }
  if (rightLogo) {
    const w = (rightLogo.width / rightLogo.height) * targetH;
    doc.addImage(rightLogo.dataUrl, 'JPEG', pageWidth - 44 - w, 24, w, targetH);
  }

  // Official LGU / MSWDO Centered Header (matching MSWDO Word templates)
  doc.setFont('times', 'normal');
  doc.setFontSize(10);
  doc.text('Republic of the Philippines', centerX, 38, { align: 'center' });
  doc.text('Province of Bukidnon', centerX, 51, { align: 'center' });
  doc.setFont('times', 'bold');
  doc.text('MUNICIPALITY OF MANOLO FORTICH', centerX, 64, { align: 'center' });
  doc.setFontSize(11);
  doc.text('MUNICIPAL SOCIAL WELFARE AND DEVELOPMENT OFFICE (MSWDO)', centerX, 79, { align: 'center' });

  // Double horizontal divider line
  doc.setLineWidth(1.2);
  doc.line(40, 88, pageWidth - 40, 88);
  doc.setLineWidth(0.5);
  doc.line(40, 91, pageWidth - 40, 91);

  // Report Title
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text(String(reportTitle || 'OFFICIAL REPORT').toUpperCase(), centerX, 112, { align: 'center' });

  // Metadata Box (School Year, Barangay, Date, Total)
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  const filterParts = [
    `School Year: ${filters.schoolYear || 'All'}`,
    `Barangay: ${filters.barangay || 'All Barangays'}`,
    filters.cdcId ? `CDC: ${filters.cdcId}` : null,
    filters.dateFrom || filters.dateTo
      ? `Period: ${filters.dateFrom || '—'} to ${filters.dateTo || '—'}`
      : null,
    `Date Generated: ${new Date().toISOString().slice(0, 10)}`,
    `Total Records: ${rows.length}`,
  ].filter(Boolean);
  doc.text(filterParts.join('   |   '), centerX, 128, { align: 'center' });

  if (description) {
    doc.setFontSize(8.5);
    doc.setTextColor(70);
    doc.text(String(description), centerX, 141, { align: 'center' });
    doc.setTextColor(0);
  }

  const head = [['#', ...columns.map((c) => c.label)]];
  const body = rows.map((r, i) => [String(i + 1), ...columns.map((c) => String(r[c.key] ?? ''))]);

  autoTable(doc, {
    startY: description ? 152 : 140,
    head,
    body,
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 8.5,
      cellPadding: 5,
      textColor: [20, 20, 20],
      lineColor: [120, 120, 120],
      lineWidth: 0.4,
      overflow: 'linebreak',
    },
    headStyles: {
      fillColor: [235, 235, 235],
      textColor: [15, 15, 15],
      fontStyle: 'bold',
      halign: 'left',
    },
    columnStyles: {
      0: { cellWidth: 28, halign: 'center' },
    },
    margin: { left: 40, right: 40, bottom: 85 },
  });

  // Official Signature Block on the final page (matching MSWDO templates)
  const finalY = Math.min((doc.lastAutoTable?.finalY || 220) + 36, pageHeight - 75);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);

  doc.text('Prepared by:', 50, finalY);
  doc.line(50, finalY + 28, 220, finalY + 28);
  doc.setFont('helvetica', 'bold');
  doc.text('Name and Signature', 50, finalY + 40);

  const rightSigX = pageWidth - 220;
  doc.setFont('helvetica', 'normal');
  doc.text('Noted by:', rightSigX, finalY);
  if (notedBy && String(notedBy).trim()) {
    doc.setFont('helvetica', 'bold');
    doc.text(String(notedBy).trim(), rightSigX, finalY + 23);
  }
  doc.line(rightSigX, finalY + 28, pageWidth - 50, finalY + 28);
  doc.setFont('helvetica', 'bold');
  doc.text('MSWDO', rightSigX, finalY + 40);

  const dateStr = new Date().toISOString().slice(0, 10);
  const brgySlug = String(filters.barangay || 'all').replace(/[^a-zA-Z0-9_-]+/g, '_');
  const filename = `${filenamePrefix}_${brgySlug}_${dateStr}.pdf`;
  doc.save(filename);
  return filename;
}
