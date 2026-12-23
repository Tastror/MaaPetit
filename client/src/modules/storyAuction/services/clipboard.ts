import { invoke } from '@tauri-apps/api/core';

// False means the game was not in front. No clipboard access took place.
export function copyStory(text: string, gameOnly: boolean) {
  return invoke<boolean>('story_auction_copy', { text, gameOnly });
}
