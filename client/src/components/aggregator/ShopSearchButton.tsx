import { Navigation } from 'lucide-react';
import { useTranslation } from 'react-i18next';

/** 去聚合站的格连商店频道搜这件东西：花朵、家具、服饰和友邻手册里共用，和聚合站的拜访按钮同一种样式 */
export function ShopSearchButton({ name, onSearch }: { name: string; onSearch: (query: string) => void }) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      onClick={() => onSearch(name)}
      data-shop-search={name}
      data-mp-tooltip={name}
      aria-label={`${t('aggregator.shopSearch')} ${name}`}
      className="relative z-10 inline-flex items-center gap-1 h-6 px-2 rounded-sm border border-[var(--mp-selected-border)] bg-[var(--mp-accent-soft)] text-accent text-xs font-semibold hover:brightness-95 transition-all whitespace-nowrap shrink-0"
    >
      <Navigation className="w-3 h-3 shrink-0" />
      <span>{t('aggregator.tabTitle')}</span>
    </button>
  );
}
