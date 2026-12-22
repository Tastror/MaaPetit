import clsx from 'clsx';
import { useTranslation } from 'react-i18next';
import { livingItemName, livingLabel, type LivingCatalog, type LivingItem } from '@/utils/livingCatalog';
import { CollectIcon } from '../handbook/CollectIcon';
import { HandbookItemIcon } from '../handbook/HandbookItemIcon';
import type { HandbookLayout } from '../handbook/HandbookUI';
import { livingQualityClass, livingWaySummary } from './livingCardInfo';

/** 家具和服饰图鉴共用的卡片：图标兼收集开关，下面是品质、种类、套组和怎么获得 */
export function LivingCard({ catalog, item, checked, layout, onOpen, onToggle }: {
  catalog: LivingCatalog;
  item: LivingItem;
  checked: boolean;
  layout: HandbookLayout;
  onOpen: (id: string) => void;
  onToggle: (id: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? i18n.language;
  const id = String(item.id);
  const name = livingItemName(item, language);
  const list = layout === 'list';
  return (
    <article
      data-living-card={id}
      className={clsx(
        'relative flex min-w-0 items-center gap-3 rounded-panel border border-border bg-bg-elevated shadow-[var(--mp-card-shadow)] transition-colors hover:border-border-strong',
        list ? 'px-3.5 py-2' : 'p-3.5',
      )}
    >
      <CollectIcon
        checked={checked}
        label={`${t('handbook.markOwned')} · ${name}`}
        onToggle={() => onToggle(id)}
        className={clsx(
          'inline-flex shrink-0 items-center justify-center overflow-hidden rounded-panel border p-1',
          list ? 'size-12' : 'size-[72px]',
          livingQualityClass(item.quality),
        )}
      >
        <HandbookItemIcon name={item.name} size={list ? 40 : 64} className="!bg-transparent" />
      </CollectIcon>
      <div className={clsx('min-w-0 flex-1', list ? 'flex flex-wrap items-center gap-x-3 gap-y-1' : 'flex flex-col gap-1')}>
        <button
          type="button"
          onClick={() => onOpen(id)}
          className={clsx(
            'truncate text-left text-body font-bold text-text-primary after:absolute after:inset-0 after:rounded-panel',
            list && 'min-w-[180px]',
          )}
        >
          {name}
        </button>
        <span className="flex flex-wrap items-center gap-1">
          <span className={clsx('rounded-xs border px-[5px] text-caption font-semibold', livingQualityClass(item.quality))}>
            {t(`handbook.living.qualities.${item.quality}`)}
          </span>
          <span className="rounded-xs bg-bg-panel px-[5px] py-px text-caption text-text-secondary">
            {livingLabel(item.sub ?? catalog.kindName(item.kind), language)}
          </span>
          {item.set && (
            <span className="rounded-xs bg-bg-panel px-[5px] py-px text-caption text-text-secondary">
              {livingLabel(item.set, language)}
            </span>
          )}
        </span>
        <span className={clsx('text-caption text-text-secondary', list ? 'ml-auto' : 'line-clamp-2')} data-living-way>
          {livingWaySummary(item, language, t)}
        </span>
      </div>
    </article>
  );
}
