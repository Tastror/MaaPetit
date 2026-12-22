import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { CookingHandbookDetail } from '@/components/handbook/CookingHandbookDetail';
import { saleIngredients } from '@/utils/cookingSale';
import {
  CUISINE_RECIPES,
  expandPantrySelection,
  isIngredientAllowedForAppliance,
  type CuisineRecipe,
} from '@/utils/cuisineRecipes';
import { canCookFromInventory } from '@/utils/cuisineRecipeStatus';
import {
  cookingDetails,
  cookingItems,
  recipeUsesItem,
  relatedRecipes,
} from '@/utils/handbookCooking';
import { creatures } from '@/utils/handbookCreatures';
import {
  MATERIAL_PRICES,
  getMaterialByName,
  getSlotCandidateMaterials,
  isMaterialAllowedForAppliance,
} from '@/utils/materialPrices';

function findRecipe(name: string): CuisineRecipe {
  const found = CUISINE_RECIPES.find((r) => r.name === name);
  if (!found) throw new Error(`Recipe not found: ${name}`);
  return found;
}

const FISH_ID_STRINGS = new Set<string>([
  ...creatures.filter((c) => c.kind === 'fish').map((c) => c.id),
  ...MATERIAL_PRICES.filter((m) => m.category === 'aquatic').map((m) => String(m.id)),
]);
const FISH_ID_NUMBERS = new Set<number>([...FISH_ID_STRINGS].map(Number));

describe('juicer recipes exclude fish across data, slot candidates, and handbook', () => {
  it('removes all fish from cookingDetails.slotItems for every juicer recipe while keeping non-fish items price-sorted', () => {
    const juicerRecipes = CUISINE_RECIPES.filter((r) => r.appliance === 'juicer');
    expect(juicerRecipes.length).toBeGreaterThan(0);

    for (const recipe of juicerRecipes) {
      const detail = cookingDetails[recipe.name];
      if (!detail) continue;
      for (const slot of detail.slotItems) {
        const fishInSlot = slot.filter((id) => FISH_ID_STRINGS.has(id));
        expect(fishInSlot, `${recipe.name} should have no fish in slotItems`).toEqual([]);
        const prices = slot.map((id) => cookingItems[id].price);
        expect(prices, `${recipe.name} slotItems must remain price-sorted`).toEqual(
          [...prices].sort((a, b) => a - b),
        );
      }
    }

    expect(cookingDetails['家常什锦饮'].slotItems.map((s) => s.length)).toEqual([202, 202]);
    expect(cookingDetails['珍稀什锦饮'].slotItems.map((s) => s.length)).toEqual([55, 202]);
    expect(cookingDetails['梦幻什锦饮'].slotItems.map((s) => s.length)).toEqual([21, 202]);
    // Coastal/shellfish & crops remain present in juicer mixed drinks
    expect(cookingDetails['家常什锦饮'].slotItems[0]).toContain('43029'); // 珠贝
    expect(cookingDetails['梦幻什锦饮'].slotItems[0][0]).not.toBe('41262'); // 非红鲑
    expect(cookingItems[cookingDetails['梦幻什锦饮'].slotItems[0][0]].price).toBe(150);
  });

  it('enforces single-source appliance predicates for materials and ingredient tags', () => {
    const redSalmon = getMaterialByName('红鲑')!;
    const grassCarp = getMaterialByName('草鱼')!;
    const pearlOyster = getMaterialByName('珠贝')!;
    const apple = getMaterialByName('苹果')!;

    expect(isMaterialAllowedForAppliance(redSalmon, 'juicer')).toBe(false);
    expect(isMaterialAllowedForAppliance(grassCarp, 'juicer')).toBe(false);
    expect(isMaterialAllowedForAppliance(redSalmon, 'pot')).toBe(true);
    expect(isMaterialAllowedForAppliance(redSalmon, 'oven')).toBe(true);
    expect(isMaterialAllowedForAppliance(redSalmon, 'any')).toBe(true);
    expect(isMaterialAllowedForAppliance(redSalmon)).toBe(true);

    expect(isMaterialAllowedForAppliance(pearlOyster, 'juicer')).toBe(true);
    expect(isMaterialAllowedForAppliance(apple, 'juicer')).toBe(true);

    for (const tag of ['any_fish', 'freshwater_fish', 'sea_fish'] as const) {
      expect(isIngredientAllowedForAppliance(tag, 'juicer')).toBe(false);
      expect(isIngredientAllowedForAppliance(tag, 'pot')).toBe(true);
      expect(isIngredientAllowedForAppliance(tag, 'oven')).toBe(true);
    }
    expect(isIngredientAllowedForAppliance('shellfish', 'juicer')).toBe(true);
    expect(isIngredientAllowedForAppliance('meat_dish', 'juicer')).toBe(true);
  });

  it('excludes fish from slot candidates and sale calculation for juicer mixed drinks', () => {
    const redSalmon = getMaterialByName('红鲑')!;
    const bluePearl = getMaterialByName('蓝翼蓝珍珠')!;
    const sole = getMaterialByName('费氏舌鳎')!;
    const apple = getMaterialByName('苹果')!;
    const wheatKing = getMaterialByName('梦幻果王小麦')!;

    for (const name of ['家常什锦饮', '珍稀什锦饮', '梦幻什锦饮'] as const) {
      const recipe = findRecipe(name);
      for (const slot of recipe.ingredients) {
        const candidates = getSlotCandidateMaterials(slot, recipe.appliance);
        expect(candidates.length).toBeGreaterThan(0);
        expect(candidates.some((m) => FISH_ID_NUMBERS.has(m.id)), `${name} candidates`).toBe(false);
      }
    }

    const dreamyDrink = findRecipe('梦幻什锦饮');
    const slot0Candidates = getSlotCandidateMaterials(dreamyDrink.ingredients[0], 'juicer');
    for (const fish of [redSalmon, bluePearl, sole]) {
      expect(slot0Candidates.some((m) => m.id === fish.id)).toBe(false);
    }

    // Cache isolation: querying same IngredientSlot with undefined/pot vs juicer must not alias
    const sharedSlot = dreamyDrink.ingredients[0];
    expect(getSlotCandidateMaterials(sharedSlot, 'pot').some((m) => m.id === redSalmon.id)).toBe(true);
    expect(getSlotCandidateMaterials(sharedSlot, 'juicer').some((m) => m.id === redSalmon.id)).toBe(false);

    // Sale ingredients reject fish on juicer mixed drinks
    expect(saleIngredients(dreamyDrink, { '0': redSalmon.id, '1': apple.id })).toEqual([undefined, apple]);
    expect(saleIngredients(dreamyDrink, { '0': wheatKing.id, '1': apple.id })).toEqual([wheatKing, apple]);
  });

  it('preserves fish for pot/oven mixed dishes and preserves shellfish for 潮汐优格', () => {
    const redSalmon = getMaterialByName('红鲑')!;
    const pearlOyster = getMaterialByName('珠贝')!;

    for (const name of ['梦幻什锦砂锅', '梦幻什锦烧烤'] as const) {
      const recipe = findRecipe(name);
      const slot0 = getSlotCandidateMaterials(recipe.ingredients[0], recipe.appliance);
      expect(slot0.some((m) => m.id === redSalmon.id)).toBe(true);
      expect(cookingDetails[name].slotItems[0]).toContain(String(redSalmon.id));
    }

    const tidalYogurt = findRecipe('潮汐优格');
    expect(tidalYogurt.appliance).toBe('juicer');
    const shellfishCandidates = getSlotCandidateMaterials(tidalYogurt.ingredients[1], tidalYogurt.appliance);
    expect(shellfishCandidates.some((m) => m.id === pearlOyster.id)).toBe(true);
    expect(recipeUsesItem(tidalYogurt, String(pearlOyster.id))).toBe(true);
    expect(recipeUsesItem(tidalYogurt, '41002')).toBe(false);
  });

  it('excludes fish from handbook reverse lookup, related recipes, inventory cookability, and detail HTML', async ({ onTestFinished }) => {
    const previousLanguage = i18n.language;
    onTestFinished(async () => {
      await i18n.changeLanguage(previousLanguage);
    });
    await i18n.changeLanguage('zh-CN');

    const redSalmon = getMaterialByName('红鲑')!;
    const grassCarp = getMaterialByName('草鱼')!;
    const pearlOyster = getMaterialByName('珠贝')!;
    const dreamyDrink = findRecipe('梦幻什锦饮');

    // Enriched juicer recipes reject every fish
    for (const recipe of CUISINE_RECIPES.filter((r) => r.appliance === 'juicer')) {
      for (const fishId of [String(redSalmon.id), String(grassCarp.id)]) {
        expect(recipeUsesItem(recipe, fishId), `${recipe.name} vs ${fishId}`).toBe(false);
      }
    }

    // Fallback branch (no cookingDetails entry) also rejects fish for juicer recipes
    const syntheticGoldOnlyJuicer: CuisineRecipe = {
      ...dreamyDrink,
      id: '测试顶级榨汁饮',
      name: '测试顶级榨汁饮',
      ingredients: [dreamyDrink.ingredients[0]],
    };
    expect(recipeUsesItem(syntheticGoldOnlyJuicer, String(redSalmon.id))).toBe(false);
    expect(recipeUsesItem(syntheticGoldOnlyJuicer, String(grassCarp.id))).toBe(false);
    expect(recipeUsesItem(syntheticGoldOnlyJuicer, String(pearlOyster.id))).toBe(false); // quality 0 < gold
    const syntheticNormalJuicer: CuisineRecipe = {
      ...findRecipe('家常什锦饮'),
      id: '测试家常榨汁饮',
      name: '测试家常榨汁饮',
    };
    expect(recipeUsesItem(syntheticNormalJuicer, String(grassCarp.id))).toBe(false);
    expect(recipeUsesItem(syntheticNormalJuicer, String(pearlOyster.id))).toBe(true);

    // Fish-only dish should not list juicer mixed drinks as related recipes
    const fishSoupRelated = relatedRecipes(findRecipe('时鱼汤')).map((r) => r.name);
    expect(fishSoupRelated).not.toContain('家常什锦饮');
    expect(fishSoupRelated).not.toContain('珍稀什锦饮');
    expect(fishSoupRelated).not.toContain('梦幻什锦饮');

    // Fish-only inventory cannot cook juicer mixed drinks, but can cook pot mixed dishes
    const fishOnlyInventory = {
      items: {
        [String(grassCarp.id)]: [5, 0, 0],
        [String(redSalmon.id)]: [5, 0, 0],
      },
      coverage: 'full' as const,
      updated_at: '2026-12-21T00:00:00Z',
    };
    expect(canCookFromInventory(findRecipe('家常什锦饮'), fishOnlyInventory)).toBe(false);
    expect(canCookFromInventory(findRecipe('珍稀什锦饮'), fishOnlyInventory)).toBe(false);
    expect(canCookFromInventory(dreamyDrink, fishOnlyInventory)).toBe(false);
    expect(canCookFromInventory(findRecipe('家常什锦砂锅'), fishOnlyInventory)).toBe(true);
    expect(canCookFromInventory(findRecipe('梦幻什锦砂锅'), fishOnlyInventory)).toBe(true);

    // Handbook detail page for 梦幻什锦饮 does not render fish candidates
    const html = renderToStaticMarkup(createElement(CookingHandbookDetail, {
      recipe: dreamyDrink,
      owned: new Set<string>(),
      buff: null,
      onToggleOwned: () => {},
      onRecipe: () => {},
      onIngredient: () => {},
    }));
    expect(html).not.toContain('红鲑');
    expect(html).not.toContain('蓝翼蓝珍珠');
    expect(html).not.toContain('费氏舌鳎');
    expect(html).toContain('梦幻果王小麦');
  });

  it('takes only shellfish, eggs and milk among meat ingredients in the juicer', () => {
    const meatDish = MATERIAL_PRICES.filter((m) => m.cookingTags?.includes('meat_dish'));
    const allowed = meatDish.filter((m) => isMaterialAllowedForAppliance(m, 'juicer'));
    const banned = meatDish.filter((m) => !isMaterialAllowedForAppliance(m, 'juicer'));
    expect(allowed.every((m) => m.cookingTags!.some((tag) => ['shellfish', 'egg', 'milk'].includes(tag)))).toBe(true);
    expect(allowed.length).toBe(14); // 贝类 12 种，加蛋、奶
    for (const name of ['草鱼', '梭子蟹', '虎纹对虾', '波纹龙虾', '海胆', '海燕海星', '肉']) {
      expect(banned.map((m) => m.name), name).toContain(name);
    }
    expect(banned.every((m) => isMaterialAllowedForAppliance(m, 'pot') && isMaterialAllowedForAppliance(m, 'oven'))).toBe(true);

    const bannedIds = new Set(banned.map((m) => m.id));
    for (const name of ['家常什锦饮', '珍稀什锦饮', '梦幻什锦饮'] as const) {
      const recipe = findRecipe(name);
      for (const slot of recipe.ingredients) {
        const offered = getSlotCandidateMaterials(slot, recipe.appliance);
        expect(offered.filter((m) => bannedIds.has(m.id)).map((m) => m.name), name).toEqual([]);
      }
      const listed = cookingDetails[name].slotItems.flat();
      expect(listed.filter((id) => bannedIds.has(Number(id))), name).toEqual([]);
      expect(banned.filter((m) => recipeUsesItem(recipe, String(m.id))).map((m) => m.name), name).toEqual([]);
    }
    for (const name of ['珠贝', '蛋', '奶']) {
      expect(cookingDetails['家常什锦饮'].slotItems[0], name).toContain(String(getMaterialByName(name)!.id));
    }

    // A juicer recipe without a cookingDetails entry falls back to tags
    const synthetic: CuisineRecipe = { ...findRecipe('家常什锦饮'), id: '测试荤饮', name: '测试荤饮' };
    expect(banned.filter((m) => recipeUsesItem(synthetic, String(m.id))).map((m) => m.name)).toEqual([]);
  });

  it('drops tags the juicer rejects when expanding the ingredients at hand', () => {
    expect(expandPantrySelection(['any_fish', 'freshwater_fish', 'sea_fish'], 'juicer').size).toBe(0);
    expect(expandPantrySelection(['any_fish'], 'pot').has('meat_dish')).toBe(true);
    for (const pick of ['crab', 'shrimp', 'lobster', 'sea_urchin', 'any_seafood', 'meat'] as const) {
      expect(isIngredientAllowedForAppliance(pick, 'juicer'), pick).toBe(false);
      expect(isIngredientAllowedForAppliance(pick, 'pot'), pick).toBe(true);
      expect(expandPantrySelection([pick], 'juicer').size, pick).toBe(0);
    }
    for (const pick of ['shellfish', 'egg'] as const) {
      expect(expandPantrySelection([pick], 'juicer').has('meat_dish'), pick).toBe(true);
    }
  });
});
