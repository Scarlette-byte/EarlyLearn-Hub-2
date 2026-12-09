import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { supabase } from '../lib/supabaseClient.js';
import { translateLegacyRoute } from '../lib/routes.js';
import Icon from './Icons.jsx';

function resolveNotificationLink(n, currentPathname = '') {
  const raw = String(n?.link || '').trim();
  const type = String(n?.type || '').toLowerCase();
  const rolePrefix = currentPathname.startsWith('/teacher')
    ? '/teacher'
    : currentPathname.startsWith('/admin')
      ? '/admin'
      : currentPathname.startsWith('/parent')
        ? '/parent'
        : '';

  // Translate explicit link first so DB-authored role links (e.g. '/teacher/learners', '/teacher/overview') win
  let translatedRaw = '';
  if (raw) {
    const [pathname, search = ''] = raw.split('?');
    translatedRaw = translateLegacyRoute(pathname, search ? `?${search}` : '') || raw;
  }

  let resolved = null;
  if (type === 'parent_pending_approval' || type === 'enrollment_pending') {
    resolved = '/teacher/learners';
  } else if (type === 'topic_posted' || type === 'activity_posted' || type === 'assignment_created') {
    resolved = '/parent/activities';
  } else if (type.startsWith('submission_')) {
    resolved = type === 'submission_received' ? '/teacher/submissions' : '/parent/activities';
  } else if (type === 'material_uploaded') {
    resolved = '/parent/resources';
  } else if (type === 'announcement_posted') {
    resolved = raw.includes('teacher') || rolePrefix === '/teacher' ? '/teacher/announcements' : '/parent/messages';
  } else if (type === 'curriculum_assigned') {
    resolved = '/teacher/assigned-topics';
  } else if (type === 'eccd_published' || type === 'learner_added' || type === 'learner_removed' || type.startsWith('enrollment_')) {
    resolved = '/parent/my-child';
  } else if (type === 'teacher_application') {
    resolved = '/admin/users/teachers';
  } else if (type === 'report_generated') {
    resolved = '/admin/reports';
  } else if (type.startsWith('admin_invite') || type === 'admin_created') {
    resolved = '/admin/users/admins';
  } else if (translatedRaw) {
    resolved = translatedRaw;
  }

  // Prefer explicit DB link if it already matches the logged-in user's active role prefix
  if (rolePrefix && translatedRaw && translatedRaw.startsWith(rolePrefix)) {
    resolved = translatedRaw;
  }

  // Never send a teacher/admin/parent into another role's dashboard on click
  if (rolePrefix && resolved && !resolved.startsWith(rolePrefix)) {
    if (rolePrefix === '/teacher') return '/teacher/overview';
    if (rolePrefix === '/admin') return '/admin/overview';
    if (rolePrefix === '/parent') return '/parent/home';
  }

  return resolved;
}

function getNotificationIcon(type) {
  const t = String(type || '').toLowerCase();
  if (t === 'topic_posted' || t === 'activity_posted' || t === 'assignment_created' || t === 'curriculum_assigned') {
    return { name: 'clipboard', color: 'text-sky-600 bg-sky-50' };
  }
  if (t === 'material_uploaded') return { name: 'book', color: 'text-indigo-600 bg-indigo-50' };
  if (t === 'announcement_posted') return { name: 'megaphone', color: 'text-amber-600 bg-amber-50' };
  if (t.startsWith('submission_')) return { name: 'clipboard-check', color: 'text-emerald-600 bg-emerald-50' };
  if (t === 'parent_pending_approval' || t === 'teacher_application') return { name: 'user-plus', color: 'text-amber-600 bg-amber-50' };
  if (t === 'account_approved' || t === 'enrollment_approved' || t === 'learner_added') return { name: 'check-circle', color: 'text-emerald-600 bg-emerald-50' };
  if (t === 'account_rejected' || t === 'account_suspended' || t === 'enrollment_rejected' || t === 'learner_removed') {
    return { name: 'x-circle', color: 'text-rose-600 bg-rose-50' };
  }
  if (t === 'report_generated' || t === 'eccd_published') return { name: 'bar-chart', color: 'text-violet-600 bg-violet-50' };
  return { name: 'bell', color: 'text-slate-600 bg-slate-100' };
}

function formatRelativeTime(iso) {
  if (!iso) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return 'Just now';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins} ${mins === 1 ? 'minute' : 'minutes'} ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} ${hrs === 1 ? 'hour' : 'hours'} ago`;
  const days = Math.floor(hrs / 24);
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days} days ago`;
  return new Date(iso).toLocaleDateString();
}

function isToday(iso) {
  if (!iso) return false;
  const d = new Date(iso);
  const now = new Date();
  return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
}

/**
 * NotificationBell: displays live unread count badge, Today/Earlier grouped panel,
 * loading skeleton, mark-read / mark-all-read actions, and unobtrusive toast when closed.
 */
export default function NotificationBell({ userId }) {
  const navigate = useNavigate();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [items, setItems] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [toast, setToast] = useState(null);
  const openRef = useRef(open);
  openRef.current = open;

  useEffect(() => {
    if (!userId) return;
    let active = true;

    async function load() {
      setLoading(true);
      const [{ data }, { count }] = await Promise.all([
        supabase
          .from('notifications')
          .select('id, type, title, body, link, read_at, created_at')
          .eq('user_id', userId)
          .order('created_at', { ascending: false })
          .limit(30),
        supabase
          .from('notifications')
          .select('id', { count: 'exact', head: true })
          .eq('user_id', userId)
          .is('read_at', null),
      ]);
      if (!active) return;
      if (Array.isArray(data)) setItems(data);
      if (typeof count === 'number') setUnreadCount(count);
      setLoading(false);
    }

    load();

    const channel = supabase
      .channel(`notifications:${userId}:${Math.random().toString(36).slice(2, 8)}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'notifications', filter: `user_id=eq.${userId}` },
        (payload) => {
          if (!payload.new) return;
          setItems((prev) => {
            if (prev.some((x) => x.id === payload.new.id)) return prev;
            return [payload.new, ...prev].slice(0, 30);
          });
          if (!payload.new.read_at) {
            setUnreadCount((c) => c + 1);
          }
          if (!openRef.current) {
            setToast(payload.new);
          }
        }
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'notifications', filter: `user_id=eq.${userId}` },
        (payload) => {
          if (!payload.new) return;
          setItems((prev) => prev.map((item) => (item.id === payload.new.id ? payload.new : item)));
        }
      )
      .subscribe();

    return () => {
      active = false;
      supabase.removeChannel(channel);
    };
  }, [userId]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4500);
    return () => clearTimeout(t);
  }, [toast]);

  const grouped = useMemo(() => {
    const today = [];
    const earlier = [];
    for (const n of items) {
      if (isToday(n.created_at)) today.push(n);
      else earlier.push(n);
    }
    return { today, earlier };
  }, [items]);

  async function markRead(n) {
    if (!n.read_at) {
      const now = new Date().toISOString();
      setItems((prev) => prev.map((item) => (item.id === n.id ? { ...item, read_at: now } : item)));
      setUnreadCount((c) => Math.max(0, c - 1));
      await supabase.from('notifications').update({ read_at: now }).eq('id', n.id);
    }
    const dest = resolveNotificationLink(n, location.pathname);
    if (dest) {
      setOpen(false);
      navigate(dest);
    }
  }

  async function markAllRead() {
    if (!userId || unreadCount === 0) return;
    const now = new Date().toISOString();
    setItems((prev) => prev.map((item) => (item.read_at ? item : { ...item, read_at: now })));
    setUnreadCount(0);
    await supabase
      .from('notifications')
      .update({ read_at: now })
      .eq('user_id', userId)
      .is('read_at', null);
  }

  function renderItem(n) {
    const iconMeta = getNotificationIcon(n.type);
    return (
      <li key={n.id}>
        <button
          type="button"
          onClick={() => markRead(n)}
          className={`w-full text-left p-2.5 rounded-xl border transition-colors cursor-pointer flex items-start gap-2.5 ${
            n.read_at
              ? 'bg-white border-transparent hover:bg-slate-50'
              : 'bg-amber-50/70 border-amber-200 hover:bg-amber-50'
          }`}
        >
          <span className={`shrink-0 w-8 h-8 rounded-lg flex items-center justify-center ${iconMeta.color}`}>
            <Icon name={iconMeta.name} size={15} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block font-bold text-xs text-slate-800 truncate">{n.title}</span>
            {n.body && <span className="block text-[11px] text-slate-600 mt-0.5 line-clamp-2">{n.body}</span>}
            <span className="block text-[10px] text-slate-400 mt-1">{formatRelativeTime(n.created_at)}</span>
          </span>
        </button>
      </li>
    );
  }

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => {
          setOpen((v) => !v);
          setToast(null);
        }}
        aria-label="Notifications"
        className="relative p-2 rounded-xl bg-white/80 hover:bg-white border border-[#E5DCC9] text-slate-700 cursor-pointer"
      >
        <Icon name="bell" size={18} />
        {unreadCount > 0 && (
          <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-500 text-white text-[10px] font-bold flex items-center justify-center">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {toast && !open && (
        <button
          type="button"
          onClick={() => {
            const item = toast;
            setToast(null);
            markRead(item);
          }}
          className="fixed bottom-4 right-4 z-50 max-w-[calc(100vw-2rem)] sm:max-w-xs text-left p-3 rounded-2xl bg-white border border-[#E5DCC9] shadow-lg flex items-start gap-2.5 cursor-pointer"
        >
          <span className={`shrink-0 w-7 h-7 rounded-lg flex items-center justify-center ${getNotificationIcon(toast.type).color}`}>
            <Icon name={getNotificationIcon(toast.type).name} size={14} />
          </span>
          <span className="min-w-0">
            <span className="block text-xs font-bold text-slate-800 truncate">{toast.title}</span>
            {toast.body && <span className="block text-[11px] text-slate-600 line-clamp-1">{toast.body}</span>}
          </span>
        </button>
      )}

      {open && (
        <div className="absolute right-0 mt-2 w-[min(22rem,calc(100vw-1.5rem))] max-h-[75vh] overflow-y-auto rounded-2xl bg-white border border-[#E5DCC9] shadow-xl z-50 p-3">
          <div className="flex items-center justify-between pb-2 mb-2 border-b border-[#F0EBE0]">
            <span className="font-bold text-xs text-slate-800">Notifications</span>
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={markAllRead}
                className="text-[11px] font-semibold text-sky-700 hover:underline bg-transparent border-none cursor-pointer"
              >
                Mark all as read
              </button>
            )}
          </div>

          {loading ? (
            <div className="space-y-2 py-2">
              {[1, 2, 3].map((i) => (
                <div key={i} className="h-12 rounded-xl bg-slate-100 animate-pulse" />
              ))}
            </div>
          ) : items.length === 0 ? (
            <p className="text-xs text-slate-500 py-6 text-center m-0">No notifications yet.</p>
          ) : (
            <div className="space-y-3">
              {grouped.today.length > 0 && (
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 px-1 mb-1">Today</div>
                  <ul className="space-y-1.5 m-0 p-0 list-none">{grouped.today.map(renderItem)}</ul>
                </div>
              )}
              {grouped.earlier.length > 0 && (
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 px-1 mb-1">Earlier</div>
                  <ul className="space-y-1.5 m-0 p-0 list-none">{grouped.earlier.map(renderItem)}</ul>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
