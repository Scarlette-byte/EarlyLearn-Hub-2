import { useState, useEffect, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { supabase } from '../../lib/supabaseClient';
import { cardBox, table, th, td } from '../../lib/ui.js';
import { feedback } from '../ui/index.js';
import Icon from '../Icons.jsx';

function statusBadge(status) {
  switch (status) {
    case 'sent':
      return 'bg-emerald-50 text-emerald-800 border border-emerald-200';
    case 'queued':
    case 'processing':
      return 'bg-amber-50 text-amber-900 border border-amber-200';
    case 'failed':
    case 'dead_letter':
      return 'bg-rose-50 text-rose-800 border border-rose-200';
    default:
      return 'bg-slate-50 text-slate-700 border border-slate-200';
  }
}

export default function AdminEmailLog() {
  const [loading, setLoading] = useState(true);
  const [processing, setProcessing] = useState(false);
  const [rows, setRows] = useState([]);
  const [searchParams, setSearchParams] = useSearchParams();
  const statusFilter = searchParams.get('status') || 'all';
  const setStatusFilter = (val) => {
    const next = new URLSearchParams(searchParams);
    if (!val || val === 'all') next.delete('status');
    else next.set('status', val);
    setSearchParams(next, { replace: true });
  };
  const [bounceUnsubCounts, setBounceUnsubCounts] = useState({ unsubscribed: 0, bouncedOrBlocked: 0 });
  const dailyCap = 250;

  const loadOutbox = useCallback(async () => {
    setLoading(true);
    try {
      const [outboxRes, settingsRes] = await Promise.all([
        supabase
          .from('email_outbox')
          .select('id, recipient_email_masked, event_type, category, status, attempts, max_attempts, last_error, provider, created_at, sent_at')
          .order('created_at', { ascending: false })
          .limit(200),
        supabase
          .from('user_notification_settings')
          .select('delivery_status')
          .neq('delivery_status', 'active'),
      ]);
      if (outboxRes.error) throw outboxRes.error;
      setRows(Array.isArray(outboxRes.data) ? outboxRes.data : []);
      const sRows = Array.isArray(settingsRes.data) ? settingsRes.data : [];
      setBounceUnsubCounts({
        unsubscribed: sRows.filter((s) => s.delivery_status === 'unsubscribed').length,
        bouncedOrBlocked: sRows.filter((s) => ['hard_bounce', 'blocked', 'spam'].includes(s.delivery_status)).length,
      });
    } catch (err) {
      feedback.error({ title: 'Could Not Load Email Log', message: err.message });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadOutbox();
  }, [loadOutbox]);

  async function handleProcessQueueNow() {
    setProcessing(true);
    try {
      const { data, error } = await supabase.functions.invoke('send-notification-emails', { body: {} });
      if (error || data?.error) {
        throw new Error(data?.error || error?.message || 'Worker invocation failed.');
      }
      await loadOutbox();
      feedback.success({
        title: 'Email Queue Processed',
        message: `Processed ${data?.processed ?? 0}: ${data?.sent ?? 0} sent, ${data?.failed ?? 0} failed, ${data?.skipped ?? 0} skipped.`,
      });
    } catch (err) {
      feedback.error({ title: 'Queue Processing Failed', message: err.message });
    } finally {
      setProcessing(false);
    }
  }

  const todayPrefix = new Date().toISOString().slice(0, 10);
  const sentToday = rows.filter(
    (r) => r.status === 'sent' && String(r.sent_at || '').startsWith(todayPrefix)
  ).length;
  const capReached =
    sentToday >= dailyCap ||
    rows.some((r) => r.status === 'queued' && String(r.last_error || '').includes('Daily cap'));

  const counts = rows.reduce(
    (acc, r) => {
      if (r.status === 'queued' || r.status === 'processing') acc.queued += 1;
      else if (r.status === 'sent') acc.sent += 1;
      else if (r.status === 'failed') acc.failed += 1;
      else if (r.status === 'dead_letter') acc.deadLetter += 1;
      return acc;
    },
    { queued: 0, sent: 0, failed: 0, deadLetter: 0 }
  );

  const visibleRows =
    statusFilter === 'all' ? rows : rows.filter((r) => r.status === statusFilter);

  return (
    <div className="space-y-4">
      <div className={cardBox}>
        {capReached && (
          <div className="mb-4 p-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 text-xs font-semibold">
            Daily email cap reached ({sentToday}/{dailyCap} sent today). Remaining queued emails will resume automatically tomorrow.
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h3 className="font-fraunces text-lg font-bold text-dash-ink m-0 flex items-center gap-2">
              <Icon name="mail" size={18} />
              <span>Email Notification Log</span>
            </h3>
            <p className="text-xs text-dash-ink-soft m-0 mt-0.5">
              Outbox delivery status, masked recipient addresses, and failure reasons (message bodies and child PII are never stored here).
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={loadOutbox}
              className="px-3 py-2 rounded-xl bg-ui-surface border border-ui-border text-xs font-semibold cursor-pointer"
            >
              Refresh
            </button>
            <button
              type="button"
              disabled={processing}
              onClick={handleProcessQueueNow}
              className="px-3.5 py-2 rounded-xl bg-brand-forest text-white text-xs font-bold border-none cursor-pointer disabled:opacity-50"
            >
              {processing ? 'Processing...' : 'Process Queue Now'}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 mb-4">
          <div className="p-3 rounded-xl bg-sky-50 border border-sky-200">
            <div className="text-[11px] font-bold text-sky-900">Today vs Cap</div>
            <div className="text-xl font-bold text-sky-950">{sentToday}/{dailyCap}</div>
          </div>
          <div className="p-3 rounded-xl bg-amber-50 border border-amber-200">
            <div className="text-[11px] font-bold text-amber-900">Queued</div>
            <div className="text-xl font-bold text-amber-950">{counts.queued}</div>
          </div>
          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200">
            <div className="text-[11px] font-bold text-emerald-800">Sent (Recent)</div>
            <div className="text-xl font-bold text-emerald-950">{counts.sent}</div>
          </div>
          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200">
            <div className="text-[11px] font-bold text-rose-800">Failed / Dead</div>
            <div className="text-xl font-bold text-rose-950">{counts.failed + counts.deadLetter}</div>
          </div>
          <div className="p-3 rounded-xl bg-slate-100 border border-slate-300">
            <div className="text-[11px] font-bold text-slate-700">Unsubscribed</div>
            <div className="text-xl font-bold text-slate-900">{bounceUnsubCounts.unsubscribed}</div>
          </div>
          <div className="p-3 rounded-xl bg-rose-50/70 border border-rose-200">
            <div className="text-[11px] font-bold text-rose-900">Bounced / Blocked</div>
            <div className="text-xl font-bold text-rose-950">{bounceUnsubCounts.bouncedOrBlocked}</div>
          </div>
        </div>

        <div className="flex items-center gap-2 mb-3 text-xs">
          <label className="font-bold text-dash-ink-soft">Filter Status:</label>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-3 py-1.5 rounded-xl border border-ui-border bg-white text-xs"
          >
            <option value="all">All ({rows.length})</option>
            <option value="queued">Queued</option>
            <option value="sent">Sent</option>
            <option value="failed">Failed</option>
            <option value="dead_letter">Dead Letter</option>
            <option value="skipped">Skipped</option>
          </select>
        </div>

        <div className="overflow-x-auto">
          <table className={table}>
            <thead>
              <tr>
                <th className={th}>Time</th>
                <th className={th}>Event</th>
                <th className={th}>Recipient (Masked)</th>
                <th className={th}>Status</th>
                <th className={th}>Attempts</th>
                <th className={th}>Reason / Provider</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={6} className={`${td} text-center text-ui-ink-muted py-6`}>
                    Loading email outbox...
                  </td>
                </tr>
              ) : visibleRows.length === 0 ? (
                <tr>
                  <td colSpan={6} className={`${td} text-center text-ui-ink-muted py-6`}>
                    No email log entries found.
                  </td>
                </tr>
              ) : (
                visibleRows.map((r) => (
                  <tr key={r.id}>
                    <td className={`${td} whitespace-nowrap text-[11px]`}>
                      {new Date(r.sent_at || r.created_at).toLocaleString()}
                    </td>
                    <td className={`${td} font-mono text-[11px]`}>{r.event_type}</td>
                    <td className={`${td} font-mono text-[11px]`}>{r.recipient_email_masked || '-'}</td>
                    <td className={td}>
                      <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold capitalize ${statusBadge(r.status)}`}>
                        {r.status.replace('_', ' ')}
                      </span>
                    </td>
                    <td className={`${td} text-[11px]`}>
                      {r.attempts}/{r.max_attempts}
                    </td>
                    <td className={`${td} text-[11px] text-rose-700 max-w-xs truncate`} title={r.last_error || r.provider || ''}>
                      {r.last_error || (r.provider ? `via ${r.provider}` : '-')}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
