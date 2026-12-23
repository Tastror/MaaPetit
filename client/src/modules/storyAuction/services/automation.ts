import { Channel, invoke } from '@tauri-apps/api/core';

export type Timing = { solo: [number, number]; free: [number, number] };
export type AutoEvent = 'waiting' | 'solo' | 'free' | 'confirming' | 'sent';
export type Regions = { timer: number[]; composer: number[] };
type Outcome = { count: number; pending: boolean; reason: string | null };

const failures = ['focusLost', 'noTimer', 'inputBlocked', 'clipboardChanged', 'pasteFailed', 'sendFailed'] as const;
export function autoFailure(error: unknown) {
  if (error === 'clipboard unavailable') return 'clipboardBusy';
  return failures.find(reason => reason === error) ?? 'failed';
}

export function validTiming({ solo, free }: Timing) {
  return [solo, free].every(([min, max]) => min >= 0.5 && min <= max && max <= 60);
}

export function runAuto(lines: readonly string[], timing: Timing, onEvent: (event: AutoEvent | Regions) => void) {
  const events = new Channel<string>();
  events.onmessage = message => {
    if (message.startsWith('regions:')) {
      const values = message.slice(8).split(',').map(Number);
      if (values.length === 8 && values.every(v => Number.isInteger(v) && v >= 0 && v <= 1280)) {
        onEvent({ timer: values.slice(0, 4), composer: values.slice(4) });
      }
    } else if (message === 'waiting' || message === 'solo' || message === 'free' || message === 'confirming' || message === 'sent') {
      onEvent(message);
    }
  };
  return invoke<Outcome>('story_auction_auto_run', { lines, ...timing, events });
}

export const stopAuto = () => invoke<void>('story_auction_auto_stop');
