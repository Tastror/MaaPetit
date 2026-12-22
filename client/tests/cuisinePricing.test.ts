import { describe, expect, it } from 'vitest';
import {
  MATERIAL_PRICES,
  getMaterialByName,
  getMaterialSellPrice,
  getSlotCandidateMaterials,
} from '@/utils/materialPrices';
import { CUISINE_RECIPES, filterRecipes, type CuisineRecipe } from '@/utils/cuisineRecipes';

function findRecipe(name: string): CuisineRecipe {
  const found = CUISINE_RECIPES.find((r) => r.name === name);
  if (!found) {
    throw new Error(`Recipe not found: ${name}`);
  }
  return found;
}

describe('materialPrices dataset', () => {
  it('loads all 616 material entries with unique IDs and valid star prices', () => {
    expect(MATERIAL_PRICES.length).toBe(616);
    const ids = new Set(MATERIAL_PRICES.map((m) => m.id));
    expect(ids.size).toBe(MATERIAL_PRICES.length);

    for (const entry of MATERIAL_PRICES) {
      const isCreature =
        entry.category === 'aquatic' ||
        entry.category === 'coastal' ||
        entry.category === 'terrestrial';
      if (isCreature) {
        expect(entry.sellPrices).toHaveLength(3);
        const [s1, s2, s3] = entry.sellPrices as readonly [number, number, number];
        expect(s1).toBeGreaterThan(0);
        expect(s2).toBeGreaterThanOrEqual(s1);
        expect(s3).toBeGreaterThanOrEqual(s2);
      } else {
        expect(entry.sellPrices).toHaveLength(1);
        expect(entry.sellPrices[0]).toBeGreaterThan(0);
      }
    }
  });

  it('resolves 1/2/3 star sell prices for creatures and buyPrice=10 for meat/egg/milk', () => {
    const koi = getMaterialByName('三色锦鲤');
    expect(koi).toBeDefined();
    expect(getMaterialSellPrice(koi!, 1)).toBe(35);
    expect(getMaterialSellPrice(koi!, 2)).toBe(39);
    expect(getMaterialSellPrice(koi!, 3)).toBe(46);

    for (const name of ['肉', '蛋', '奶']) {
      const item = getMaterialByName(name);
      expect(item).toBeDefined();
      expect(getMaterialSellPrice(item!, 1)).toBe(2);
      expect(item!.buyPrice).toBe(10);
    }
  });
});

describe('material pinyin', () => {
  it('has a full pinyin and initials for every material', () => {
    expect(MATERIAL_PRICES.every((m) => /^[a-z]+$/.test(m.pinyin))).toBe(true);
    expect(MATERIAL_PRICES.every((m) => /^[a-z]+$/.test(m.pinyinInitials))).toBe(true);
  });
});

describe('slot candidates', () => {
  it('offers every quality the slot accepts, and nothing else', () => {
    const fish = getSlotCandidateMaterials(findRecipe('时鱼汤').ingredients[0]);
    // 普通 30 + 特优 63 + 顶级 32
    expect(fish.length).toBe(125);
    expect(fish.filter((m) => m.quality === 2).length).toBe(63);
    expect(fish.filter((m) => m.quality === 3).length).toBe(32);
    expect(fish.some((m) => m.name === '甜瓜')).toBe(false);

    const melonTea = findRecipe('甜瓜珍色花茶');
    const melons = getSlotCandidateMaterials(melonTea.ingredients[0]);
    expect(melons.some((m) => m.name === '瘦小甜瓜')).toBe(true);
    expect(melons.some((m) => m.quality === 3)).toBe(true);
    // 紫槽最低要特优：16 种紫花 + 7 种金花（#1447 修正后位于第 2 槽）
    const flowers = getSlotCandidateMaterials(melonTea.ingredients[1]);
    expect(flowers.length).toBe(23);
    expect(flowers.every((m) => m.quality >= 2)).toBe(true);
  });
});

describe('recipe sorting', () => {
  it('sorts by Strength, then by fewer ingredients, and keeps the game order otherwise', () => {
    expect(filterRecipes({})).toEqual([...CUISINE_RECIPES]);
    const sorted = filterRecipes({ sortBy: 'stamina_desc' });
    expect(sorted.length).toBe(CUISINE_RECIPES.length);
    for (let i = 1; i < sorted.length; i++) {
      const [a, b] = [sorted[i - 1], sorted[i]];
      const [sa, sb] = [a.stamina ?? -1, b.stamina ?? -1];
      expect(sa > sb || (sa === sb && a.ingredients.length <= b.ingredients.length), b.name).toBe(true);
    }
  });
});
