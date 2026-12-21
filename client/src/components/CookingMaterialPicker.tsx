import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import clsx from 'clsx';
import { useTranslation } from 'react-i18next';
import { Check, ChevronDown } from 'lucide-react';
import { useDropdownPosition } from './ui/SelectDropdown';
import { FOLLOW_PREVIOUS, slotIds } from '@/utils/cookingAutoCookPlan';
import type { SlotMaterial } from '@/utils/cookingPlanOption';

type MaterialPickerProps = {
  options: { value: string; label: string }[];
  ariaLabel: string;
  disabled: boolean;
} & (
  | { mode: 'fish'; value: SlotMaterial; onChange: (value: SlotMaterial) => void }
  | { mode: 'reserve'; onChange: (id: string) => void }
);

export function CookingMaterialPicker(props: MaterialPickerProps) {
  const { options, ariaLabel, disabled } = props;
  const { t } = useTranslation();
  // 打开时确定置顶项，连续勾选或取消时不移动鼠标下的行。
  const [pinned, setPinned] = useState<ReadonlySet<string> | null>(null);
  const open = pinned !== null;
  const [query, setQuery] = useState('');
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const id = useId();
  const close = useCallback(() => {
    setPinned(null);
    setQuery('');
  }, []);
  useEffect(() => { if (disabled) close(); }, [disabled, close]);
  const { position, portalZClass } = useDropdownPosition({
    open, triggerRef, menuRef, onClose: close, minWidth: 225, maxMenuHeight: 320, align: 'start',
  });
  const selected = props.mode === 'fish' ? slotIds(props.value) : [];
  const search = query.trim().toLowerCase();
  const visible = pinned
    ? options.filter((option) => !option.value || option.label.toLowerCase().includes(search))
      .sort((a, b) => Number(pinned.has(b.value)) - Number(pinned.has(a.value)))
    : [];
  const labels = selected.map((key) => options.find((option) => option.value === key)?.label ?? key);
  const placeholder = options.find((option) => !option.value)?.label ?? ariaLabel;
  const toggle = (key: string) => {
    if (props.mode === 'reserve') {
      props.onChange(key);
      close();
      return;
    }
    if (!key || key === FOLLOW_PREVIOUS) {
      props.onChange(key || null);
      close();
      return;
    }
    const current = selected.includes(FOLLOW_PREVIOUS) ? [] : selected;
    const next = current.includes(key) ? current.filter((item) => item !== key) : [...current, key];
    props.onChange(next.length > 1 ? next : next[0] ?? null);
  };
  return (
    <>
      <button
        type="button" ref={triggerRef} disabled={disabled} aria-label={ariaLabel}
        className="mp-select-trigger mp-control-sm inline-flex max-w-60 items-center gap-2"
        aria-expanded={open} aria-controls={open ? id : undefined} data-mp-tooltip={labels.join('、') || undefined}
        onClick={() => open ? close() : setPinned(new Set(selected.length ? selected : ['']))}
      >
        <span className={clsx('truncate', props.mode === 'reserve' && 'text-text-muted')}>{labels.slice(0, 2).join('、') || placeholder}</span>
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
            {!visible.length && <p className="px-2 py-1.5 text-text-muted">{t('cookingWorkbench.noMatch')}</p>}
            {visible.map((option) => {
              const checked = option.value ? selected.includes(option.value) : !selected.length;
              return (
                <button
                  key={option.value} type="button" aria-pressed={props.mode === 'fish' ? checked : undefined}
                  data-autocook-fish={props.mode === 'fish' ? option.value : undefined}
                  data-autocook-reserve-option={props.mode === 'reserve' ? option.value : undefined}
                  className={clsx('flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left hover:bg-bg-hover', checked ? 'bg-accent/10 text-accent' : 'text-text-primary')}
                  onClick={() => toggle(option.value)}
                >
                  <span className="min-w-0 break-words">{option.label}</span>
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
