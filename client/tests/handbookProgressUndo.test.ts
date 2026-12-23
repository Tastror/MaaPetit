import * as React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeWorkbenchDom } from './stubs/workbenchDom';
import { useHandbookProgress } from '../src/hooks/useHandbookProgress';

const mocks = vi.hoisted(() => ({
  toast: vi.fn(),
  dismiss: vi.fn(),
  initialOwned: [] as string[],
  isOpen: true,
  t: (key: string, options?: { name?: string; defaultValue?: string }) => {
    if (key === 'common.undo') return '撤销';
    if (key === 'common.workbenchProgressChangedItem') {
      return options?.defaultValue ?? `Updated ${options?.name ?? ''}`;
    }
    return options?.defaultValue ?? key;
  },
}));

vi.mock('sonner', () => ({ toast: Object.assign(mocks.toast, { dismiss: mocks.dismiss }) }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: mocks.t }) }));
vi.mock('../src/hooks/useSaveWorkbenchProgress', () => ({
  useSaveWorkbenchProgress: () => false,
}));
vi.mock('../src/utils/handbook', () => ({
  readKnownProgress: () => new Set<string>(mocks.initialOwned),
}));

describe('useHandbookProgress manual toggle undo', () => {
  beforeEach(() => {
    mocks.toast.mockReset();
    mocks.dismiss.mockReset();
  });

  async function mount(initialOwned: string[] = [], open = true, getLabel?: (id: string) => string | undefined) {
    mocks.initialOwned = initialOwned;
    mocks.isOpen = open;
    const dom = makeWorkbenchDom();
    vi.stubGlobal('React', React);
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('document', dom.document);
    vi.stubGlobal('window', dom.document.defaultView);
    let current: ReturnType<typeof useHandbookProgress> | undefined;
    function Harness() {
      current = useHandbookProgress('progress', new Set(['first', 'second']), mocks.isOpen, getLabel);
      return null;
    }
    const container = document.body.appendChild(document.createElement('div'));
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(container);
    await React.act(async () => root.render(React.createElement(Harness)));
    return {
      get result() { return current!; },
      async run(fn: () => void) { await React.act(async () => fn()); },
      async setOpen(value: boolean) {
        mocks.isOpen = value;
        await React.act(async () => root.render(React.createElement(Harness)));
      },
      async unmount() {
        await React.act(async () => root.unmount());
        container.parentNode?.removeChild(container);
      },
    };
  }

  it('restores a manually toggled item without replacing later progress', async () => {
    const hook = await mount();
    await hook.run(() => hook.result.toggle('first', '第一项'));
    expect(hook.result.owned.has('first')).toBe(true);
    expect(mocks.toast).toHaveBeenCalledTimes(1);
    expect(mocks.toast.mock.calls[0][0]).toContain('第一项');

    const options = mocks.toast.mock.calls[0][1] as { action: { onClick: () => void } };
    await hook.run(() => hook.result.toggle('second', '第二项'));
    await hook.run(() => options.action.onClick());

    expect(hook.result.owned.has('first')).toBe(false);
    expect(hook.result.owned.has('second')).toBe(true);
    await hook.unmount();
  });

  it('undoes removing an item that was already marked', async () => {
    const hook = await mount(['first']);
    await hook.run(() => hook.result.toggle('first', '第一项'));
    expect(hook.result.owned.has('first')).toBe(false);

    const options = mocks.toast.mock.calls[0][1] as { action: { onClick: () => void } };
    await hook.run(() => options.action.onClick());
    expect(hook.result.owned.has('first')).toBe(true);
    await hook.unmount();
  });

  it('resolves an item label when a child view only passes its id', async () => {
    const hook = await mount([], true, (id) => id === 'first' ? '解析出的名称' : undefined);
    await hook.run(() => hook.result.toggle('first'));
    expect(mocks.toast.mock.calls[0][0]).toContain('解析出的名称');
    await hook.unmount();
  });

  it('dismisses the undo toast when the workbench closes and ignores a stale undo', async () => {
    const hook = await mount();
    await hook.run(() => hook.result.toggle('first', '第一项'));
    const options = mocks.toast.mock.calls[0][1] as { action: { onClick: () => void } };

    await hook.setOpen(false);
    expect(mocks.dismiss).toHaveBeenCalledWith('workbench-progress-progress');
    await hook.run(() => options.action.onClick());
    expect(hook.result.owned.has('first')).toBe(true);

    await hook.unmount();
  });

  it('dismisses an active undo toast when the workbench unmounts', async () => {
    const hook = await mount();
    await hook.run(() => hook.result.toggle('first', '第一项'));

    await hook.unmount();

    expect(mocks.dismiss).toHaveBeenCalledWith('workbench-progress-progress');
  });
});
