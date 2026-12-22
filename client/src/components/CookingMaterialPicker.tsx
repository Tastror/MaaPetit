import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import clsx from 'clsx';
import { useTranslation } from 'react-i18next';
import { ChevronDown } from 'lucide-react';
import { useDropdownPosition } from './ui/SelectDropdown';

type MaterialPickerProps = {
  options: { value: string; label: string }[];
  ariaLabel: string;
  disabled: boolean;
  onChange: (id: string) => void;
};

export function CookingMaterialPicker({ options, ariaLabel, disabled, onChange }: MaterialPickerProps) {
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
  const search = query.trim().toLowerCase();
  const visible = open ? options.filter(({ label }) => label.toLowerCase().includes(search)) : [];
  return (
    <>
      <button
        type="button" ref={triggerRef} disabled={disabled} aria-label={ariaLabel}
        className="mp-select-trigger mp-control-sm inline-flex max-w-60 items-center gap-2"
        aria-expanded={open} aria-controls={open ? id : undefined}
        onClick={() => open ? close() : setOpen(true)}
      >
        <span className="truncate text-text-muted">{ariaLabel}</span>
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
            {!visible.length && <p className="px-2 py-1.5 text-text-muted">{t('cookingWorkbench.slotPickerEmpty')}</p>}
            {visible.map(({ value, label }) => (
              <button
                key={value} type="button" data-autocook-reserve-option={value}
                className="w-full break-words rounded-md px-2 py-1.5 text-left text-text-primary hover:bg-bg-hover"
                onClick={() => { onChange(value); close(); }}
              >
                {label}
              </button>
            ))}
          </div>
        </div>, document.body,
      )}
    </>
  );
}
