import * as React from 'react';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import zhCN from '@/i18n/locales/zh-CN';
import type { SelectDropdownProps } from '@/components/ui/SelectDropdown';
import type { CuisineRecord } from '@/services/cuisineRecordService';
import {
  FOLLOW_PREVIOUS,
  estimateServings,
  planFromOption,
  planOptionValue,
  planParam,
  plannable,
  previousMatchingSlot,
  sanitizePlan,
  setPlanMaterial,
  slotCandidates,
  type AutoCookPlanEntry,
} from '@/utils/cookingAutoCookPlan';
import { CUISINE_RECIPES, getSlotLabel } from '@/utils/cuisineRecipes';
import type { RecipeStatusInfo } from '@/utils/cuisineRecipeStatus';
import { makeWorkbenchDom, WorkbenchEvent, type WorkbenchElement } from './stubs/workbenchDom';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      params ? `${key}(${Object.entries(params).map(([k, v]) => `${k}=${String(v)}`).join(',')})` : key,
    i18n: { language: 'zh-CN', resolvedLanguage: 'zh-CN' },
  }),
}));
vi.mock('@/components/ui/HelpTip', () => ({
  HelpTip: ({ content, alwaysVisible }: { content: string; alwaysVisible: boolean }) =>
    React.createElement('button', { 'data-hint': content, hidden: !alwaysVisible }),
}));
vi.mock('@/components/handbook/HandbookItemIcon', () => ({ HandbookItemIcon: () => null }));
// Counts the estimates, to see that a render with the same dishes and ranges reuses them.
vi.mock('@/utils/cookingAutoCookPlan', async (actual) => {
  const plan = await actual<typeof import('@/utils/cookingAutoCookPlan')>();
  return { ...plan, estimateServings: vi.fn(plan.estimateServings) };
});
// Each option of a dropdown is a button, so a choice is one click.
vi.mock('@/components/ui/SelectDropdown', () => ({
  useDropdownPosition: ({ open }: { open: boolean }) => ({ position: open ? { top: 0, left: 0 } : null }),
  SelectDropdown: (props: SelectDropdownProps) =>
    React.createElement(
      'div',
      { 'data-select': props.ariaLabel, 'data-value': props.value, 'data-disabled': String(!!props.disabled) },
      props.options.map((option) =>
        React.createElement('button', { key: option.value, type: 'button', 'data-option': option.value, onClick: () => props.onChange(option.value) }, option.label),
      ),
    ),
}));
const records = vi.hoisted(() => {
  const state = { view: null as null | { record: unknown }, loading: false, load: () => Promise.resolve() };
  return { state };
});
vi.mock('@/stores/cuisineRecordStore', () => ({
  useCuisineRecordStore: Object.assign((select: (state: typeof records.state) => unknown) => select(records.state), {
    getState: () => records.state,
  }),
}));

import { AutoCookAddRecipe, AutoCookPlanList, AutoCookReserveList } from '@/components/CookingAutoCookPlanEditor';
import { CookingPlanOptionEditor } from '@/components/CookingPlanOptionEditor';
import { CookingMaterialPicker } from '@/components/CookingMaterialPicker';

const soup = CUISINE_RECIPES.find((recipe) => recipe.name === '时鱼汤')!;
const [fish, otherFish] = slotCandidates(soup)[0];
const entries: AutoCookPlanEntry[] = sanitizePlan({
  entries: [
    { recipe: '时鱼汤', portions: 5, materials: [fish, null] },
    { recipe: '菌菇汤', portions: 0 },
  ],
}).entries;
const info = (status: RecipeStatusInfo['status'], proficiency: RecipeStatusInfo['proficiency'] = null): RecipeStatusInfo =>
  ({ status, proficiency, basis: 'record', unlockLevel: null });
const statusById = new Map([['时鱼汤', info('unlocked', 2)], ['菌菇汤', info('locked')], ['天然沙拉', info('unlocked', 0)]]);
const record = (items: Record<string, number[]>): CuisineRecord => ({
  schema_version: 1,
  cooking_level: null,
  recipes: {},
  inventory: { items, source: 'manual', updated_at: null },
  updated_at: null,
});

let dom: ReturnType<typeof makeWorkbenchDom>;
let root: Root;

beforeEach(async () => {
  dom = makeWorkbenchDom();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('document', dom.document);
  vi.stubGlobal('window', dom.document.defaultView);
  records.state.view = null;
  records.state.loading = false;
  records.state.load = vi.fn(() => Promise.resolve());
  const { createRoot } = await import('react-dom/client');
  root = createRoot(dom.document.body.appendChild(dom.document.createElement('div')) as unknown as HTMLElement);
});

afterEach(async () => {
  await React.act(async () => root.unmount());
  vi.unstubAllGlobals();
});

const render = (element: React.ReactElement) => React.act(async () => root.render(element));
const find = (attribute: string, value?: string) => {
  const found = dom.document.body.elements().find((element) =>
    value === undefined ? element.getAttribute(attribute) !== null : element.getAttribute(attribute) === value);
  expect(found, `${attribute}=${value}`).toBeDefined();
  return found!;
};
const click = (element: WorkbenchElement) => React.act(async () => element.click());
const type = (element: WorkbenchElement, value: string) => React.act(async () => element.input(value));
const html = () => dom.document.body.textContent;
const mouseDown = (element: WorkbenchElement) => React.act(async () => {
  const event = new WorkbenchEvent('mousedown');
  element.dispatchEvent(event);
  return event;
});
const results = () => dom.document.body.elements().filter((element) => element.getAttribute('data-autocook-result') !== null);
const fourSlots = CUISINE_RECIPES.find((recipe) => plannable(recipe) && recipe.ingredients.length > 3)!;
const shape = (list: AutoCookPlanEntry[]) => list.map(({ recipe, portions, materials, target }) => [recipe, portions, materials[0] ?? null, target]);

describe('the plan list as a controlled component', () => {
  it('pins checked fish above Auto only on opening and restores unchecked fish on the next open', async () => {
    const options = ['', 'a', 'b', 'c', 'd'].map((value) => ({ value, label: value || 'Auto' }));
    const onChange = vi.fn();
    const show = (value: string[]) => render(React.createElement(CookingMaterialPicker, {
      mode: 'fish', value, options, onChange, ariaLabel: 'Fish', disabled: false,
    }));
    const toggle = () => click(find('aria-expanded'));
    const order = () => find('data-mp-select-menu').elements('button').map((el) => el.getAttribute('data-autocook-fish'));
    await show(['d', 'b']);
    await toggle();
    expect(order()).toEqual(['b', 'd', '', 'a', 'c']);
    await click(find('data-autocook-fish', 'b'));
    expect(onChange).toHaveBeenLastCalledWith('d');
    await show(['d']);
    expect(find('data-autocook-fish', 'b').getAttribute('aria-pressed')).toBe('false');
    await click(find('data-autocook-fish', 'c'));
    expect(onChange).toHaveBeenLastCalledWith(['d', 'c']);
    await show(['d', 'c']);
    expect(order()).toEqual(['b', 'd', '', 'a', 'c']);
    await toggle();
    await toggle();
    expect(order()).toEqual(['c', 'd', '', 'a', 'b']);
    await type(find('data-mp-select-menu').elements('input')[0], 'b');
    expect(order()).toEqual(['', 'b']);
    await click(find('data-autocook-fish', ''));
    expect(onChange).toHaveBeenLastCalledWith(null);
    await show([]);
    await toggle();
    expect(order()).toEqual(['', 'a', 'b', 'c', 'd']);
  });

  it('keeps matching slots linked after reload, then releases the link on manual selection', async () => {
    const slot = (index: number) => find('data-autocook-slot', String(index)).elements('button')[0];
    const show = (list: AutoCookPlanEntry[]) => render(React.createElement(AutoCookPlanList, {
      entries: list, statusById, inventory: null, limits: {}, onChange, emptyText: 'empty',
    }));
    const onChange = vi.fn();
    await show(entries.slice(0, 1));
    await click(slot(0));
    expect(dom.document.body.elements().some((el) => el.getAttribute('data-autocook-fish') === FOLLOW_PREVIOUS)).toBe(false);
    await click(slot(0));
    await click(slot(1));
    const order = () => find('data-mp-select-menu').elements('button').map((el) => el.getAttribute('data-autocook-fish'));
    expect(order().slice(0, 2)).toEqual(['', FOLLOW_PREVIOUS]);
    const link = find('data-autocook-fish', FOLLOW_PREVIOUS);
    expect(link.textContent).toContain('autoCookFollowPrevious(material=');
    await click(link);
    const saved = planOptionValue(onChange.mock.calls[0][0]);
    const reloaded = planFromOption(saved)!;
    expect(reloaded[0]).toMatchObject({ followPrevious: [1], materials: [fish, fish] });
    const changed = setPlanMaterial(reloaded, soup.id, 0, [otherFish, fish]);
    expect(changed[0].materials).toEqual([[otherFish, fish], [otherFish, fish]]);
    expect(planParam(changed)[0]).toEqual({ recipe: soup.id, portions: 5, materials: changed[0].materials });
    expect(setPlanMaterial(changed, soup.id, 0, null)[0]).toMatchObject({ followPrevious: [1], materials: [null, null] });
    await show(changed);
    await click(slot(1));
    expect(order().slice(0, 2)).toEqual([FOLLOW_PREVIOUS, '']);
    await click(find('data-autocook-fish', otherFish));
    const manual = onChange.mock.calls[1][0];
    expect(manual[0]).not.toHaveProperty('followPrevious');
    expect(setPlanMaterial(manual, soup.id, 0, null)[0].materials).toEqual([null, otherFish]);
  });

  it('omits unread fish counts and shortages but shows a measured zero', async () => {
    const inventory = { ...record({ [otherFish]: [0, 0, 0] }).inventory!, coverage: 'partial' as const };
    await render(React.createElement(AutoCookPlanList, {
      entries: entries.slice(0, 1), statusById, inventory, limits: {}, onChange: vi.fn(), emptyText: 'empty',
    }));
    await click(find('data-autocook-slot', '0').elements('button')[0]);
    const unread = find('data-autocook-fish', fish).textContent;
    expect(unread).toBeTruthy();
    expect(unread).not.toContain('autoCookMaterialStock');
    expect(find('data-autocook-fish', otherFish).textContent).toContain('count=0');
    expect(html()).not.toContain('autoCookMaterialShort');
    await render(React.createElement(AutoCookReserveList, {
      entries: entries.slice(0, 1), reserve: { [fish]: { keep: { 1: 10 } } }, inventory, onChange: vi.fn(),
    }));
    const row = find('data-autocook-reserve-item', fish);
    expect(row.textContent).not.toContain('autoCookReserveHave');
    expect(row.textContent).not.toContain('autoCookStockUnknown');
    expect(row.getAttribute('data-autocook-reserve-flag')).toBeNull();
  });

  it('matches only identical candidate sets and uses the nearest earlier match', () => {
    const slots = [['a', 'b'], ['a'], ['b', 'a'], ['a', 'b']];
    expect(slots.map((_, i) => previousMatchingSlot(slots, i))).toEqual([-1, -1, 0, 2]);
  });

  it('hands every change back without keeping its own copy', async () => {
    const onChange = vi.fn();
    await render(React.createElement(AutoCookPlanList, {
      entries, statusById, inventory: null, limits: {}, onChange, emptyText: 'empty',
    }));
    await click(find('data-autocook-remove', '时鱼汤'));
    await click(find('data-autocook-down', '时鱼汤'));
    await type(find('data-autocook-portions', '时鱼汤'), '12');
    const slot = find('data-autocook-slot', '0');
    await click(slot.elements('button')[0]);
    await click(find('data-autocook-fish', otherFish));
    expect(onChange.mock.calls.map(([next]) => shape(next))).toEqual([
      [['菌菇汤', 0, null, 'cook']],
      [['菌菇汤', 0, null, 'cook'], ['时鱼汤', 5, fish, 'cook']],
      [['时鱼汤', 12, fish, 'cook'], ['菌菇汤', 0, null, 'cook']],
      [['时鱼汤', 5, [fish, otherFish], 'cook'], ['菌菇汤', 0, null, 'cook']],
    ]);
    // Not learned: the agent skips it; the task options have no auto-explore to send it to.
    expect(find('data-autocook-unlearned', '菌菇汤').textContent).toBe('cookingWorkbench.autoCookUnlearnedSkip');
    expect(find('data-autocook-up', '时鱼汤').getAttribute('disabled')).not.toBeNull();
    expect(html()).toContain('cookingWorkbench.autoCookStockUnknown');
  });

  it('adds dishes from the dropdown; one not learned is added marked as skipped, or handed back to ask', async () => {
    const onChange = vi.fn();
    await render(React.createElement(AutoCookAddRecipe, { entries: entries.slice(0, 1), statusById, onChange }));
    await click(find('data-autocook-browse'));
    expect(dom.document.body.elements().some((element) => element.getAttribute('data-autocook-result') === '时鱼汤')).toBe(false);
    // The task options have no auto-explore: a dish not learned is added, and the agent skips it.
    expect(find('data-autocook-result', '菌菇汤').getAttribute('data-autocook-unlearned')).toBe('skip');
    expect(find('data-autocook-result', '菌菇汤').textContent).toContain('cookingWorkbench.autoCookUnlearnedSkip');
    await click(find('data-autocook-result', '菌菇汤'));
    await click(find('data-autocook-result', '乡蔬小麦面'));
    expect(onChange.mock.calls.map(([next]) => shape(next).at(-1))).toEqual([['菌菇汤', 5, null, 'cook'], ['乡蔬小麦面', 5, null, 'cook']]);

    // The workbench tab asks first (explore it, or add it to both lists).
    const onUnlearned = vi.fn();
    onChange.mockClear();
    await render(React.createElement(AutoCookAddRecipe, { entries: entries.slice(0, 1), statusById, onChange, onUnlearned }));
    // Same component, so the list is still open.
    expect(find('data-autocook-result', '菌菇汤').getAttribute('data-autocook-unlearned')).toBe('ask');
    await click(find('data-autocook-result', '菌菇汤'));
    expect(onUnlearned).toHaveBeenCalledWith('菌菇汤');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('closes the dish list on a click outside it, also after adding from it', async () => {
    const onChange = vi.fn();
    await render(React.createElement('div', null,
      React.createElement(AutoCookAddRecipe, { entries: entries.slice(0, 1), statusById, onChange }),
      React.createElement('p', { 'data-outside': '' }, 'outside')));
    await click(find('data-autocook-browse'));
    const result = find('data-autocook-result', '乡蔬小麦面');
    // The buttons keep the focus on the search box, so the list never loses track of it.
    expect((await mouseDown(result)).defaultPrevented).toBe(true);
    await click(result);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(results().length).toBeGreaterThan(0); // open for the next dish
    await mouseDown(find('data-autocook-browse'));
    expect(results().length).toBeGreaterThan(0);
    await mouseDown(find('data-outside'));
    expect(results()).toEqual([]);
  });

  it('asks about a four-slot dish not learned too: the agent explores it on its explore page', async () => {
    expect(fourSlots).toBeDefined();
    const locked = new Map([...statusById, [fourSlots.id, info('locked')]]);
    const onChange = vi.fn();
    const onUnlearned = vi.fn();
    const onExplore = vi.fn();
    await render(React.createElement(AutoCookAddRecipe, { entries: [], statusById: locked, onChange, onUnlearned }));
    await click(find('data-autocook-browse'));
    await click(find('data-autocook-result', fourSlots.id));
    expect(onUnlearned).toHaveBeenCalledWith(fourSlots.id);
    const planned = sanitizePlan({ entries: [{ recipe: fourSlots.id, portions: 5 }, { recipe: '菌菇汤', portions: 0 }] }).entries;
    await render(React.createElement(AutoCookPlanList, {
      entries: planned, statusById: locked, inventory: null, limits: {}, onChange, emptyText: 'empty', onExplore,
    }));
    const unlearned = dom.document.body.elements().filter((element) => element.getAttribute('data-autocook-unlearned') !== null);
    expect(unlearned.map((element) => element.getAttribute('data-autocook-unlearned'))).toEqual([fourSlots.id, '菌菇汤']);
    await click(unlearned[1].elements('button')[0]);
    expect(onExplore).toHaveBeenLastCalledWith('菌菇汤');
  });

  it('names the slots in the interface language', async () => {
    await render(React.createElement(AutoCookPlanList, {
      entries: entries.slice(0, 1), statusById, inventory: null, limits: {}, onChange: vi.fn(), emptyText: 'empty',
    }));
    const label = getSlotLabel(soup.ingredients[0]);
    expect(label).not.toBe(soup.ingredients[0].label); // the tests run in English
    expect(find('data-autocook-slot', '0').textContent.startsWith(label)).toBe(true);
    expect(find('data-autocook-slot', '0').textContent).not.toContain(soup.ingredients[0].label);
    expect(find('aria-label', `cookingWorkbench.autoCookMaterial(slot=${label})`)).toBeDefined();
  });

  it('puts all fish first and turns zero into an infinite reserve with ArrowDown or -1', async () => {
    const onChange = vi.fn();
    const show = (value: number) => render(React.createElement(AutoCookReserveList, {
      entries: entries.slice(0, 1), reserve: { all_fish: { keep: { 1: value } } }, inventory: null, onChange,
    }));
    await render(React.createElement(AutoCookReserveList, {
      entries: entries.slice(0, 1), reserve: {}, inventory: null, onChange,
    }));
    await click(find('aria-label', 'cookingWorkbench.autoCookReserveAdd'));
    expect(find('data-autocook-reserve-option').getAttribute('data-autocook-reserve-option')).toBe('all_fish');
    await click(find('aria-label', 'cookingWorkbench.autoCookReserveAdd'));
    await show(0);
    const input = find('data-autocook-reserve-level', '1').elements('input')[0];
    await React.act(async () => { input.dispatchEvent(new WorkbenchEvent('keydown', 'ArrowDown')); });
    expect(onChange).toHaveBeenCalledWith({ all_fish: { keep: { 1: -1 } } });
    await type(input, '-1');
    expect(onChange).toHaveBeenCalledTimes(2);
    await show(-1);
    expect(input.getAttribute('aria-valuetext')).toBe('∞');
    expect(find('data-autocook-reserve-item', 'all_fish').textContent).toContain('∞');
  });

  it('edits each reserve without a second star selector', async () => {
    const onChange = vi.fn();
    await render(React.createElement(AutoCookReserveList, {
      entries: entries.slice(0, 1), reserve: { [fish]: { keep: { 1: 3 } } }, inventory: null, onChange,
    }));
    // No record: no estimate, and the row says so.
    expect(find('data-autocook-reserve-usable').getAttribute('data-autocook-reserve-usable')).toBe('unknown');
    expect(find('data-autocook-reserve-item', fish).textContent).toContain('cookingWorkbench.autoCookStockUnknown');
    await type(find('data-autocook-reserve-level', '2').elements('input')[0], '7');
    await click(find('data-autocook-reserve-remove', fish));
    await click(find('aria-label', 'cookingWorkbench.autoCookReserveAdd'));
    await click(find('data-autocook-reserve-option', otherFish));
    expect(onChange.mock.calls.map(([next]) => next)).toEqual([
      { [fish]: { keep: { 1: 3, 2: 7 } } },
      {},
      { [fish]: { keep: { 1: 3 } }, [otherFish]: { keep: {} } },
    ]);
  });

  it('shows the same two-line help for all fish and individual ingredients', async () => {
    const reserve = sanitizePlan({ reserve: { all_fish: { keep: {} }, [fish]: { stars: [1, 3], keep: {} } } }).reserve;
    await render(React.createElement(AutoCookReserveList, {
      entries: entries.slice(0, 1), reserve, inventory: null, onChange: vi.fn(),
    }));
    for (const id of ['all_fish', fish]) {
      const row = find('data-autocook-reserve-item', id);
      expect(row.elements('button').filter((button) => button.getAttribute('data-hint') === 'cookingWorkbench.autoCookReserveCountHint')).toHaveLength(1);
      expect(row.elements('input')).toHaveLength(3);
    }
    expect(find('data-autocook-reserve-item', fish).textContent).toContain('∞');
    expect(dom.document.body.elements().some((el) => el.getAttribute('data-autocook-reserve-star') !== null)).toBe(false);
    expect(zhCN.cookingWorkbench.autoCookReserveCountHint.split('\n')).toEqual([
      '数字为保留的数量。0 代表全部使用；-1 显示为 ∞，代表全部保留（即不使用）。',
      '配置冲突或重复时，优先选用能够保留最多食材的值。',
    ]);
  });

  it('marks an old-format row and switches it to per star level on the first change', async () => {
    const onChange = vi.fn();
    await render(React.createElement(AutoCookReserveList, {
      entries: entries.slice(0, 1), reserve: { [fish]: 4 }, inventory: record({ [fish]: [10, 5, 0] }).inventory, onChange,
    }));
    expect(find('data-autocook-reserve-legacy', '4').textContent).toBe('cookingWorkbench.autoCookReserveLegacy(count=4)');
    // The agent keeps 4 of all stars together: 15 - 4 = 11 usable.
    expect(find('data-autocook-reserve-usable').getAttribute('data-autocook-reserve-usable')).toBe('11');
    // Every level starts at 0: the total is not split for the user.
    expect(find('data-autocook-reserve-item', fish).elements('input').map((input) => input.value)).toEqual(['0', '0', '0']);
    await type(find('data-autocook-reserve-level', '1').elements('input')[0], '2');
    expect(onChange).toHaveBeenCalledWith({ [fish]: { keep: { 1: 2 } } });
  });

  it('shows what is left to use and flags a reserve beyond the stock', async () => {
    const inventory = record({ [fish]: [10, 5, 0] }).inventory;
    const show = (value: unknown, limits = {}) =>
      render(React.createElement(AutoCookReserveList, {
        entries: entries.slice(0, 1), reserve: { [fish]: value as never }, inventory, limits, onChange: vi.fn(),
      }));
    await show({ stars: [1], keep: { 1: 4, 3: 2 } });
    const row = () => find('data-autocook-reserve-item', fish);
    expect(find('data-autocook-reserve-usable').getAttribute('data-autocook-reserve-usable')).toBe('6');
    expect(row().textContent).toContain('cookingWorkbench.autoCookReserveUsable(count=6)');
    expect(row().textContent).toContain('cookingWorkbench.autoCookReserveHave(count=10)');
    expect(row().getAttribute('data-autocook-reserve-flag')).toBe('over');
    expect(find('data-autocook-reserve-warning').textContent).toBe('cookingWorkbench.autoCookReserveOver(level=3★,keep=2,have=0)');
    expect(find('data-autocook-reserve-level', '3').elements('input')[0].getAttribute('aria-invalid')).toBe('true');
    // Nothing left to use: the dish choosing it will stop.
    await show({ stars: [1], keep: { 1: 300 } });
    expect(row().getAttribute('data-autocook-reserve-flag')).toBe('zero');
    expect(find('data-autocook-reserve-warning').textContent).toContain('cookingWorkbench.autoCookReserveZero(name=');
    // Without a range of its own the global one applies.
    await show({ keep: { 1: 4 } }, { maxStars: 2 });
    expect(find('data-autocook-reserve-usable').getAttribute('data-autocook-reserve-usable')).toBe('11');
    expect(row().getAttribute('data-autocook-reserve-flag')).toBeNull();
    expect(dom.document.body.elements().some((element) => element.getAttribute('data-autocook-reserve-warning') !== null)).toBe(false);
  });
});

describe('the task option editor', () => {
  const props = (value: string, extra: Partial<React.ComponentProps<typeof CookingPlanOptionEditor>> = {}) => ({
    kind: 'plan' as const, label: 'label', value, error: 'broken', disabled: false, onChange: vi.fn(), params: {}, ...extra,
  });

  it('writes the option value as JSON and shows no estimate without a record', async () => {
    const editor = props(planOptionValue(entries));
    await render(React.createElement(CookingPlanOptionEditor, editor));
    expect(records.state.load).toHaveBeenCalledTimes(1);
    expect(html()).not.toContain('cookingWorkbench.autoCookStock');
    expect(html()).toContain('cookingPlanOption.summaryDishes(count=2)');
    await click(find('data-autocook-remove', '时鱼汤'));
    expect(editor.onChange).toHaveBeenCalledWith(planOptionValue(entries.slice(1)));
  });

  it('marks an assorted dish the handbook has not collected as skipped, only when it keeps a collection', async () => {
    const assorted = CUISINE_RECIPES.find((recipe) => recipe.name === '家常什锦砂锅')!;
    const value = planOptionValue([{ recipe: assorted.id, portions: 1, materials: [] } as unknown as AutoCookPlanEntry]);
    const marked = () => dom.document.body.elements().filter((element) => element.getAttribute('data-autocook-unlearned') !== null).length;
    for (const [collection, count] of [[undefined, 0], [[], 1], [[assorted.id], 0]] as const) {
      records.state.view = { record: { ...record({}), ...(collection && { collected_recipes: { items: collection, updated_at: null } }) } };
      await render(React.createElement(CookingPlanOptionEditor, { ...props(value), key: String(collection) }));
      expect(marked(), String(collection)).toBe(count);
    }
  });

  it('estimates the servings from the record within the ranges and the reserve the task sends', async () => {
    // The chosen fish in the first slot limits it; the second slot takes any fish.
    records.state.view = { record: record({ [fish]: [4, 0, 6], [otherFish]: [20, 0, 0] }) };
    await render(React.createElement(CookingPlanOptionEditor, props(planOptionValue(entries.slice(0, 1)))));
    expect(html()).toContain('cookingWorkbench.autoCookStock(count=10)');
    expect(records.state.load).not.toHaveBeenCalled();
    await render(React.createElement(CookingPlanOptionEditor, props(planOptionValue(entries.slice(0, 1)), {
      params: { max_stars: 2, reserve: JSON.stringify({ [fish]: 8 }) },
    })));
    expect(html()).toContain('cookingWorkbench.autoCookStock(count=2)');
    // A legacy 3★-only selection cannot override the global 2★ limit.
    await render(React.createElement(CookingPlanOptionEditor, props(planOptionValue(entries.slice(0, 1)), {
      params: { max_stars: 2, reserve: JSON.stringify({ [fish]: { stars: [3], keep: { 3: 5 } } }) },
    })));
    expect(html()).toContain('cookingWorkbench.autoCookStock(count=0)');
  });

  it('estimates again only when the dishes, the ranges or the record change', async () => {
    records.state.view = { record: record({ [fish]: [4, 0, 6], [otherFish]: [20, 0, 0] }) };
    const estimates = vi.mocked(estimateServings);
    estimates.mockClear();
    const value = planOptionValue(entries.slice(0, 1));
    const params = () => ({ max_stars: 2, reserve: JSON.stringify({ [fish]: 8 }) });
    await render(React.createElement(CookingPlanOptionEditor, props(value, { params: params() })));
    await render(React.createElement(CookingPlanOptionEditor, props(value, { params: params() })));
    expect(estimates).toHaveBeenCalledTimes(1);
    await render(React.createElement(CookingPlanOptionEditor, props(value, { params: { ...params(), max_stars: 3 } })));
    expect(estimates).toHaveBeenCalledTimes(2);
    expect(html()).toContain('cookingWorkbench.autoCookStock(count=2)'); // the reserve leaves 2 of the chosen fish
  });

  it('offers to clear a value it cannot read', async () => {
    const editor = props('时鱼汤*8');
    await render(React.createElement(CookingPlanOptionEditor, editor));
    expect(html()).toContain('broken');
    await click(dom.document.body.elements('button').find((button) => button.textContent === 'cookingPlanOption.clear')!);
    expect(editor.onChange).toHaveBeenCalledWith('[]');
  });

  it('picks reserve ingredients from the dishes of the same task', async () => {
    const editor = props('{}', { kind: 'reserve', params: { plan: planOptionValue(entries.slice(0, 1)) } });
    await render(React.createElement(CookingPlanOptionEditor, editor));
    const open = () => click(find('aria-label', 'cookingWorkbench.autoCookReserveAdd'));
    await open();
    const search = () => find('data-mp-select-menu').elements('input')[0];
    const option = () => find('data-autocook-reserve-option', fish);
    const name = option().textContent;
    await type(search(), name);
    expect(find('data-mp-select-menu').elements('button').map((el) => el.textContent)).toEqual([name]);
    await click(option());
    expect(editor.onChange).toHaveBeenCalledWith(JSON.stringify({ [fish]: { keep: {} } }));
    await open();
    expect(search().value).toBe('');
    expect(find('data-autocook-reserve-option', otherFish)).toBeDefined();
    await render(React.createElement(CookingPlanOptionEditor, { ...editor, params: {} }));
    expect(html()).toContain('cookingPlanOption.reserveEmpty');
  });

  it('counts what is left of a reserve within the task\'s own ranges', async () => {
    records.state.view = { record: record({ [fish]: [10, 5, 8] }) };
    const value = JSON.stringify({ [fish]: { keep: { 1: 4 } }, [otherFish]: 3 });
    const editor = props(value, { kind: 'reserve', params: { plan: planOptionValue(entries.slice(0, 1)), max_stars: 1 } });
    await render(React.createElement(CookingPlanOptionEditor, editor));
    expect(find('data-autocook-reserve-item', fish).textContent).toContain('cookingWorkbench.autoCookReserveUsable(count=6)');
    expect(find('data-autocook-reserve-legacy', '3')).toBeDefined();
    await type(find('data-autocook-reserve-item', otherFish).elements('input')[0], '1');
    expect(editor.onChange).toHaveBeenLastCalledWith(JSON.stringify({ [fish]: { keep: { 1: 4 } }, [otherFish]: { keep: { 1: 1 } } }));
  });

  it('locks every control while the option is disabled', async () => {
    await render(React.createElement(CookingPlanOptionEditor, props(planOptionValue(entries), { disabled: true })));
    const controls = dom.document.body.elements().filter((element) => ['button', 'input'].includes(element.localName));
    expect(controls.length).toBeGreaterThan(5);
    expect(controls.filter((element) => element.getAttribute('data-option') === null && element.getAttribute('disabled') === null)).toEqual([]);
    expect(find('data-select').getAttribute('data-disabled')).toBe('true');
  });
});
