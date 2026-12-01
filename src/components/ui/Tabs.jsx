/**
 * Shared Tabs (segmented control) with WCAG AA active/inactive/hover/focus-visible/disabled states.
 */
export default function Tabs({
  items = [], // [{ key, label, badge?, disabled? }]
  value,
  onChange,
  className = '',
}) {
  return (
    <div className={`flex flex-wrap gap-2 ${className}`} role="tablist">
      {items.map((item) => {
        const isActive = value === item.key;
        return (
          <button
            key={item.key}
            type="button"
            role="tab"
            aria-selected={isActive}
            disabled={Boolean(item.disabled)}
            onClick={() => onChange(item.key)}
            className={`px-4 py-2 rounded-xl text-xs font-bold border transition-colors inline-flex items-center gap-2 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-ui-focus focus-visible:ring-offset-1 disabled:opacity-50 disabled:cursor-not-allowed ${
              isActive
                ? 'bg-brand-forest text-white border-brand-forest hover:bg-brand-forest-deep shadow-xs'
                : 'bg-ui-surface text-ui-ink border-ui-border hover:bg-ui-surface-subtle hover:border-ui-border-strong'
            }`}
          >
            <span>{item.label}</span>
            {item.badge > 0 && (
              <span
                className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${
                  isActive ? 'bg-brand-yellow text-ui-ink' : 'bg-status-warn-bg text-status-warn border border-status-warn-border'
                }`}
              >
                {item.badge} pending
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
