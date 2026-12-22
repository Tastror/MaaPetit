import { describe, it, expect } from 'vitest';
import { islandResources } from '@/hooks/useIslandResources';

describe('native island configuration', () => {
  it.each(['zh-CN', 'zh-TW', 'en-US', 'ko-KR', 'ja-JP', 'vi-VN'] as const)('sends language and prices for %s', lang => {
    const { prices, shorePrices, words } = islandResources(lang);
    expect(words['mode.coastal']).toBeTruthy();
    expect(words.liveHooked).toBeTruthy();
    expect(words.seriesCatches).toBeTruthy();
    expect(words.catchesShort).toContain('{{n}}');
    expect(words.beachCaughtLabel).toBeTruthy();
    expect(words.beachLiveClawWarn).toBeTruthy();
    expect(words.beachClampOrdinal).toContain('{{n}}');
    expect(Object.keys(prices).length).toBeGreaterThan(100);
    expect(prices['蓝带荷包鱼'].prices).toHaveLength(3);
    expect(Object.keys(shorePrices).length).toBeGreaterThan(50);
    expect(Object.values(shorePrices)[0].prices).toHaveLength(3);
  });
});
