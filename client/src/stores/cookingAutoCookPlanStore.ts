/** 工作台「自动做菜」和「自动探索」页签的方案：本机分开保存，只在各自的页签发起时使用 */
import { create } from 'zustand';
import type { CuisineRecipe } from '@/utils/cuisineRecipes';
import {
  AUTO_COOK_PLAN_KEY,
  AUTO_EXPLORE_PLAN_KEY,
  DEFAULT_AUTO_COOK_PLAN,
  DEFAULT_EXPLORE_PLAN,
  addPlanEntries,
  addPlanEntry,
  asCookPlan,
  asExplorePlan,
  dropPlanGroup,
  explorePlannable,
  plannable,
  loadAutoCookPlan,
  movePlanEntry,
  removePlanEntry,
  saveAutoCookPlan,
  sanitizePlan,
  setPlanMaterial,
  setPlanPortions,
  removeReserve,
  type AutoCookPlan,
  type AutoCookPlanEntry,
  type AutoCookQuality,
  type AutoCookStars,
  type AutoCookTarget,
  type ReserveValue,
} from '@/utils/cookingAutoCookPlan';

export interface AutoCookPlanState {
  plan: AutoCookPlan;
  /** 整份替换方案里的菜（编辑组件改完交回来的） */
  setEntries: (entries: AutoCookPlanEntry[]) => void;
  /** 整份替换保留数量 */
  setReserveAll: (reserve: Record<string, ReserveValue>) => void;
  add: (recipe: string, portions?: number, target?: AutoCookTarget) => void;
  /** 一次加进多道菜，已在清单里的跳过 */
  addMany: (recipes: readonly string[], target?: AutoCookTarget) => void;
  remove: (recipe: string) => void;
  move: (recipe: string, offset: -1 | 1) => void;
  setPortions: (recipe: string, portions: number) => void;
  setMaterial: (recipe: string, slot: number, material: string | null) => void;
  setQuality: (quality: AutoCookQuality) => void;
  setStars: (stars: AutoCookStars) => void;
  /** 设一种食材的保留数量（按星级，见 ReserveEntry）；null 表示从列表里去掉 */
  setReserve: (material: string, value: ReserveValue | null) => void;
  setStopWhenFull: (value: boolean) => void;
  /** 食材组删掉后，从用到它的格子里去掉 */
  dropGroup: (ref: string) => void;
  clear: () => void;
}

/** ``shape`` 在每次保存前整理方案（自动探索：每道菜都只探索）；``accept`` 是能放进来的菜；``defaults`` 是没保存过时的设置 */
function createPlanStore(
  key: string,
  shape: (plan: AutoCookPlan) => AutoCookPlan = (plan) => plan,
  accept: (recipe: CuisineRecipe) => boolean = plannable,
  defaults: AutoCookPlan = DEFAULT_AUTO_COOK_PLAN,
) {
  return create<AutoCookPlanState>()((set, get) => {
    const update = (change: (plan: AutoCookPlan) => AutoCookPlan) => {
      const plan = shape(sanitizePlan(change(get().plan), accept, defaults));
      saveAutoCookPlan(plan, key);
      set({ plan });
    };
    return {
      plan: shape(loadAutoCookPlan(key, accept, defaults)),
      setEntries: (entries) => update((plan) => ({ ...plan, entries })),
      setReserveAll: (reserve) => update((plan) => ({ ...plan, reserve })),
      add: (recipe, portions, target = 'cook') =>
        update((plan) => ({ ...plan, entries: addPlanEntry(plan.entries, recipe, portions, target) })),
      addMany: (recipes, target = 'cook') =>
        update((plan) => ({ ...plan, entries: addPlanEntries(plan.entries, recipes, target) })),
      remove: (recipe) => update((plan) => ({ ...plan, entries: removePlanEntry(plan.entries, recipe) })),
      move: (recipe, offset) => update((plan) => ({ ...plan, entries: movePlanEntry(plan.entries, recipe, offset) })),
      setPortions: (recipe, portions) =>
        update((plan) => ({ ...plan, entries: setPlanPortions(plan.entries, recipe, portions) })),
      setMaterial: (recipe, slot, material) =>
        update((plan) => ({ ...plan, entries: setPlanMaterial(plan.entries, recipe, slot, material) })),
      setQuality: (maxQuality) => update((plan) => ({ ...plan, maxQuality })),
      setStars: (maxStars) => update((plan) => ({ ...plan, maxStars })),
      setReserve: (material, value) =>
        update((plan) => ({
          ...plan,
          reserve: value === null ? removeReserve(plan.reserve, material) : { ...plan.reserve, [material]: value },
        })),
      setStopWhenFull: (stopWhenFull) => update((plan) => ({ ...plan, stopWhenFull })),
      dropGroup: (ref) => update((plan) => ({ ...plan, entries: dropPlanGroup(plan.entries, ref) })),
      clear: () => update((plan) => ({ ...plan, entries: [] })),
    };
  });
}

export const useAutoCookPlanStore = createPlanStore(AUTO_COOK_PLAN_KEY, asCookPlan);

/** 「自动探索」页签：只放还没学会的菜（也可以是自由烹饪专属的菜），每道只探索 */
export const useExplorePlanStore = createPlanStore(AUTO_EXPLORE_PLAN_KEY, asExplorePlan, explorePlannable, DEFAULT_EXPLORE_PLAN);
