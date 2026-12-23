import { useAppStore } from '@/stores/appStore';
import { FLOWER_INSTANCE_ID, trackFlowerProgress } from '@/services/flowerPlacementProgress';
import i18n from '@/i18n';
import details from '@/data/handbook/flowerDetails.json';
import { exceedsPlacementLimit, placementCells } from '@/utils/flowerPlan';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { buildBreedRecommendations, collectFlowers, KNOWN_FLOWER_KEYS, mergeFlowerScan } from '../src/utils/flowerBoard';
import { flowerKey } from '../src/utils/flowerHybrid';

describe('buildBreedRecommendations', () => {
  it('空库存没有任何推荐', () => {
    expect(buildBreedRecommendations({})).toEqual([]);
  });

  it('只填一个父本时不推荐', () => {
    const list = buildBreedRecommendations({ [flowerKey('daisy', 'white')]: 3 });
    expect(list).toEqual([]);
  });

  it('两个父本都有货时给出对应组合', () => {
    const list = buildBreedRecommendations({
      [flowerKey('daisy', 'white')]: 1,
      [flowerKey('daisy', 'yellow')]: 1,
    });
    const hit = list.find((item) => item.id === 'daisy:white+yellow->pastel_pink');
    expect(hit).toBeDefined();
    expect(hit?.result).toBe('pastel_pink');
    expect(hit?.selfCross).toBe(false);
  });

  it('自交需要两朵，只有一朵时不推荐', () => {
    const key = flowerKey('daisy', 'teal');
    expect(buildBreedRecommendations({ [key]: 1 })).toEqual([]);
    const list = buildBreedRecommendations({ [key]: 2 });
    const hit = list.find((item) => item.id === 'daisy:teal+teal->lime');
    expect(hit).toBeDefined();
    expect(hit?.selfCross).toBe(true);
  });

  it('推荐列表按家庭:父本+母本->子代去重', () => {
    const list = buildBreedRecommendations({
      [flowerKey('moon_rose', 'mauve')]: 4,
      [flowerKey('moon_rose', 'pink')]: 1,
      [flowerKey('moon_rose', 'blue')]: 1,
    });
    const ids = list.map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('flower placement', () => {
  const language = i18n.language;
  afterEach(async () => { await i18n.changeLanguage(language); });

  it.each([
    [13, 13, false], [13, 9, false], [9, 13, false],
    [14, 9, false], [9, 15, false], [15, 15, false],
    [16, 9, true], [9, 16, true], [16, 16, true],
  ] as const)('checks each side of a %i×%i layout independently', (rows, cols, exceeds) => {
    expect(exceedsPlacementLimit(rows, cols)).toBe(exceeds);
  });

  it('keeps absolute grid indexes while leaving obstacles and empty cells alone', () => {
    const flower = { family: 'winter_adonis', color: 'cream' } as const;
    expect(placementCells([null, flower, flower, null], [false, true, false, false]))
      .toEqual([null, null, '奶黄冰凌花', null]);
  });

  it('matches all handbook colors to the identifiers used by the board', () => {
    const totals = Object.fromEntries(Object.keys(details.variants).map(name =>
      [name.replace('马齿苋', '大花马齿苋'), 5]));
    const { next, seen } = mergeFlowerScan({}, totals);
    expect(seen).toHaveLength(Object.keys(totals).length);
    expect(new Set(Object.keys(next))).toEqual(KNOWN_FLOWER_KEYS);
  });

  it('only replaces recognized positive counts, retaining unsighted colors on repeat scans', () => {
    const original = { 'winter_adonis:white': 42, 'winter_adonis:cream': 4, 'lily:white': 2 };
    const counts = { 白百合: 54, 奶黄冰凌花: 9, 白冰凌花: 0, 红冰凌花: -1, 未知: 22, 青百合: '7' };
    const { next, seen } = mergeFlowerScan(original, counts);
    expect(next).toEqual({ 'winter_adonis:white': 42, 'winter_adonis:cream': 9, 'lily:white': 54 });
    expect(new Set(seen)).toEqual(new Set(['winter_adonis:cream', 'lily:white']));
    expect(mergeFlowerScan(next, counts).next).toEqual(next);
    expect(original['lily:white']).toBe(2);
  });

  it.each([['zh-CN', '白百合'], ['en-US', 'White Lily']])('localizes over-limit counts for %s', async (language, name) => {
    await i18n.changeLanguage(language);
    expect(mergeFlowerScan({}, { 白百合: 112 }))
      .toEqual({ next: { 'lily:white': 99 }, seen: ['lily:white'], capped: [`${name} ×112`] });
  });
});

describe('collectFlowers', () => {
  it('把读到的花加进已收集，原来勾选的不动', () => {
    const owned = new Set(['daisy:white', 'lily:white']);
    expect(collectFlowers(owned, ['lily:white', 'lily:pink'])).toEqual(new Set(['daisy:white', 'lily:white', 'lily:pink']));
    expect(owned.size).toBe(2);
  });

  it('没有新花时返回原来的集合', () => {
    const owned = new Set(['daisy:white']);
    expect(collectFlowers(owned, ['daisy:white'])).toBe(owned);
    expect(collectFlowers(owned, [])).toBe(owned);
  });
});

describe('flower placement progress', () => {
  const { instanceLogs, activeInstanceId } = useAppStore.getState();
  beforeEach(() => {
    useAppStore.setState({ instanceLogs: {}, activeInstanceId: 'tab' });
  });
  afterEach(() => {
    vi.useRealTimers();
    useAppStore.setState({ instanceLogs, activeInstanceId });
  });

  const log = (id: string, message: string) => ({ id, message, timestamp: new Date(), type: 'focus' as const });
  const reason = '已停止。缺少白百合。';
  const stop = log('stop', '【自动摆阵】' + reason);
  const failed = log('failed', 'Tasker.Task.Failed');

  it.each([FLOWER_INSTANCE_ID, 'tab'])('retains stop details from %s across log rollover and batched failures', async id => {
    const previous = log('last', '【自动摆阵】上一轮');
    useAppStore.setState({ instanceLogs: { [id]: [stop, previous] } });
    const show = vi.fn();
    const tracker = trackFlowerProgress(show);
    useAppStore.setState({ instanceLogs: { [id]: [previous, stop, failed] } });
    useAppStore.setState({ instanceLogs: { [id]: [failed, log('late', '【自动摆阵】检查库存')] } });
    expect(await tracker.failureDetail()).toBe(reason);
    expect(show).toHaveBeenCalledExactlyOnceWith(reason);
    tracker.unsubscribe();
  });

  it('waits for the asynchronous reason after the task has failed', async () => {
    const show = vi.fn();
    const tracker = trackFlowerProgress(show);
    useAppStore.setState({ instanceLogs: { tab: [log('progress', '【自动摆阵】检查库存'), failed] } });
    expect(show).toHaveBeenCalledWith('检查库存');
    const detail = tracker.failureDetail();
    await Promise.resolve();
    useAppStore.setState({ instanceLogs: { tab: [failed, stop] } });
    expect(await detail).toBe(reason);
    tracker.unsubscribe();
  });

  it('falls back without using historical logs or messages from another tab', async () => {
    vi.useFakeTimers();
    useAppStore.setState({ instanceLogs: { tab: [stop] } });
    const show = vi.fn();
    const tracker = trackFlowerProgress(show);
    useAppStore.setState({ instanceLogs: { tab: [stop, failed], other: [stop] } });
    const detail = tracker.failureDetail();
    await vi.advanceTimersByTimeAsync(500);
    expect(await detail).toBe('');
    expect(show).not.toHaveBeenCalled();
    tracker.unsubscribe();
  });
});

describe('格连商店的花', () => {
  it('卖种子的 21 种花都不计数量，在库存里当无限', async () => {
    const { SHOP_FLOWER_KEYS, isShopFlower, shopSeedName, withShopFlowers } = await import('../src/utils/handbookFlowers');
    expect(SHOP_FLOWER_KEYS.size).toBe(21);
    expect(isShopFlower('moon_rose', 'pink')).toBe(true);
    expect(isShopFlower('moon_rose', 'mauve')).toBe(false);
    expect(shopSeedName('moon_rose', 'pink')).toBe('粉月季种子');
    expect(shopSeedName('moon_rose', 'mauve')).toBeNull();
    const stock = withShopFlowers({ [flowerKey('moon_rose', 'mauve')]: 2, [flowerKey('moon_rose', 'pink')]: 1 });
    expect(stock[flowerKey('moon_rose', 'pink')]).toBe(Infinity);
    expect(stock[flowerKey('moon_rose', 'mauve')]).toBe(2);
    // 手头一朵商店花都没填，也能直接配粉月季 + 蓝月季
    expect(buildBreedRecommendations(withShopFlowers({})).some(({ family, parentA, parentB }) =>
      family === 'moon_rose' && parentA === 'pink' && parentB === 'blue')).toBe(true);
  });

  it('试算里商店花没手填时按固定株数算，阵型放得进自动摆阵，也不提示库存超过上限', async () => {
    const { withShopFlowers } = await import('../src/utils/handbookFlowers');
    const { getInventoryLayoutInputs, SHOP_FLOWER_TRIAL } = await import('../src/utils/flowerBoard');
    const { flowerRoutes, solveMultiRecipeFlowerLayout, MAX_PLACEMENT_SIDE } = await import('../src/utils/flowerHybrid');
    const recipe = flowerRoutes('moon_rose').find(({ parentA, parentB }) => parentA === 'pink' && parentB === 'blue')!;
    const inputs = getInventoryLayoutInputs([recipe], withShopFlowers({}), {}, 99);
    expect(inputs.displayCounts).toEqual({ pink: SHOP_FLOWER_TRIAL, blue: SHOP_FLOWER_TRIAL });
    expect(inputs.cappedStock.size).toBe(0);
    expect(inputs.editedCounts).toEqual({});
    expect(inputs.recipes).toEqual([recipe]);
    const layout = solveMultiRecipeFlowerLayout({
      family: 'moon_rose', recipes: [recipe], spaceMode: 'unbounded', rows: 7, cols: 7, boundaryMode: 'open_grass',
      quantityMode: 'fixed_pair', colorCounts: inputs.colorCounts, totalCount: 2 * SHOP_FLOWER_TRIAL,
      strictNoByproduct: true, objective: 'max_judgments', effectiveRate: 0.08,
    });
    expect(Math.max(layout.rows, layout.cols)).toBeLessThanOrEqual(MAX_PLACEMENT_SIDE);
    // 上限更低时按上限算；手填的数照用，算改过
    expect(getInventoryLayoutInputs([recipe], withShopFlowers({}), {}, 12).displayCounts).toEqual({ pink: 12, blue: 12 });
    expect(getInventoryLayoutInputs([recipe], withShopFlowers({}), { pink: 5 }, 99).editedCounts).toEqual({ pink: 5 });
  });
});
