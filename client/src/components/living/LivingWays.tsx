import { useTranslation } from 'react-i18next';
import {
  CRAFT_WAY,
  GLENN_WAY,
  livingLabel,
  livingMaterialName,
  livingWays,
  type LivingCatalog,
  type LivingItem,
} from '@/utils/livingCatalog';
import { ShopSearchButton } from '../aggregator/ShopSearchButton';
import { HandbookLink } from '../handbook/HandbookUI';
import { livingWayLabel } from './livingCardInfo';

/** 一件家具或服饰的全部来源：自己做的列出材料，格连商店的可以去聚合站找谁在卖 */
export function LivingWays({ catalog, item, onSearchAggregator }: {
  catalog: LivingCatalog;
  item: LivingItem;
  onSearchAggregator?: (query: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? i18n.language;
  return (
    <ul className="space-y-2">
      {livingWays(item).map((way) => (
        <li key={way} className="flex flex-wrap items-center gap-2 text-sm" data-living-way={way}>
          <span className="font-semibold text-text-primary">{livingWayLabel(way, language, t)}</span>
          {way === CRAFT_WAY && Object.entries(item.craft ?? {}).map(([material, count]) => {
            const name = catalog.materialName(material);
            return (
              <HandbookLink key={material} icon={name}>
                {livingMaterialName(name, language)} ×{count}
              </HandbookLink>
            );
          })}
          {way === GLENN_WAY && (
            <>
              <span className="tabular-nums text-text-secondary">{t('handbook.coinsAmount', { price: item.glenn })}</span>
              {onSearchAggregator && <ShopSearchButton name={item.name} onSearch={onSearchAggregator} />}
            </>
          )}
          {way !== GLENN_WAY && way !== CRAFT_WAY && item.price !== undefined && item.currency && (
            <span className="tabular-nums text-text-secondary">{item.price} {livingLabel(item.currency, language)}</span>
          )}
        </li>
      ))}
    </ul>
  );
}
