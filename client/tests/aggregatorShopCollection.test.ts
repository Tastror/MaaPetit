import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n, { setLanguage } from '@/i18n';
import type { AggregatorFetchResponse, AggregatorItem, AggregatorListData } from '@/market/contract';
import { clothingCatalog } from '@/utils/clothingCatalog';
import { furnitureCatalog } from '@/utils/furnitureCatalog';
import { AggregatorShopFilterBar } from '../src/components/aggregator/AggregatorShopFilterBar';
import { collectAggregatorShopFacets, EMPTY_SHOP_FILTERS } from '../src/components/aggregator/aggregatorShopFilters';
import { buildAggregatorPageView } from '../src/components/aggregator/aggregatorUtils';
import { isUncollected, readShopCollection } from '../src/components/aggregator/shopCollection';

const CATALOGS = [furnitureCatalog, clothingCatalog];
const [ownedChair, missingChair] = furnitureCatalog.items;
const [ownedCoat, missingCoat] = clothingCatalog.items;
const listing = (id: string, item_name: string, extra: Partial<AggregatorItem> = {}): AggregatorItem => ({
  id,
  item_name,
  created_at: '2026-12-22T09:00:00+08:00',
  ...extra,
});

beforeEach(async () => {
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  await setLanguage('zh-CN');
});
afterEach(() => vi.unstubAllGlobals());

const mark = (catalog: typeof furnitureCatalog, ...ids: string[]) =>
  localStorage.setItem(catalog.progressKey, JSON.stringify(ids));

describe('readShopCollection', () => {
  it('leaves only the names that are not marked as collected in either handbook', () => {
    mark(furnitureCatalog, String(ownedChair.id));
    mark(clothingCatalog, String(ownedCoat.id));
    const collection = readShopCollection(CATALOGS);

    expect(collection.unmarked).toEqual([]);
    expect(isUncollected(listing('1', ownedChair.name), collection)).toBe(false);
    expect(isUncollected(listing('2', missingChair.name), collection)).toBe(true);
    expect(isUncollected(listing('3', ownedCoat.name), collection)).toBe(false);
    expect(isUncollected(listing('4', ` ${missingCoat.name} `), collection)).toBe(true);
  });

  it('does not call items outside the handbooks uncollected', () => {
    const collection = readShopCollection(CATALOGS);
    expect(isUncollected(listing('1', '不在图鉴里的种子'), collection)).toBe(false);
    expect(isUncollected({ id: '2' } as AggregatorItem, collection)).toBe(false);
  });

  it('names the handbooks that have no marks at all', () => {
    expect(readShopCollection(CATALOGS).unmarked).toEqual(['furniture', 'clothing']);
    mark(furnitureCatalog, String(ownedChair.id));
    expect(readShopCollection(CATALOGS).unmarked).toEqual(['clothing']);
  });
});

describe('buildAggregatorPageView with the collection record', () => {
  const items = [
    listing('owned', ownedChair.name, { catalog_category: '家具', catalog_quality: '蓝色' }),
    listing('blue', missingChair.name, { catalog_category: '家具', catalog_quality: '蓝色' }),
    listing('purple', missingCoat.name, { catalog_category: '服饰', catalog_quality: '紫色' }),
    listing('seed', '不在图鉴里的种子', { catalog_category: '种子' }),
  ];
  const response = { data: { items } } as unknown as AggregatorFetchResponse<AggregatorListData>;
  const view = (options: Partial<Parameters<typeof buildAggregatorPageView>[2]>) =>
    buildAggregatorPageView('shop', response, {
      localOrder: 'recent',
      page: 1,
      limit: 20,
      localSearchPaginated: true,
      now: Date.parse('2026-12-22T10:00:00+08:00'),
      ...options,
    });
  const ids = (options: Parameters<typeof view>[0]) => view(options).listings.map(({ item }) => item.id).sort();

  beforeEach(() => mark(furnitureCatalog, String(ownedChair.id)));

  it('keeps every listing until the record is given', () => {
    expect(ids({})).toEqual(['blue', 'owned', 'purple', 'seed']);
    expect(ids({ shopCollection: null })).toEqual(['blue', 'owned', 'purple', 'seed']);
  });

  it('works alone and together with the other filters', () => {
    const shopCollection = readShopCollection(CATALOGS);
    expect(ids({ shopCollection })).toEqual(['blue', 'purple']);
    expect(view({ shopCollection }).total).toBe(2);
    expect(ids({ shopCollection, shopFilters: { ...EMPTY_SHOP_FILTERS, categories: ['家具'] } })).toEqual(['blue']);
  });
});

describe('AggregatorShopFilterBar switch', () => {
  const render = (props: Record<string, unknown>) =>
    renderToStaticMarkup(createElement(AggregatorShopFilterBar, {
      filters: EMPTY_SHOP_FILTERS,
      facets: collectAggregatorShopFacets([listing('a', missingChair.name, { catalog_category: '家具' })], EMPTY_SHOP_FILTERS),
      expanded: false,
      isMobile: false,
      loading: false,
      aggregated: true,
      scannedCount: 10,
      upstreamTotal: 10,
      matchedCount: 3,
      uncollectedOnly: false,
      onToggleUncollected: vi.fn(),
      onToggleExpanded: vi.fn(),
      onToggleTag: vi.fn(),
      onClearGroup: vi.fn(),
      onRemoveChip: vi.fn(),
      onClearAll: vi.fn(),
      ...props,
    } as never));

  it('is off by default and shows no chip or reminder', () => {
    const html = render({ unmarkedCatalogs: ['furniture'] });
    expect(html).toContain('data-testid="shop-filter-uncollected" aria-pressed="false"');
    expect(html).not.toContain('data-shop-active-chip="uncollected"');
    expect(html).not.toContain('data-shop-unmarked');
  });

  it('can be cleared like the other filters and reminds about handbooks without marks', () => {
    const html = render({ uncollectedOnly: true, unmarkedCatalogs: ['clothing'] });
    expect(html).toContain('data-testid="shop-filter-uncollected" aria-pressed="true"');
    expect(html).toContain('data-shop-active-chip="uncollected"');
    expect(html).toContain('data-testid="shop-filter-clear-all"');
    expect(html).toContain(i18n.t('aggregator.itemFilter.scopeExact', { matched: 3 }));
    expect(html).toContain('data-shop-unmarked="clothing"');
    expect(html).not.toContain('data-shop-unmarked="furniture"');
  });
});
