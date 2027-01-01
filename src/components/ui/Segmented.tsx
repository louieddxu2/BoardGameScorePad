import React from 'react';

/** Every option is visible and a tap applies it directly. */
export function Segmented<T extends string>({ label, value, options, onChange, className = '' }: {
  label: string; value: T; options: { value: T; label: string }[]; onChange: (value: T) => void; className?: string;
}) {
  return <div role="radiogroup" aria-label={label}
    className={`flex rounded-lg border border-surface-border bg-surface-alt p-0.5 ${className}`}>
    {options.map(option => {
      const selected = option.value === value;
      return <button key={option.value} type="button" role="radio" aria-checked={selected}
        onClick={() => { if (!selected) onChange(option.value); }}
        className={`flex-1 min-h-[40px] px-2 rounded-md text-sm whitespace-nowrap transition-colors ${selected
          ? 'bg-surface-bg text-txt-primary font-medium shadow-sm' : 'text-txt-secondary hover:bg-surface-hover'}`}>
        {option.label}
      </button>;
    })}
  </div>;
}
