import React from 'react';
import { ChevronRight } from 'lucide-react';

/** One card per section; rows are separated by dividers and explanations live in the footer. */
export function SettingsGroup({ title, footer, children }: { title: string; footer?: string; children: React.ReactNode }) {
  return <div className="space-y-2">
    <h3 className="text-sm font-medium text-txt-secondary px-1">{title}</h3>
    <div className="rounded-xl border border-surface-border bg-surface-bg text-txt-primary divide-y divide-surface-border overflow-hidden">
      {children}
    </div>
    {footer && <p className="text-xs text-txt-muted px-1">{footer}</p>}
  </div>;
}

/** Only rows that open another screen carry the chevron. */
export function NavRow({ icon, label, status, onClick, disabled }: {
  icon: React.ReactNode; label: string; status?: string; onClick: () => void; disabled?: boolean;
}) {
  return <button type="button" disabled={disabled} onClick={onClick}
    className="w-full min-h-[52px] px-4 py-3 flex items-center gap-3 hover:bg-surface-hover disabled:opacity-50 text-left transition-colors">
    {icon}
    <span className="flex-1 min-w-0 font-medium">{label}</span>
    {status && <span className="text-sm text-txt-secondary shrink-0">{status}</span>}
    <ChevronRight size={16} className="text-txt-muted shrink-0" />
  </button>;
}
