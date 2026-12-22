import { beforeEach, describe, expect, it, vi } from 'vitest';

const host = vi.hoisted(() => ({
  sync: null as null | (() => Promise<boolean>),
  windows: false,
  read: vi.fn(),
  run: vi.fn(),
  load: vi.fn(async () => {}),
}));

// The service listens for the global 停止任务 event on the document; Node has none.
vi.stubGlobal('document', new EventTarget());

// Any desktop system: Linux and macOS clients scan and cook too.
vi.mock('@/utils/paths', () => ({
  isTauri: () => true, isWindowsOS: () => host.windows, getConfigDir: () => 'config', joinPath: (...s: string[]) => s.join('/'),
}));
vi.mock('@tauri-apps/plugin-fs', () => ({ readTextFile: host.read }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/services/cuisineCollectedSync', () => ({
  syncCollectedIngredients: () => (host.sync ? host.sync() : Promise.resolve(true)),
}));
vi.mock('@/services/workbenchTask', () => ({ runWorkbenchTask: host.run }));
vi.mock('@/stores/cuisineRecordStore', async () => {
  const { create } = await import('zustand');
  return {
    useCuisineRecordStore: create(() => ({ chosenKey: 'CN:200002' as string | null, load: host.load })),
  };
});

import { useCuisineRecordStore } from '@/stores/cuisineRecordStore';
import { scanDishes, startInventoryScan, startRecipeScan, stopCuisineScan, useCuisineScan } from '@/services/cuisineScanService';

type RunOptions = { signal: AbortSignal; onSuccess: () => Promise<void>; onError: (message: string, aborted: boolean) => void };

beforeEach(() => {
  useCuisineScan.setState(useCuisineScan.getInitialState());
  host.windows = false;
  host.read.mockReset();
  host.sync = null;
  host.run.mockReset();
  host.load.mockClear();
  useCuisineRecordStore.setState({ chosenKey: 'CN:200002' });
});

describe('cuisine scans from the workbench', () => {
  it('freezes the submitted dish plan and drops only per-stack edits on rescan', async () => {
    host.windows = true;
    host.run.mockImplementation(async ({ onSuccess, params }) => {
      host.read.mockResolvedValue(JSON.stringify({ scan: params.scan, time: new Date().toISOString(), dishes: [], skipped: 0 }));
      await onSuccess();
    });
    const { editPlan } = useCuisineScan.getState();
    editPlan({ mode: 'reserve', buff: true, edits: new Map([['1/53', 2]]) });
    const submitted = useCuisineScan.getState().draft;
    useCuisineScan.setState({ active: new AbortController(), kind: 'foodSelect' });
    editPlan({ mode: 'ratio', buff: false, edits: new Map() });
    expect(useCuisineScan.getState().draft).toBe(submitted);
    useCuisineScan.setState({ active: null, kind: null, messageKind: 'foodSelect', message: 'selected' });
    editPlan({ perfect: true });
    expect(useCuisineScan.getState().message).toBe('');
    await scanDishes();
    expect(host.run).toHaveBeenCalledOnce();
    expect(useCuisineScan.getState().draft).toEqual({ ...submitted, perfect: true, edits: new Map() });
  });

  it('keeps the plan after an aborted rescan and ignores incomplete progress', async () => {
    host.windows = true;
    const food = { scan: 'last', time: new Date().toISOString(), dishes: [], skipped: 0 };
    useCuisineScan.setState({ food });
    const edits = new Map([['1/53', 2]]);
    useCuisineScan.getState().editPlan({ edits });
    host.read.mockResolvedValue('{');
    const failure = vi.fn();
    host.run.mockImplementation(async ({ failureDetail, onError }) => {
      failure(await failureDetail());
      onError('', true);
    });
    await scanDishes();
    expect(failure).toHaveBeenCalledWith('');
    expect(useCuisineScan.getState().food).toBe(food);
    expect(useCuisineScan.getState().draft.edits).toBe(edits);
  });

  it('requires the Windows wheel only for dish scans', async () => {
    await scanDishes();
    expect(host.run).not.toHaveBeenCalled();
    await startRecipeScan();
    expect(host.run).toHaveBeenCalledOnce();
  });

  it('follows the game account again after a scan, so the update shows', async () => {
    host.run.mockImplementation(async ({ onSuccess }: RunOptions) => onSuccess());
    await startRecipeScan();
    expect(useCuisineRecordStore.getState().chosenKey).toBeNull();
    expect(host.load).toHaveBeenCalledTimes(1);
  });

  it('does not start the scan when stopped while the collection syncs', async () => {
    const gate: { finish?: (value: boolean) => void } = {};
    host.sync = () => new Promise<boolean>((resolve) => { gate.finish = resolve; });
    const running = startInventoryScan();
    await vi.waitFor(() => expect(gate.finish).toBeDefined());
    stopCuisineScan();
    gate.finish?.(true);
    await running;
    expect(host.run).not.toHaveBeenCalled();
    expect(useCuisineScan.getState()).toMatchObject({ active: null, kind: null, stopping: false, message: '' });
  });

  it('takes one stop and shows it until the agent has wound down', async () => {
    const task: { signal?: AbortSignal; release?: () => void } = {};
    host.run.mockImplementation((options: RunOptions) => new Promise<void>((resolve) => {
      task.signal = options.signal;
      task.release = () => {
        options.onError('', true);
        resolve();
      };
    }));
    const running = startRecipeScan();
    await vi.waitFor(() => expect(task.signal).toBeDefined());
    const aborts = vi.fn();
    task.signal?.addEventListener('abort', aborts);
    stopCuisineScan();
    stopCuisineScan();
    expect(useCuisineScan.getState().stopping).toBe(true);
    expect(aborts).toHaveBeenCalledTimes(1);
    task.release?.();
    await running;
    expect(useCuisineScan.getState()).toMatchObject({ active: null, stopping: false });
    expect(useCuisineRecordStore.getState().chosenKey).toBe('CN:200002'); // a stopped scan keeps the account shown
    expect(host.load).toHaveBeenCalledTimes(1); // and shows what the agent wrote before the stop
  });
});
