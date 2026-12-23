export type Phase = 'idle' | 'running' | 'paused' | 'done';

export interface StorySession {
  draft: string;
  lines: readonly string[];
  cursor: number;
  phase: Phase;
  hotkey: string;
  preview: boolean;
  busy: boolean;
  error: 'shortcutError' | 'copyError' | 'previewError' | null;
}
