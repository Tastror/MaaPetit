import { useState, type ReactNode } from 'react';
import { ChevronRight, type LucideIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { DialogFrame } from './DialogFrame';

interface MiniGameOptionProps {
  title: string;
  summary: string;
  icon: LucideIcon;
  status?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}

export function MiniGameOption({ title, summary, icon: Icon, status, children, footer }: MiniGameOptionProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        className="flex w-full items-center gap-3 px-4 py-3.5 text-left hover:bg-bg-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
      >
        <span className="mp-accent-tint shrink-0 rounded-lg p-2"><Icon size={18} aria-hidden /></span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium text-text-primary">{title}</span>
          <span className="mt-0.5 block text-xs leading-5 text-text-secondary">{summary}</span>
        </span>
        {status}
        <ChevronRight className="shrink-0 text-text-muted" size={16} aria-hidden />
      </button>
      {open && (
        <DialogFrame open title={title} width={580} closeLabel={t('common.close')}
          onClose={() => setOpen(false)} footer={footer}>
          {children}
        </DialogFrame>
      )}
    </>
  );
}
