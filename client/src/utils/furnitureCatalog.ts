/** 家具图鉴的资料。家具自己的功能（制作材料、蓝图清单）也从这里取 */
import data from '@/data/handbook/furniture.json';
import { createLivingCatalog, type LivingCatalogData, type LivingGroup } from './livingCatalog';

const catalogData = data as unknown as LivingCatalogData;

/** 大类按资料里的顺序 */
const groups = new Map<string, string[]>();
for (const [kind, { group }] of Object.entries(catalogData.kinds)) {
  if (group) groups.set(group, [...(groups.get(group) ?? []), kind]);
}

export const furnitureCatalog = createLivingCatalog(
  'furniture',
  catalogData,
  [...groups].map(([id, kinds]): LivingGroup => ({ id, kinds })),
);
