import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import clsx from 'clsx';
import { useTranslation } from 'react-i18next';
import { Check, ChevronDown } from 'lucide-react';
import { useDropdownPosition } from './ui/SelectDropdown';
import { slotIds } from '@/utils/cookingAutoCookPlan';
import type { SlotMaterial } from '@/utils/cookingPlanOption';

export function CookingFishPicker({ value, options, ariaLabel, onChange, disabled }: {
  value: SlotMaterial;
  options: { value: string; label: string }[];
  ariaLabel: string;
  onChange: (value: SlotMaterial) => void;
  disabled: boolean;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const id = useId();
  const close = useCallback(() => {
    setOpen(false);
    setQuery('');
  }, []);
  useEffect(() => { if (disabled) close(); }, [disabled, close]);
  const { position, portalZClass } = useDropdownPosition({
    open, triggerRef, menuRef, onClose: close, minWidth: 225, maxMenuHeight: 320, align: 'start',
  });
  const selected = slotIds(value);
  const labels = selected.map((key) => options.find((option) => option.value === key)?.label ?? key);
  const toggle = (key: string) => {
    if (!key) {
      onChange(null);
      close();
      return;
    }
    const next = selected.includes(key) ? selected.filter((item) => item !== key) : [...selected, key];
    onChange(next.length > 1 ? next : next[0] ?? null);
  };
  return (
    <>
      <button
        type="button" ref={triggerRef} disabled={disabled} aria-label={ariaLabel}
        className="mp-select-trigger mp-control-sm inline-flex max-w-60 items-center gap-2"
        aria-expanded={open} aria-controls={open ? id : undefined} data-mp-tooltip={labels.join('、') || undefined}
        onClick={() => open ? close() : setOpen(true)}
      >
        <span className="truncate">{labels.slice(0, 2).join('、') || options[0].label}</span>
        {labels.length > 2 && <span className="tabular-nums">+{labels.length - 2}</span>}
        <ChevronDown className="h-3.5 w-3.5 shrink-0" />
      </button>
      {open && !disabled && position && createPortal(
        <div
          ref={menuRef} id={id} role="group" aria-label={ariaLabel} data-mp-select-menu="true"
          style={{ top: position.top, bottom: position.bottom, left: position.left, width: position.width, maxHeight: position.maxHeight }}
          className={clsx('mxu-overlay-surface fixed flex flex-col rounded-panel border border-border-strong bg-bg-elevated p-1 text-xs shadow-[var(--mp-shadow-popover)]', portalZClass)}
        >
          <input
            type="search" className="mp-input mp-control-sm mb-1 shrink-0" value={query}
            placeholder={t('cookingWorkbench.inventorySearch')} aria-label={t('cookingWorkbench.inventorySearch')}
            onChange={(event) => setQuery(event.target.value)}
          />
          <div className="overflow-y-auto">
            {options.filter((option) => !option.value || option.label.toLowerCase().includes(query.trim().toLowerCase())).map((option) => {
              const checked = option.value ? selected.includes(option.value) : !selected.length;
              return (
                <button
                  key={option.value} type="button" aria-pressed={checked} data-autocook-fish={option.value}
                  className={clsx('flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left hover:bg-bg-hover', checked ? 'bg-accent/10 text-accent' : 'text-text-primary')}
                  onClick={() => toggle(option.value)}
                >
                  {option.label}
                  {checked && <Check className="h-4 w-4 shrink-0" />}
                </button>
              );
            })}
          </div>
        </div>, document.body,
      )}
    </>
  );
}
