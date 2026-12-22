/**
 * 《星布谷地》（Petit Planet）全量材料价格目录，和料理槽位能放哪些材料。
 *
 * 数据源（与 Python/Rust 端共享同一份 JSON）：`resource/data/material_prices.json`，616 条材料的回收价
 * （生物含 1/2/3 星三档）与商店购买价。
 */

import rawMaterialPrices from '@resource-data/material_prices.json';
import type { CookingApplianceId, IngredientId, IngredientSlot } from './cuisineRecipes';

export type MaterialCategory =
  | 'aquatic'
  | 'coastal'
  | 'terrestrial'
  | 'crop'
  | 'flower'
  | 'forage'
  | 'env_plant'
  | 'material';

/** 游戏内原始品质档：0=基础/瘦小/普通生物，1=普通作物/进阶花/常规材料，2=特优(紫)，3=顶级(金) */
export type MaterialQuality = 0 | 1 | 2 | 3;

export type MaterialStar = 1 | 2 | 3;

export interface MaterialPriceEntry {
  readonly id: number;
  readonly name: string;
  readonly category: MaterialCategory;
  readonly quality: MaterialQuality;
  /** 回收价（碎钱）：无星级材料为 [基础价]，生物类为 [1星, 2星, 3星] */
  readonly sellPrices: readonly [number] | readonly [number, number, number];
  /** 商店购买价（碎钱），仅肉/蛋/奶等商店直售材料有值 */
  readonly buyPrice?: number;
  /** 可匹配的料理槽位标签 ID（与 cuisineRecipes.ts 的 IngredientId 对齐） */
  readonly cookingTags?: readonly IngredientId[];
  /** 中文名无声调全拼（小写，用于搜索） */
  readonly pinyin: string;
  /** 中文名拼音首字母串（小写，用于搜索） */
  readonly pinyinInitials: string;
}

/** 单道菜的用户自定义槽位选择：槽位下标（字符串键） -> 材料 ID */
export type SlotSelections = Record<string, number>;

interface RawMaterialPricesFile {
  readonly version: string;
  readonly items: readonly MaterialPriceEntry[];
}

const dataset = rawMaterialPrices as unknown as RawMaterialPricesFile;

export const MATERIAL_PRICES: ReadonlyArray<MaterialPriceEntry> = dataset.items;

const MATERIAL_BY_ID = new Map<number, MaterialPriceEntry>(
  MATERIAL_PRICES.map((entry) => [entry.id, entry]),
);

const MATERIAL_BY_NAME = new Map<string, MaterialPriceEntry>(
  MATERIAL_PRICES.map((entry) => [entry.name, entry]),
);

const COOKABLE_MATERIALS: ReadonlyArray<{
  entry: MaterialPriceEntry;
  tags: ReadonlySet<IngredientId>;
}> = MATERIAL_PRICES.filter((e) => e.cookingTags && e.cookingTags.length > 0).map((entry) => ({
  entry,
  tags: new Set(entry.cookingTags),
}));

/** 按游戏物品 ID 查询材料价格条目 */
export function getMaterialById(id: number): MaterialPriceEntry | undefined {
  return MATERIAL_BY_ID.get(id);
}

/** 按中文名称查询材料价格条目 */
export function getMaterialByName(name: string): MaterialPriceEntry | undefined {
  return MATERIAL_BY_NAME.get(name);
}

/** 获取指定星级的回收价（碎钱）；无星级材料忽略星级返回基础回收价 */
export function getMaterialSellPrice(
  entry: MaterialPriceEntry,
  star: MaterialStar = 1,
): number {
  if (entry.sellPrices.length === 3) {
    return entry.sellPrices[star - 1];
  }
  return entry.sellPrices[0];
}

/** 不能放进榨汁机的食材标签（游戏内实测；荤菜里贝类、蛋能放，奶本来就有榨汁机菜谱在用） */
export const JUICER_BANNED_TAGS: ReadonlySet<IngredientId> = new Set([
  'any_fish',
  'freshwater_fish',
  'sea_fish',
  'any_seafood',
  'crab',
  'shrimp',
  'lobster',
  'sea_urchin',
  'meat',
]);

/**
 * 判断材料是否允许放入指定厨具：
 * 榨汁机不收鱼类（水生生物 `aquatic`）、肉，以及贝类以外的海鲜；贝类带 `any_seafood` 标签，单独放行。
 * 其他厨具不受限。
 */
export function isMaterialAllowedForAppliance(
  entry: MaterialPriceEntry,
  appliance?: CookingApplianceId,
): boolean {
  if (appliance === 'juicer') {
    if (entry.category === 'aquatic') return false;
    if (entry.cookingTags?.includes('shellfish')) return true;
    if (entry.cookingTags?.some((tag) => JUICER_BANNED_TAGS.has(tag))) return false;
  }
  return true;
}

function minQualityOf(slot: IngredientSlot): MaterialQuality {
  if (slot.quality === 'gold') return 3;
  if (slot.quality === 'purple') return 2;
  return 0;
}

/** 按槽位**最低**品质要求筛选（紫槽接受特优与顶级，金槽仅顶级） */
function filterByMinQuality(
  slot: IngredientSlot,
  appliance?: CookingApplianceId,
): readonly MaterialPriceEntry[] {
  const minQuality = minQualityOf(slot);
  const matched: MaterialPriceEntry[] = [];
  for (const { entry, tags } of COOKABLE_MATERIALS) {
    if (entry.quality < minQuality) continue;
    if (!isMaterialAllowedForAppliance(entry, appliance)) continue;
    if (slot.accepts.some((id) => tags.has(id))) {
      matched.push(entry);
    }
  }
  return matched;
}

// 槽位对象在菜谱数据中是稳定的模块常量，用 WeakMap 按厨具缓存计算结果，
// 避免每张卡片每次渲染重复扫描可烹饪材料表。
type SlotCache = WeakMap<IngredientSlot, Map<string, readonly MaterialPriceEntry[]>>;
const SLOT_CANDIDATE_CACHE: SlotCache = new WeakMap();

function readSlotCache(
  cache: SlotCache,
  slot: IngredientSlot,
  appliance?: CookingApplianceId,
): readonly MaterialPriceEntry[] | undefined {
  return cache.get(slot)?.get(appliance ?? '');
}

function writeSlotCache(
  cache: SlotCache,
  slot: IngredientSlot,
  appliance: CookingApplianceId | undefined,
  value: readonly MaterialPriceEntry[],
): void {
  let byAppliance = cache.get(slot);
  if (!byAppliance) {
    byAppliance = new Map();
    cache.set(slot, byAppliance);
  }
  byAppliance.set(appliance ?? '', value);
}

/**
 * 槽位按游戏规则可放入的全部材料（用于选择下拉与自定义校验）：
 * 普通档槽位含所有品质档（含瘦小作物）；紫槽=特优及以上；金槽=顶级；
 * 传入 appliance 时额外按厨具规则过滤（如榨汁机排除鱼类）。
 */
export function getSlotCandidateMaterials(
  slot: IngredientSlot,
  appliance?: CookingApplianceId,
): readonly MaterialPriceEntry[] {
  const cached = readSlotCache(SLOT_CANDIDATE_CACHE, slot, appliance);
  if (cached) return cached;

  let result: readonly MaterialPriceEntry[];
  if (slot.quality !== 'normal') {
    result = filterByMinQuality(slot, appliance);
  } else {
    const matched: MaterialPriceEntry[] = [];
    for (const { entry, tags } of COOKABLE_MATERIALS) {
      if (!isMaterialAllowedForAppliance(entry, appliance)) continue;
      if (slot.accepts.some((id) => tags.has(id))) {
        matched.push(entry);
      }
    }
    result = matched;
  }
  writeSlotCache(SLOT_CANDIDATE_CACHE, slot, appliance, result);
  return result;
}
