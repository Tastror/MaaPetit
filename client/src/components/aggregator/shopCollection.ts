/**
 * 格连商店的「只看没收集的」：按名字对照家具图鉴和服饰图鉴里标的收集记录。
 *
 * 图鉴里没有的物品（种子、杂货、路面等）判断不了，不算没收集。
 */
import { useEffect, useMemo, useState } from 'react';
import { WORKBENCH_PROGRESS_RELOAD_EVENT } from '@/hooks/useSaveWorkbenchProgress';
import type { AggregatorItem } from '@/market/contract';
import { readKnownProgress } from '@/utils/handbook';
import type { LivingCatalog, LivingCatalogId } from '@/utils/livingCatalog';

export interface ShopCollection {
  /** 图鉴里有、还没标成已收集的物品名 */
  missing: ReadonlySet<string>;
  /** 一件都没标过的图鉴：里面的物品会全部算成没收集 */
  unmarked: readonly LivingCatalogId[];
}

type Catalog = Pick<LivingCatalog, 'id' | 'items' | 'ids' | 'progressKey'>;

export function readShopCollection(catalogs: readonly Catalog[]): ShopCollection {
  const missing = new Set<string>();
  const unmarked: LivingCatalogId[] = [];
  for (const { id, items, ids, progressKey } of catalogs) {
    const owned = readKnownProgress(progressKey, ids);
    if (!owned.size) unmarked.push(id);
    for (const item of items) if (!owned.has(String(item.id))) missing.add(item.name);
  }
  return { missing, unmarked };
}

export function isUncollected(item: AggregatorItem, collection: ShopCollection): boolean {
  return collection.missing.has(String(item.item_name ?? '').trim());
}

/** 打开开关时才加载两份物品表；加载完之前是 null。收集记录变了会跟着更新 */
export function useShopCollection(enabled: boolean): ShopCollection | null {
  const [catalogs, setCatalogs] = useState<readonly Catalog[] | null>(null);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    void Promise.all([import('@/utils/furnitureCatalog'), import('@/utils/clothingCatalog')])
      .then(([{ furnitureCatalog }, { clothingCatalog }]) => {
        if (active) setCatalogs([furnitureCatalog, clothingCatalog]);
      });
    const reload = () => setRevision((value) => value + 1);
    window.addEventListener(WORKBENCH_PROGRESS_RELOAD_EVENT, reload);
    window.addEventListener('storage', reload);
    return () => {
      active = false;
      window.removeEventListener(WORKBENCH_PROGRESS_RELOAD_EVENT, reload);
      window.removeEventListener('storage', reload);
    };
  }, [enabled]);

  return useMemo(
    () => (enabled && catalogs ? readShopCollection(catalogs) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- revision 表示收集记录变了，要重新读
    [enabled, catalogs, revision],
  );
}
