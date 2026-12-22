import * as React from 'react';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { setLanguage } from '@/i18n';
import { CUISINE_RECIPES } from '@/utils/cuisineRecipes';
import { makeWorkbenchDom, WorkbenchEvent, type WorkbenchElement } from './stubs/workbenchDom';

vi.mock('react-dom', async (actual) => ({ ...(await actual<typeof import('react-dom')>()), createPortal: (node: React.ReactNode) => node }));

import { CookingSale } from '@/components/handbook/CookingSale';

let dom: ReturnType<typeof makeWorkbenchDom>;
let root: Root;

beforeEach(async () => {
  setLanguage('zh-CN');
  dom = makeWorkbenchDom();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('document', dom.document);
  vi.stubGlobal('window', Object.assign(dom.document.defaultView!, { innerWidth: 1200, innerHeight: 900 }));
  vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: () => '' }));
  const { createRoot } = await import('react-dom/client');
  root = createRoot(dom.document.body.appendChild(dom.document.createElement('div')) as unknown as HTMLElement);
  const recipe = CUISINE_RECIPES.find((r) => r.name === '果香鱼壶')!;
  await React.act(async () => root.render(React.createElement(CookingSale, { recipe })));
  for (const trigger of triggers()) Object.assign(trigger, { getBoundingClientRect: () => ({ left: 20, right: 200, top: 20, bottom: 52, width: 180 }) });
});

afterEach(async () => {
  await React.act(async () => root.unmount());
  vi.unstubAllGlobals();
  setLanguage('en-US');
});

const elements = () => dom.document.body.elements();
const triggers = () => elements().filter((element) => element.getAttribute('data-slot-ingredients') !== null);
const option = (id: string) => elements().find((element) => element.getAttribute('data-slot-ingredient') === id);
const click = (element: WorkbenchElement) => React.act(async () => element.click());
const text = () => dom.document.body.textContent;
const star = (label: string) => elements().find((element) => element.localName === 'button' && element.textContent === label)!;

const APPLE = '30161';
const FISH = '41010';

it('works out the sale price once every slot has an ingredient, and follows the stars', async () => {
  expect(triggers()).toHaveLength(2);
  expect(text()).toContain('选齐每格的食材后显示售价');
  await click(triggers()[0]);
  await click(option(APPLE)!);
  // One ingredient per slot: picking closes the menu.
  expect(option(APPLE)).toBeUndefined();
  expect(triggers()[0].textContent).toContain('苹果');
  expect(text()).toContain('选齐每格的食材后显示售价');

  await click(triggers()[1]);
  // Only what the slot takes is listed.
  expect(option(APPLE)).toBeUndefined();
  await click(option(FISH)!);
  await click(star('2★'));
  expect(text()).toContain('43 × 1.2 = 51.6 →52 碎钱');
  await click(star('1★'));
  expect(text()).not.toContain('43 × 1.2');

  await click(elements().find((element) => element.localName === 'button' && element.textContent === '恢复默认')!);
  expect(triggers()[0].textContent).toContain('选择食材');
  expect(text()).toContain('选齐每格的食材后显示售价');
});

it.each([{ isComposing: true }, { isComposing: false, keyCode: 229 }])('keeps the ingredient while an input method composes (%o)', async (ime) => {
  await click(triggers()[0]);
  await click(option(APPLE)!);
  await click(triggers()[0]);
  const input = dom.document.body.elements('input')[0];
  await React.act(async () => input.input('mang'));
  const press = (key: string, props = {}) => React.act(async () => {
    input.dispatchEvent(Object.assign(new WorkbenchEvent('keydown', key), props));
  });
  for (const key of ['Enter', 'ArrowDown', 'Escape']) await press(key, ime);
  expect(triggers()[0].getAttribute('aria-expanded')).toBe('true');
  expect(triggers()[0].getAttribute('data-slot-ingredients')).toBe(APPLE);
  await press('Escape');
  expect(triggers()[0].getAttribute('aria-expanded')).toBe('false');
  expect(triggers()[0].getAttribute('data-slot-ingredients')).toBe(APPLE);
});
