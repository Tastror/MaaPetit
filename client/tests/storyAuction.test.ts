import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { StoryAuctionPanel } from '@/modules/storyAuction';
import { PromptCard } from '@/modules/storyAuction/components/PromptCard';
import { storyPrompt } from '@/modules/storyAuction/prompt';
import { parseStories } from '@/modules/storyAuction/core/parser';
import { selectStory } from '@/modules/storyAuction/core/queue';
import { useStory } from '@/modules/storyAuction/store';
import * as storyStore from '@/modules/storyAuction/store';
import { translations } from '@/modules/storyAuction/locales';
import { autoTranslations } from '@/modules/storyAuction/locales/auto';
import { validTiming } from '@/modules/storyAuction/services/automation';

const native = vi.hoisted(() => ({
  register: vi.fn(),
  unregister: vi.fn(),
  invoke: vi.fn(),
}));
vi.mock('@tauri-apps/plugin-global-shortcut', () => native);
vi.mock('@tauri-apps/api/core', () => ({ invoke: native.invoke, Channel: class {} }));
vi.mock('@/i18n', () => ({ uiLanguage: () => 'zh-CN' }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const state = useStory.getState;
const press = () => native.register.mock.calls.at(-1)![1]({ state: 'Pressed' });
const initial = state();

beforeEach(() => {
  vi.resetAllMocks();
  native.invoke.mockResolvedValue(true);
  useStory.setState(initial, true);
});

describe('reference prompt', () => {
  it('offers the complete Chinese prompt without expanding the preview or calling native services', () => {
    const card = renderToStaticMarkup(createElement(PromptCard, { words: translations['zh-CN'] }));
    expect(card).toContain('参考提示词');
    expect(card).toContain(storyPrompt);
    expect(card).not.toMatch(/<details[^>]*\bopen\b/);
    expect(card.indexOf('复制提示词')).toBeGreaterThan(card.indexOf('</details>'));
    expect(storyPrompt).toContain('严格输出 50 行');
    expect(storyPrompt).toContain('含标点最多 16 个字符');
    expect(storyPrompt).toMatch(/先等我发关键词。$/);
    expect(native.invoke).not.toHaveBeenCalled();
  });
});

describe('automatic speech', () => {
  const timing = { solo: [1, 1], free: [2, 4] } as const;
  it('keeps the current line and shows why the clipboard check paused the worker', async () => {
    state().configureAuto(true, { solo: [...timing.solo], free: [...timing.free] });
    state().edit('A\nB');
    await state().start();
    native.invoke.mockRejectedValueOnce('clipboardChanged');
    press();
    await vi.waitFor(() => expect(state().phase).toBe('paused'));
    expect(state()).toMatchObject({ autoStage: 'clipboardChanged', cursor: 0 });
    expect(native.invoke).toHaveBeenCalledWith('story_auction_preview', expect.objectContaining({
      label: autoTranslations['zh-CN'].clipboardChanged, text: '', position: 0,
    }));
  });

  it('validates the fixed and random intervals before binding', async () => {
    expect(validTiming({ solo: [1, 1], free: [2, 4] })).toBe(true);
    state().edit('one');
    for (const [low, high] of [[0, 1], [4, 3], [1, 61], [NaN, 2]]) {
      state().configureAuto(true, { solo: [low, high], free: [2, 4] });
      await state().start();
      expect(state().phase).toBe('idle');
    }
    expect(native.register).not.toHaveBeenCalled();
  });

  it('arms without sending and resumes from the next item after a shortcut stop', async () => {
    state().configureAuto(true, { solo: [...timing.solo], free: [...timing.free] });
    state().setPreview(false);
    state().edit('A\nB');
    await state().start();
    expect(native.invoke).not.toHaveBeenCalled();
    const outcome = { count: 1, pending: false, reason: null };
    let finish!: (result: typeof outcome) => void;
    native.invoke.mockReturnValueOnce(new Promise<typeof outcome>(resolve => { finish = resolve; }));
    press();
    const [name, args] = native.invoke.mock.calls[0];
    expect(name).toBe('story_auction_auto_run');
    expect(args).toMatchObject({ lines: ['A', 'B'], ...timing });
    args.events.onmessage('solo');
    args.events.onmessage('confirming');
    expect(state()).toMatchObject({ pending: true, cursor: 0 });
    args.events.onmessage('sent');
    expect(state()).toMatchObject({ cursor: 1, autoStage: 'solo' });
    native.register.mock.calls.at(-1)![1]({ state: 'Released' });
    press();
    expect(native.invoke).toHaveBeenCalledWith('story_auction_auto_stop');
    finish(outcome);
    await vi.waitFor(() => expect(state().phase).toBe('paused'));
    await state().start();
    native.invoke.mockResolvedValueOnce(outcome);
    press();
    expect(native.invoke).toHaveBeenLastCalledWith('story_auction_auto_run', expect.objectContaining({ lines: ['B'] }));
    await vi.waitFor(() => expect(state().phase).toBe('done'));
    await state().stop(true);
    expect(state().automatic).toBe(false);
  });

  it.each([true, false])('holds the last uncertain line until the player decides (sent=%s)', async sent => {
    state().configureAuto(true, { solo: [1, 1], free: [2, 4] });
    state().setPreview(false);
    state().edit('A');
    await state().start();
    native.invoke.mockResolvedValueOnce({ count: 0, pending: true, reason: 'sendFailed' });
    press();
    const { events } = native.invoke.mock.calls[0][1];
    events.onmessage('regions:44,73,88,21,378,651,380,32');
    events.onmessage('confirming');
    await vi.waitFor(() => expect(state().phase).toBe('paused'));
    events.onmessage('sent');
    await state().start();
    expect(native.register).toHaveBeenCalledTimes(1);
    expect(state()).toMatchObject({ pending: true, cursor: 0, autoStage: 'sendFailed',
      regions: { timer: [44, 73, 88, 21], composer: [378, 651, 380, 32] } });
    state().resolvePending(sent);
    expect(state()).toMatchObject({ pending: false, cursor: sent ? 1 : 0, phase: sent ? 'done' : 'paused' });
    await state().stop(true);
    expect(state().regions).toBeNull();
  });
});

describe('story queue', () => {
  it('shows a compact option with progress and keeps the story private until opened', () => {
    // Server rendering reads Zustand's initial snapshot. Supply the running session explicitly.
    const snapshot = { ...initial, lines: ['private story', 'next story'], phase: 'running' as const, cursor: 1 };
    const hook = vi.spyOn(storyStore, 'useStory').mockImplementation(select => select(snapshot));
    const row = renderToStaticMarkup(createElement(StoryAuctionPanel));
    hook.mockRestore();
    expect(row).toContain('aria-haspopup="dialog"');
    expect(row).toContain('梗力收购');
    expect(row).toContain('运行中 · 1 / 2');
    expect(row).not.toContain('private story');
    expect(row).not.toContain('role="dialog"');
    expect(native.register).not.toHaveBeenCalled();
  });

  it('preserves order and duplicate Unicode lines, with no fixed line count', () => {
    const lines = parseStories('  鱼🐟 \r\n \n鱼🐟\r末尾\n');
    expect(lines).toEqual(['鱼🐟', '鱼🐟', '末尾']);
    expect(selectStory(lines, 0, 'repeat')).toBeNull();
    expect(selectStory(lines, 1, 'previous')).toBeNull();
    expect(selectStory(lines, 2, 'previous')).toEqual({ position: 1, text: '鱼🐟' });
    expect(selectStory(lines, 3, 'next')).toBeNull();
  });

  it('provides every label in all six locales', () => {
    expect(Object.keys(translations)).toHaveLength(6);
    for (const words of Object.values(translations)) {
      expect(Object.keys(words)).toEqual(Object.keys(translations['zh-CN']));
    }
    for (const words of Object.values(autoTranslations)) {
      expect(Object.keys(words)).toEqual(Object.keys(autoTranslations['zh-CN']));
    }
  });

  it('keeps imported stories editable in memory without invoking desktop services', () => {
    state().edit('  第一条  \r\n\n 第二条\n第一条');
    expect(state().lines).toEqual(['第一条', '第二条', '第一条']);
    state().edit('修改后的故事');
    expect(state().lines).toEqual(['修改后的故事']);
    state().edit('');
    expect(state().lines).toEqual([]);
    expect(native.invoke).not.toHaveBeenCalled();
    expect(native.register).not.toHaveBeenCalled();
  });

  it('stays inert until started and leaves conflicting bindings untouched', async () => {
    state().edit('  \n');
    await state().start();
    expect(native.register).not.toHaveBeenCalled();
    state().edit('a');
    native.register.mockRejectedValueOnce(new Error('already registered'));
    await state().start();
    expect(state()).toMatchObject({ phase: 'idle', error: 'shortcutError' });
    expect(native.register).toHaveBeenCalledTimes(1);
    expect(native.unregister).not.toHaveBeenCalled();
    expect(native.invoke).not.toHaveBeenCalled();
  });

  it('registers once, ignores key repeat and stale callbacks, resumes and releases on completion', async () => {
    state().edit('a\nb');
    await Promise.all([state().start(), state().start()]);
    expect(native.register).toHaveBeenCalledTimes(1);
    expect(native.register.mock.calls[0][0]).toBe('CommandOrControl+F7');
    press();
    await vi.waitFor(() => expect(state().cursor).toBe(1));
    press();
    expect(native.invoke).toHaveBeenCalledTimes(2);
    expect(native.invoke).toHaveBeenCalledWith('story_auction_copy', { text: 'a', gameOnly: true });
    await state().stop(false);
    expect(native.unregister).toHaveBeenCalledTimes(1);
    expect(native.invoke).toHaveBeenCalledWith('story_auction_close');
    state().setKey('Alt+F6');
    await state().start();
    native.register.mock.calls[0][1]({ state: 'Pressed' });
    expect(state().busy).toBe(false);
    press();
    await vi.waitFor(() => expect(state().phase).toBe('done'));
    expect(native.unregister).toHaveBeenCalledTimes(2);
    await state().copy('previous');
    expect(state()).toMatchObject({ cursor: 1, phase: 'paused' });
    await state().copy('repeat');
    expect(native.invoke).toHaveBeenLastCalledWith('story_auction_copy', { text: 'a', gameOnly: false });
    expect(state().cursor).toBe(1);
    await state().stop(true);
    expect(state()).toMatchObject({ phase: 'idle', lines: [], draft: '', cursor: 0 });
  });

  it('skips background events and failed writes and never rolls back for a failed preview', async () => {
    state().edit('1\n2');
    await state().start();
    native.invoke.mockResolvedValueOnce(false);
    await state().copy('next');
    expect(state().cursor).toBe(0);
    expect(native.invoke).toHaveBeenCalledTimes(1);
    native.invoke.mockRejectedValueOnce(new Error());
    await state().copy('next');
    expect(state()).toMatchObject({ cursor: 0, error: 'copyError' });
    native.invoke.mockResolvedValueOnce(true).mockRejectedValueOnce(new Error());
    await state().copy('next');
    await vi.waitFor(() => expect(state().error).toBe('previewError'));
    expect(state().cursor).toBe(1);
    state().setPreview(false);
    native.invoke.mockClear();
    await Promise.all([state().copy('next'), state().copy('next')]);
    expect(native.invoke).toHaveBeenCalledTimes(1);
    expect(state().phase).toBe('done');
    await state().stop(true);
  });

  it('recovers shortcut registration after a transient unbind failure', async () => {
    state().edit('first');
    await state().start();
    native.unregister.mockRejectedValueOnce(new Error('unregister failed'));
    await state().stop(true);
    expect(state()).toMatchObject({ phase: 'idle', error: 'shortcutError' });
    state().edit('second');
    await state().start();
    expect(state()).toMatchObject({ phase: 'running', error: null });
    expect(native.register).toHaveBeenCalledTimes(2);
    await state().stop(true);
  });
});
