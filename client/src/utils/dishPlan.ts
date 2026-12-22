/** An observation of one physical shop stack. Index order is the game's picker order. */
export interface DishStack {
  slot: number;
  name: string;
  stamina: number;
  buff: boolean;
  perfect: boolean;
  prices: number[];
}

export interface DishScan {
  scan: string;
  time: string;
  skipped: number;
  dishes: DishStack[];
}

export function parseDishScan(raw: string, token: string): DishScan {
  const data = JSON.parse(raw);
  const positive = (n: unknown) => typeof n === 'number' && Number.isSafeInteger(n) && n > 0;
  const slots = new Set<number>();
  if (data?.scan !== token || !Array.isArray(data.dishes) || !Number.isFinite(Date.parse(data.time)) ||
      !Number.isSafeInteger(data.skipped) || data.skipped < 0) throw new Error('Invalid shop scan');
  for (const row of data.dishes) {
    if (!Number.isSafeInteger(row?.slot) || row.slot < 0 || slots.has(row.slot) || !positive(row.stamina) ||
        typeof row.name !== 'string' || !row.name || typeof row.buff !== 'boolean' || typeof row.perfect !== 'boolean' ||
        !Array.isArray(row.prices) || !row.prices.length || row.prices.length > 99 || !row.prices.every(positive)) {
      throw new Error('Invalid shop stack');
    }
    slots.add(row.slot);
  }
  const { scan, time, skipped, dishes } = data;
  return { scan, time, skipped, dishes };
}

export type Policy = { mode: 'ratio' | 'reserve'; value: number };

export function planDishes(dishes: DishStack[], policy: Policy, protectedSlots: ReadonlySet<number>,
                           overrides: ReadonlyMap<string, number>) {
  const groups = dishes.flatMap(dish => {
    const prices = new Map<number, number[]>();
    dish.prices.forEach((price, i) => {
      const indices = prices.get(price) ?? [];
      indices.push(i);
      prices.set(price, indices);
    });
    return Array.from(prices, ([price, indices]) => ({
      dish, price, indices, key: dish.slot + '/' + price, ratio: dish.stamina / price, sell: 0,
    }));
  }).sort((a, b) => b.ratio - a.ratio || a.dish.slot - b.dish.slot);

  const sell: Record<number, number[]> = {};
  let stamina = 0;
  let coins = 0;
  let count = 0;
  // Count protected and manually retained servings before allocating the reserve.
  for (const group of groups) {
    const { dish, key, indices } = group;
    const manual = protectedSlots.has(dish.slot) ? 0 : overrides.get(key);
    if (manual === undefined || !Number.isFinite(manual)) continue;
    group.sell = Math.max(0, Math.min(indices.length, Math.floor(manual)));
    stamina += (indices.length - group.sell) * dish.stamina;
  }
  for (const group of groups) {
    const { dish, indices, key, ratio, price } = group;
    if (!protectedSlots.has(dish.slot) && !Number.isFinite(overrides.get(key))) {
      const keep = policy.mode === 'ratio'
        ? (ratio >= policy.value ? indices.length : 0)
        : Math.min(indices.length, Math.max(0, Math.ceil((policy.value - stamina) / dish.stamina)));
      group.sell = indices.length - keep;
      stamina += keep * dish.stamina;
    }
    if (group.sell) (sell[dish.slot] ??= []).push(...indices.slice(0, group.sell));
    count += group.sell;
    coins += group.sell * price;
  }
  return { groups, sell, stamina, coins, count };
}
