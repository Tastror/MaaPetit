import { invoke } from '@tauri-apps/api/core';

export function showStoryPreview(label: string, text: string, position: number, total: number) {
  return invoke<void>('story_auction_preview', { label, text, position, total });
}

export function closeStoryPreview() {
  return invoke<void>('story_auction_close');
}
