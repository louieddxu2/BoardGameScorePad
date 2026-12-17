import React from 'react';
import { Check } from 'lucide-react';

export interface UpwardSelectMenuOption<T extends string> {
  value: T;
  label: string;
}

export interface UpwardSelectMenuAnchor {
  /** Distance from the viewport bottom to the button top; the menu opens above it. */
  bottom: number;
  /** When set, the menu opens below the button instead: its distance from the viewport top. */
  top?: number;
  /** Tallest the menu may be, so it stays on screen; longer lists scroll inside it. */
  maxHeight?: number;
  left: number;
  width: number;
}

interface UpwardSelectMenuProps<T extends string> {
  anchor: UpwardSelectMenuAnchor;
  options: UpwardSelectMenuOption<T>[];
  selectedValue: T;
  onSelect: (value: T) => void;
  onClose: () => void;
  listRef?: React.RefObject<HTMLDivElement>;
  zIndex?: number;
}

const UpwardSelectMenu = <T extends string>({
  anchor,
  options,
  selectedValue,
  onSelect,
  onClose,
  listRef,
  zIndex
}: UpwardSelectMenuProps<T>) => {
  const backdropZIndex = zIndex !== undefined ? zIndex : 60;
  const menuZIndex = zIndex !== undefined ? zIndex + 1 : 70;
  return (
    <>
      <div
        onMouseDown={event => event.stopPropagation()}
        onTouchStart={event => event.stopPropagation()}
        className="fixed inset-0 pointer-events-auto"
        style={{ zIndex: backdropZIndex }}
        onClick={(event) => {
          event.stopPropagation();
          onClose();
        }}
      />
      <div
        ref={listRef}
        onMouseDown={event => event.stopPropagation()}
        onTouchStart={event => event.stopPropagation()}
        className={`fixed bg-surface-bg border border-surface-border rounded-xl shadow-ui-floating overflow-hidden max-h-[50vh] overflow-y-auto overscroll-contain no-scrollbar flex flex-col animate-in zoom-in-95 ${anchor.top === undefined ? 'slide-in-from-bottom-2' : 'slide-in-from-top-2'} duration-200 pointer-events-auto`}
        style={{
          ...(anchor.top === undefined ? { bottom: `${anchor.bottom + 8}px` } : { top: `${anchor.top + 8}px` }),
          left: `${anchor.left}px`,
          width: `${anchor.width}px`,
          ...(anchor.maxHeight !== undefined ? { maxHeight: `${anchor.maxHeight}px` } : {}),
          zIndex: menuZIndex
        }}
        onClick={(event) => event.stopPropagation()}
      >
        {options.map(option => {
          const isSelected = selectedValue === option.value;
          return (
            <button
              key={option.value}
              type="button"
              aria-pressed={isSelected}
              onClick={() => onSelect(option.value)}
              className={`w-full text-left px-3 py-2.5 text-xs font-bold border-b border-surface-border/50 last:border-0 hover:bg-surface-alt flex items-center justify-between gap-2 ${
                isSelected ? 'text-brand-primary bg-brand-primary/10' : 'text-txt-primary'
              }`}
            >
              <span className="truncate">{option.label}</span>
              {isSelected && <Check size={12} className="shrink-0" />}
            </button>
          );
        })}
      </div>
    </>
  );
};

export default UpwardSelectMenu;
