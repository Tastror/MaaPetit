import * as React from 'react';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SelectDropdownProps } from '@/components/ui/SelectDropdown';
import type { IngredientGroup, IngredientGroupChange } from '@/services/ingredientGroupService';
import { makeWorkbenchDom, type WorkbenchElement } from './stubs/workbenchDom';

const backend = vi.hoisted(() => ({ groups: [] as { id: string; name: string; items: { id: string; max_stars?: 1 | 2 | 3 }[] }[], fail: false }));
vi.mock('@/services/hostClient', () => ({ watchJournal: () => () => {} }));
vi.mock('@/services/ingredientGroupService', () => ({
  fetchIngredientGroups: async () => ({ groups: structuredClone(backend.groups) }),
  updateIngredientGroups: async (changes: Record<string, IngredientGroupChange>) => {
    if (backend.fail) throw new Error('磁盘已满');
    for (const [id, change] of Object.entries(changes)) {
      const at = backend.groups.findIndex((group) => group.id === id);
      if (!change) backend.groups.splice(at, at < 0 ? 0 : 1);
      else if (at < 0) backend.groups.push({ id, ...change });
      else backend.groups[at] = { id, ...change };
    }
    return { groups: structuredClone(backend.groups) };
  },
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      params ? `${key}(${Object.entries(params).map(([k, v]) => `${k}=${String(v)}`).join(',')})` : key,
    i18n: { language: 'zh-CN', resolvedLanguage: 'zh-CN' },
  }),
}));
vi.mock('@/components/ui/SelectDropdown', () => ({
  SelectDropdown: (props: SelectDropdownProps) =>
    React.createElement('div', { 'data-select': props.ariaLabel, 'data-value': props.value },
      props.options.map((option) =>
        React.createElement('button', { key: option.value, 'data-option': option.value, onClick: () => props.onChange(option.value) }, option.label))),
}));
vi.mock('@/components/ui/DialogFrame', () => ({
  DialogFrame: ({ open, title, children, footer }: { open: boolean; title: React.ReactNode; children: React.ReactNode; footer?: React.ReactNode }) =>
    open ? React.createElement('div', { 'data-dialog': title }, children, footer) : null,
}));
vi.mock('@/components/ConfirmDialog', () => ({
  ConfirmDialog: ({ open, message, onConfirm }: { open: boolean; message: string; onConfirm: () => void }) =>
    open ? React.createElement('button', { 'data-confirm': message, onClick: onConfirm }) : null,
}));

import { IngredientGroupManager } from '@/components/IngredientGroupManager';
import { useAutoCookPlanStore } from '@/stores/cookingAutoCookPlanStore';
import { useIngredientGroupStore } from '@/stores/ingredientGroupStore';
import { dishesUsingGroup, dropPlanGroup, estimateServings, materialShortages, pickLevels, pickStock, resolveSlot, sanitizePlan, slotCandidates } from '@/utils/cookingAutoCookPlan';
import { CUISINE_RECIPES } from '@/utils/cuisineRecipes';
import { groupMembers, listGroups, newGroupId } from '@/utils/ingredientGroups';

const soup = CUISINE_RECIPES.find((recipe) => recipe.name === '时鱼汤')!;
const candidates = slotCandidates(soup)[0];
const [first, second] = ['41002', '41006'];
const custom: IngredientGroup[] = [{ id: 'u-a', name: '下饭鱼', items: [{ id: first, max_stars: 1 }, { id: second }, { id: '30001' }] }];
const members = groupMembers(custom);
const inventory = (items: Record<string, number[]>) => ({ items, source: 'scan' as const, updated_at: null });

describe('ingredient groups in a plan', () => {
  it('lists the user\'s own groups before the built-in ones, sized by the ingredient tags', () => {
    const groups = listGroups(custom);
    expect(groups[0]).toMatchObject({ ref: 'group:u-a', name: '下饭鱼', preset: false });
    const size = (ref: string) => groups.find((group) => group.ref === ref)!.items.length;
    // The agent sizes them by the same tags (tests/test_cooking_groups_next.py).
    expect(size('group:any_fish')).toBe(size('group:freshwater_fish') + size('group:sea_fish'));
    expect(groups.every((group) => group.items.length > 0)).toBe(true);
  });

  it('turns a group into the ingredients that fit the slot, with the looser of two star limits', () => {
    expect(resolveSlot('group:u-a', candidates, members)).toEqual([{ id: first, maxStars: 1 }, { id: second }]);
    expect(resolveSlot(['group:u-a', first], candidates, members)).toEqual([{ id: first }, { id: second }]);
    // A deleted group, or none loaded yet: the game's choice.
    expect(resolveSlot('group:u-gone', candidates, members)).toBeNull();
    expect(resolveSlot(null, candidates, members)).toBeNull();
  });

  it('holds the stock to the star limit together with the reserve', () => {
    const stock = inventory({ [first]: [5, 3, 2] });
    expect(pickStock(stock, { id: first }, { maxStars: 3 })).toBe(10);
    expect(pickStock(stock, { id: first, maxStars: 1 })).toBe(5);
    expect(pickStock(stock, { id: first, maxStars: 2 }, { maxStars: 1 })).toBe(8); // instead of the plan's own range
    expect(pickStock(stock, { id: first, maxStars: 2 }, { reserve: { [first]: { stars: [2, 3], keep: { 2: 1 } } } })).toBe(2);
    expect(pickStock(stock, { id: first, maxStars: 1 }, { reserve: { [first]: { stars: [3], keep: {} } } })).toBe(0);
    expect(pickStock(stock, { id: first, maxStars: 1 }, { reserve: { [first]: 4 } })).toBe(0);
  });

  it('keeps group references when a plan is read, and counts and drops them', () => {
    const { entries } = sanitizePlan({ entries: [
      { recipe: '时鱼汤', portions: 5, materials: [['group:u-a', second], 'group:any_fish'] },
      { recipe: '菌菇汤', portions: 5 },
    ] });
    expect(entries[0].materials).toEqual([['group:u-a', second], 'group:any_fish']);
    expect(dishesUsingGroup(entries, 'group:u-a')).toBe(1);
    expect(dropPlanGroup(entries, 'group:u-a')[0].materials).toEqual([second, 'group:any_fish']);
    expect(dropPlanGroup(entries, 'group:any_fish')[0].materials).toEqual([['group:u-a', second], null]);
  });

  it('counts a group\'s stock in the servings and the shortage check', () => {
    const stock = inventory({ [first]: [5, 3, 2], [second]: [4, 0, 0] });
    const materials = ['group:u-a', 'group:u-a'];
    expect(estimateServings(soup, stock, { groups: members }, materials)).toBe(4); // (5 + 4) / 2
    const picks = materials.map((value) => resolveSlot(value, candidates, members)!);
    expect(materialShortages({ recipe: '时鱼汤', portions: 5, materials }, (pick) => pickLevels(stock, pick), picks))
      .toEqual([{ ids: [first, second], have: 9, need: 10 }]);
  });

  it('checks every slot against the stars it may use when two hold one ingredient to different limits', () => {
    const one = groupMembers([{ id: 'u-a', name: '一星', items: [{ id: first, max_stars: 1 }] }]);
    const materials = ['group:u-a', first];
    const picks = materials.map((value) => resolveSlot(value, candidates, one)!);
    const short = (portions: number, counts: number[]) => {
      const stock = inventory({ [first]: counts });
      return [materialShortages({ recipe: '时鱼汤', portions, materials }, (pick) => pickLevels(stock, pick), picks),
        estimateServings(soup, stock, { groups: one }, materials)];
    };
    // Together they hold 12, but slot 1 may only use the two of 1★ (review of #1446).
    expect(short(5, [2, 10, 0])).toEqual([[{ ids: [first], have: 2, need: 5, maxStars: 1 }], 2]);
    expect(short(5, [5, 5, 0])).toEqual([[], 5]);
    // The 1★ units count once for both.
    expect(short(5, [6, 1, 0])).toEqual([[{ ids: [first], have: 7, need: 10 }], 3]);
  });

  it('makes ids the backend takes', () => {
    expect(newGroupId(new Set())).toMatch(/^u-[a-z0-9]{3,30}$/);
  });
});

let dom: ReturnType<typeof makeWorkbenchDom>;
let root: Root;

beforeEach(async () => {
  dom = makeWorkbenchDom();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('document', dom.document);
  vi.stubGlobal('window', dom.document.defaultView);
  backend.groups = [];
  backend.fail = false;
  useIngredientGroupStore.setState({ groups: null, error: null });
  useAutoCookPlanStore.getState().clear();
  const { createRoot } = await import('react-dom/client');
  root = createRoot(dom.document.body.appendChild(dom.document.createElement('div')) as unknown as HTMLElement);
});

afterEach(async () => {
  await React.act(async () => root.unmount());
  vi.unstubAllGlobals();
});

const at = (attribute: string, value?: string): WorkbenchElement | undefined =>
  dom.document.body.elements().find((element) =>
    value === undefined ? element.getAttribute(attribute) !== null : element.getAttribute(attribute) === value);
const click = (element: WorkbenchElement | undefined) => {
  expect(element).toBeDefined();
  return React.act(async () => element!.click());
};
const type = (element: WorkbenchElement | undefined, value: string) => React.act(async () => element!.input(value));

describe('the ingredient group manager', () => {
  const open = async () => {
    await React.act(async () => useIngredientGroupStore.getState().load());
    await React.act(async () => root.render(React.createElement(IngredientGroupManager, {})));
    await click(at('data-ingredient-groups'));
  };

  it('creates a group with a star limit, then edits it in place', async () => {
    await open();
    await click(at('data-group-new'));
    expect(at('data-group-save')!.getAttribute('disabled')).not.toBeNull();
    await type(at('data-group-name'), '下饭鱼');
    await type(at('data-group-search'), '鲑鱼');
    await click(dom.document.body.elements('button').find((button) => button.getAttribute('data-group-add') && button.textContent === '鲑鱼'));
    const item = at('data-group-item')!;
    const id = item.getAttribute('data-group-item')!;
    await click(item.elements('button').find((button) => button.getAttribute('data-option') === '1'));
    await click(at('data-group-save'));
    expect(backend.groups).toEqual([{ id: expect.stringMatching(/^u-/), name: '下饭鱼', items: [{ id, max_stars: 1 }] }]);
    const ref = `group:${backend.groups[0].id}`;
    await click(at('data-group-edit', ref));
    await type(at('data-group-name'), '鱼');
    await click(at('data-group-save'));
    expect(backend.groups).toEqual([{ id: ref.slice(6), name: '鱼', items: [{ id, max_stars: 1 }] }]);
  });

  it('puts ingredients with different star limits back to the plan\'s range together', async () => {
    backend.groups = [{ id: 'u-a', name: '鱼', items: [{ id: first, max_stars: 1 }, { id: second }] }];
    await open();
    await click(at('data-group-edit', 'group:u-a'));
    const all = () => at('data-select', 'cookingWorkbench.groupStarsAll')!;
    // SelectDropdown drops a click on the value it shows: a mixed list must show none of the options.
    expect(all().elements('button').map((button) => button.getAttribute('data-option'))).not.toContain(all().getAttribute('data-value'));
    await click(all().elements('button').find((button) => button.getAttribute('data-option') === ''));
    expect(all().getAttribute('data-value')).toBe('');
    await click(at('data-group-save'));
    expect(backend.groups[0].items).toEqual([{ id: first }, { id: second }]);
  });

  it('copies a built-in group to change it, and keeps the draft when saving fails', async () => {
    await open();
    expect(at('data-group-edit', 'group:shellfish')).toBeUndefined();
    await click(at('data-group-copy', 'group:shellfish'));
    const count = dom.document.body.elements().filter((element) => element.getAttribute('data-group-item') !== null).length;
    expect(count).toBe(groupMembers(null).get('group:shellfish')!.length);
    backend.fail = true;
    await click(at('data-group-save'));
    expect(dom.document.body.textContent).toContain('磁盘已满');
    expect(at('data-group-name')).toBeDefined();
    backend.fail = false;
    await click(at('data-group-save'));
    expect(backend.groups[0].items).toHaveLength(count);
  });

  it('says which dishes use a group before deleting it, and takes it out of their slots', async () => {
    backend.groups = structuredClone(custom);
    useAutoCookPlanStore.getState().setEntries([
      { recipe: '时鱼汤', portions: 5, materials: [['group:u-a', second], 'group:u-a'], target: 'cook' },
    ]);
    await open();
    await click(at('data-group-delete', 'group:u-a'));
    expect(at('data-confirm')!.getAttribute('data-confirm')).toBe('cookingWorkbench.groupDeleteUsed(count=1)');
    await click(at('data-confirm'));
    expect(backend.groups).toEqual([]);
    expect(useAutoCookPlanStore.getState().plan.entries[0].materials).toEqual([second, null]);
  });
});
