import { register, unregister } from '@tauri-apps/plugin-global-shortcut';

export async function bindStoryKey(combo: string, next: () => void) {
  const key = combo.replace(/^Ctrl\+/, 'CommandOrControl+');
  // Native registration reports conflicts atomically. Only release keys we acquired.
  let held = false;
  let active = true;
  await register(key, ({ state }) => {
    if (!active) return;
    if (state === 'Released') held = false;
    else if (!held) {
      held = true;
      next();
    }
  });
  return async () => {
    active = false;
    await unregister(key);
  };
}
