import { create } from 'zustand';
import { parseStories } from './core/parser';
import { selectStory, type Selection } from './core/queue';
import { copyStory } from './services/clipboard';
import { autoFailure, runAuto, stopAuto, validTiming, type AutoEvent, type Regions, type Timing } from './services/automation';
import { autoWords } from './locales/auto';
import { bindStoryKey } from './services/hotkey';
import { closeStoryPreview, showStoryPreview } from './services/overlay';
import { storyWords } from './locales';
import type { StorySession } from './types';

interface Actions {
  automatic: boolean;
  timing: Timing;
  pending: boolean;
  regions: Regions | null;
  resolvePending: (sent: boolean) => void;
  autoStage: 'armed' | 'starting' | 'interrupted' | ReturnType<typeof autoFailure> | Exclude<AutoEvent, 'sent'>;
  configureAuto: (automatic: boolean, timing: Timing) => void;
  edit: (draft: string) => void;
  setKey: (hotkey: string) => void;
  setPreview: (enabled: boolean) => void;
  start: () => Promise<void>;
  stop: (clear: boolean) => Promise<void>;
  copy: (action: Selection) => Promise<void>;
}

// Session lifetime is independent of the panel and the resident assist master switch.
export const useStory = create<StorySession & Actions>((set, get) => {
  let release: (() => Promise<void>) | undefined;
  async function unbind(forceClear = false) {
    if (!release) return;
    try {
      await release();
      release = undefined;
    } catch {
      if (forceClear) release = undefined;
      set({ error: 'shortcutError' });
    }
  }

  function hide() {
    void closeStoryPreview().catch(() => set({ error: 'previewError' }));
  }

  // A running automatic session is armed until the player presses the game shortcut.
  // Keep just one native run alive, even while the panel is closed.
  let worker: Promise<void> | undefined;
  function previewStatus(label: string) {
    const { preview, cursor, lines } = get();
    if (preview) void showStoryPreview(label, '', cursor, lines.length).catch(() => set({ error: 'previewError' }));
  }

  async function sendQueue() {
    const { lines, cursor, timing } = get();
    let stage: Actions['autoStage'] = 'interrupted';
    let active = true;
    let turn: 'solo' | 'free' | 'waiting' = 'waiting';
    set({ autoStage: 'starting', regions: null });
    try {
      const result = await runAuto(lines.slice(cursor), timing, event => {
        if (!active || get().phase !== 'running' || get().busy) return;
        if (typeof event === 'object') {
          set({ regions: event });
          return;
        }
        if (event === 'confirming') {
          set({ pending: true, autoStage: event });
          return;
        }
        if (event !== 'sent') {
          turn = event;
          set({ autoStage: event });
          if (event === 'waiting') previewStatus(autoWords().waiting);
          return;
        }
        const position = get().cursor + 1;
        set({ cursor: position, pending: false, autoStage: turn });
        if (get().preview) {
          void showStoryPreview(autoWords().sent, lines[position - 1], position, lines.length)
            .catch(() => set({ error: 'previewError' }));
        }
      });
      set({ cursor: cursor + result.count, pending: result.pending });
      if (result.reason) stage = autoFailure(result.reason);
    } catch (error) {
      if (error === 'background') {
        set({ autoStage: 'armed' });
        return;
      }
      stage = autoFailure(error);
    } finally {
      active = false;
    }
    if (get().busy) return; // Explicit stop owns cleanup.
    if (get().cursor < lines.length) previewStatus(get().pending ? autoWords().pending : autoWords()[stage]);
    set({ busy: true });
    await unbind();
    set({ phase: get().cursor === lines.length ? 'done' : 'paused', autoStage: stage, busy: false });
  }

  function shortcut() {
    const { phase, busy, automatic, copy, stop } = get();
    if (phase !== 'running' || busy) return;
    if (!automatic) void copy('next');
    else if (worker) void stop(false);
    else worker = sendQueue().finally(() => { worker = undefined; });
  }

  return {
    draft: '', lines: [], cursor: 0, phase: 'idle', hotkey: 'Ctrl+F7',
    preview: true, busy: false, error: null,
    pending: false, regions: null,
    resolvePending(sent) {
      const { phase, pending, busy, cursor, lines } = get();
      if (phase !== 'paused' || !pending || busy) return;
      const position = cursor + (sent ? 1 : 0);
      set({ cursor: position, pending: false, autoStage: 'armed', phase: position === lines.length ? 'done' : 'paused' });
    },
    automatic: false, timing: { solo: [2, 3], free: [3, 5] }, autoStage: 'armed',
    configureAuto(automatic, timing) {
      if (get().busy) return;
      if (get().phase === 'idle') set({ automatic, timing });
      else if (get().phase === 'paused' && get().automatic) set({ timing });
    },
    edit(draft) {
      if (get().phase === 'idle' && !get().busy) set({ draft, lines: parseStories(draft), error: null });
    },
    setKey(hotkey) {
      if (get().phase !== 'running' && !get().busy) set({ hotkey, error: null });
    },
    setPreview(preview) {
      set({ preview });
      if (!preview && get().phase !== 'idle') hide();
    },
    async start() {
      const { phase, busy, lines, hotkey } = get();
      if (get().automatic && !validTiming(get().timing)) return;
      if (busy || get().pending || !lines.length || (phase !== 'idle' && phase !== 'paused')) return;
      set({ busy: true, error: null });
      try {
        await unbind(true);
        release = await bindStoryKey(hotkey, shortcut);
        set({ phase: 'running', autoStage: 'armed' });
      } catch {
        set({ error: 'shortcutError' });
      } finally {
        set({ busy: false });
      }
    },
    async stop(clear) {
      if (get().busy || (!clear && get().phase !== 'running')) return;
      set({ busy: true, error: null });
      const activeWorker = worker;
      if (activeWorker) {
        try {
          await stopAuto();
          await activeWorker;
        } catch {
          set({ busy: false, autoStage: 'failed' });
          return;
        }
      }
      await unbind(clear);
      hide();
      if (clear) set({ phase: 'idle', draft: '', lines: [], cursor: 0, busy: false, automatic: false, pending: false, regions: null, autoStage: 'armed' });
      else set({ phase: get().cursor === get().lines.length ? 'done' : 'paused', busy: false, autoStage: 'armed' });
    },
    async copy(action) {
      const { busy, phase, lines, cursor } = get();
      const gameOnly = action === 'next';
      if (get().automatic || busy || phase === 'idle' || (gameOnly && phase !== 'running')) return;
      const story = selectStory(lines, cursor, action);
      if (!story) return;
      set({ busy: true, error: null });
      try {
        if (!await copyStory(story.text, gameOnly)) return;
        const done = story.position === lines.length;
        set({ cursor: story.position, phase: done ? 'done' : phase === 'done' ? 'paused' : phase });
        if (gameOnly && get().preview) {
          void showStoryPreview(storyWords().copied, story.text, story.position, lines.length)
            .catch(() => set({ error: 'previewError' }));
        }
        if (done) await unbind();
      } catch {
        set({ error: 'copyError' });
        if (gameOnly && get().preview) {
          void showStoryPreview(storyWords().copyError, '', cursor, lines.length).catch(() => {});
        }
      } finally {
        set({ busy: false });
      }
    },
  };
});
