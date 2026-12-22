import * as React from 'react';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLanguage } from '@/i18n';
import { makeWorkbenchDom } from './stubs/workbenchDom';

vi.mock('react-dom', async (actual) => ({ ...(await actual<typeof import('react-dom')>()), createPortal: (node: React.ReactNode) => node }));
// The test DOM has no layout: the menu is placed at once.
vi.mock('@/components/ui/SelectDropdown', () => ({
  useDropdownPosition: ({ open }: { open: boolean }) => ({
    position: open ? { top: 0, left: 0, width: 240, maxHeight: 340, placement: 'bottom' } : null,
    hasWallpaper: false,
    portalZClass: '',
  }),
}));

import { CookingSlotIngredients, type SlotIngredientOption } from '@/components/CookingSlotIngredients';

let dom: ReturnType<typeof makeWorkbenchDom>;
let root: Root;

beforeEach(async () => {
  setLanguage('zh-CN');
  dom = makeWorkbenchDom();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('document', dom.document);
  vi.stubGlobal('window', dom.document.defaultView);
  const { createRoot } = await import('react-dom/client');
  root = createRoot(dom.document.body.appendChild(dom.document.createElement('div')) as unknown as HTMLElement);
});

afterEach(async () => {
  await React.act(async () => root.unmount());
  vi.unstubAllGlobals();
  setLanguage('en-US');
});

const options: SlotIngredientOption[] = [
  { id: 'a', name: '鲑鱼', stock: 12 },
  { id: 'b', name: '黄脚立', stock: 5 },
  { id: 'c', name: '香鱼', stock: 0 },
];
const elements = () => dom.document.body.elements();
const trigger = () => elements().find((element) => element.getAttribute('data-slot-ingredients') !== null)!;
const option = (id: string) => elements().find((element) => element.getAttribute('data-slot-ingredient') === id);
const click = (element: { click: () => void }) => React.act(async () => element.click());

/** The picker with its value kept, as the plan list does. */
function Harness({ initial, onChange, list = options }: { initial: string[]; onChange: (ids: string[]) => void; list?: SlotIngredientOption[] }) {
  const [value, setValue] = React.useState(initial);
  return React.createElement(CookingSlotIngredients, {
    value, options: list, autoLabel: '游戏自动放', ariaLabel: '鱼类用的食材',
    onChange: (ids: string[]) => { onChange(ids); setValue(ids); },
  });
}

describe('the ingredients of one slot', () => {
  it('keeps automatic first and follow second for automatic, manual and linked selections', async () => {
    const onSelect = vi.fn();
    const onChange = vi.fn();
    const show = (active: boolean, value: string[] = []) => React.act(async () => root.render(React.createElement(CookingSlotIngredients, {
      value, options, autoLabel: '游戏自动放', ariaLabel: '鱼类', onChange,
      follow: { active, label: '与前一个选项一致（游戏自动放）', onSelect },
    })));
    const follow = () => elements().find((item) => item.getAttribute('data-slot-ingredient-follow') !== null)!;
    const open = async () => {
      await click(trigger());
      const rows = elements().filter((el) =>
        el.getAttribute('data-slot-ingredient') !== null || el.getAttribute('data-slot-ingredient-follow') !== null);
      expect(rows[0]).toBe(option(''));
      expect(rows[1]).toBe(follow());
      expect(dom.document.body.textContent).not.toContain('可以勾几种');
    };
    await show(false);
    await open();
    await click(trigger());
    await show(false, ['a']);
    await open();
    await click(follow());
    expect(onSelect).toHaveBeenCalledOnce();
    await show(true);
    expect(trigger().textContent).toContain('与前一个选项一致');
    await open();
    expect(follow().getAttribute('aria-pressed')).toBe('true');
    expect(option('')!.getAttribute('aria-pressed')).toBe('false');
    await click(option('')!);
    expect(onChange).toHaveBeenCalledWith([]);
  });


  it('stays open while several are checked, and says how many and how much in all', async () => {
    const onChange = vi.fn();
    await React.act(async () => root.render(React.createElement(Harness, { initial: [], onChange })));
    expect(trigger().textContent).toContain('游戏自动放');
    await click(trigger());
    await click(option('a')!);
    expect(trigger().textContent).toContain('鲑鱼（可用 12）');
    await click(option('b')!);
    expect(option('b')!.getAttribute('aria-checked')).toBe('true');
    expect(trigger().textContent).toContain('2 种食材（共可用 17）');
    await click(option('a')!);
    expect(onChange.mock.calls.map(([ids]) => ids)).toEqual([['a'], ['a', 'b'], ['b']]);
    // Back to the game's choice: nothing chosen, and the menu closes.
    await click(option('')!);
    expect(onChange).toHaveBeenLastCalledWith([]);
    expect(option('a')).toBeUndefined();
  });

  it('lists the groups above the single ingredients, and both can be checked', async () => {
    const onChange = vi.fn();
    const groups = [{ ref: 'group:u-a', name: '下饭鱼', count: 2, stock: 17 }];
    function WithGroups() {
      const [value, setValue] = React.useState<string[]>(['group:gone']);
      return React.createElement(CookingSlotIngredients, {
        value, options, groups, total: value.includes('group:u-a') ? { count: 2, stock: 17 } : undefined,
        autoLabel: '游戏自动放', ariaLabel: '鱼类用的食材', onChange: (ids: string[]) => { onChange(ids); setValue(ids); },
      });
    }
    await React.act(async () => root.render(React.createElement(WithGroups)));
    await click(trigger());
    const order = elements().map((element) => element.getAttribute('data-slot-ingredient')).filter((id) => id !== null);
    expect(order).toEqual(['', 'group:u-a', 'a', 'b', 'c']);
    // A deleted group stays listed until it is taken out.
    await click(elements().find((element) => element.getAttribute('data-slot-ingredient-lost') !== null)!);
    await click(option('group:u-a')!);
    expect(trigger().textContent).toContain('下饭鱼 · 2 种 · 17');
    await click(option('c')!);
    expect(onChange.mock.calls.map(([ids]) => ids)).toEqual([[], ['group:u-a'], ['group:u-a', 'c']]);
  });

  it('gives no totals without an inventory record, and a search box only for long lists', async () => {
    const list = Array.from({ length: 9 }, (_, index) => ({ id: String(index), name: `食材${index}` }));
    const search = () => elements().filter((element) => element.tagName.toLowerCase() === 'input');
    await React.act(async () => root.render(React.createElement(Harness, { initial: ['1', '2'], onChange: () => {}, list })));
    expect(trigger().textContent).toContain('2 种食材');
    expect(trigger().textContent).not.toContain('可用');
    await click(trigger());
    expect(search()).toHaveLength(1);
    await React.act(async () => search()[0].input('食材7'));
    expect(elements().filter((element) => element.getAttribute('data-slot-ingredient')).map((element) => element.getAttribute('data-slot-ingredient')))
      .toEqual(['7']);
  });
});
