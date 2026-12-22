import type { TFunction } from 'i18next';
import { CRAFT_WAY, GLENN_WAY, livingLabel, livingWays, UNKNOWN_WAY, type LivingItem } from '@/utils/livingCatalog';

/** 品质的底色：和游戏一样，普通灰、优质蓝、珍稀紫、特等和奇迹金 */
export function livingQualityClass(quality: number): string {
  if (quality >= 4) return 'mp-chip-gold';
  if (quality === 3) return 'mp-chip-purple';
  if (quality === 2) return 'mp-chip-blue';
  return 'border-border bg-bg-panel text-text-secondary';
}

/** 一种来源的叫法 */
export function livingWayLabel(way: string, language: string, t: TFunction): string {
  if (way === CRAFT_WAY) return t('handbook.living.craft');
  if (way === GLENN_WAY) return t('handbook.living.glenn');
  if (way === UNKNOWN_WAY) return t('handbook.living.unknown');
  return livingLabel(way, language);
}

/** 卡片上的一行「怎么获得」：第一种来源，带得出价格的写上价格；还有别的来源时加「等 N 种」 */
export function livingWaySummary(item: LivingItem, language: string, t: TFunction): string {
  const [way, ...rest] = livingWays(item);
  const price = way === GLENN_WAY
    ? t('handbook.coinsAmount', { price: item.glenn })
    : item.price !== undefined && item.currency ? `${item.price} ${livingLabel(item.currency, language)}` : '';
  const text = [livingWayLabel(way, language, t), price].filter(Boolean).join(' · ');
  return rest.length ? t('handbook.living.moreWays', { way: text, count: rest.length }) : text;
}
