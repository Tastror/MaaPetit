/**
 * 按中文名找一件家具或服饰。友邻手册里只有名字，不知道它在哪一份图鉴里。
 *
 * 两份资料比较大，用到时才加载；没加载完或加载失败时，名字照常显示，只是不能点开。
 */
import { useEffect, useState } from 'react';
import type { LivingCatalog, LivingItem } from './livingCatalog';

export interface LivingEntry {
  catalog: LivingCatalog;
  item: LivingItem;
}

export type LivingEntries = ReadonlyMap<string, LivingEntry>;

const NONE: LivingEntries = new Map();
let loading: Promise<LivingEntries> | null = null;

export function loadLivingEntries(): Promise<LivingEntries> {
  loading ??= Promise.all([import('./furnitureCatalog'), import('./clothingCatalog')])
    .then(([{ furnitureCatalog }, { clothingCatalog }]) => new Map(
      [furnitureCatalog, clothingCatalog].flatMap((catalog) =>
        catalog.items.map((item) => [item.name, { catalog, item }] as const)),
    ))
    .catch((error) => {
      loading = null; // 下次打开时再试
      throw error;
    });
  return loading;
}

/** `active` 为真时开始加载；加载完之前是空表 */
export function useLivingEntries(active: boolean): LivingEntries {
  const [entries, setEntries] = useState(NONE);
  useEffect(() => {
    if (!active || entries !== NONE) return;
    let stale = false;
    loadLivingEntries().then((loaded) => { if (!stale) setEntries(loaded); }, () => {});
    return () => { stale = true; };
  }, [active, entries]);
  return entries;
}
