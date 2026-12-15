/**
 * Report Signatories Service
 * Reads `report_noted_by_name` from `public.app_settings` via `get_report_signatories()` RPC
 * (usable under Admin or Teacher JWT) and allows Admin updates via `set_report_signatory()`.
 */
import { supabase } from './supabaseClient.js';

export async function fetchReportSignatories() {
  try {
    const { data, error } = await supabase.rpc('get_report_signatories');
    if (error) throw error;
    return {
      notedBy: String(data?.noted_by || '').trim(),
    };
  } catch {
    return { notedBy: '' };
  }
}

export async function saveReportSignatory(notedByName) {
  const clean = String(notedByName || '').replace(/\s+/g, ' ').trim();
  if (!clean) {
    throw new Error('Signatory name is required.');
  }
  const { data, error } = await supabase.rpc('set_report_signatory', {
    p_noted_by_name: clean,
  });
  if (error) throw error;
  return {
    notedBy: String(data?.noted_by || clean).trim(),
  };
}
