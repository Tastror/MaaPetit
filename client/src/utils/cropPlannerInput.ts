import { petitServerDayKey } from '@/stores/accountStateStore';
import type { GameServer } from '@/types/config';
import { getPlannerCrop, KING_SQUARE, kingSetsFromStock, MAX_CROP_PLOTS } from './cropPlannerData';
import {
  checkCropTarget, checkPityCount, rateProbability, resolveCropRates,
  type CropRates, type CropRatesBySeed, type CropTarget,
} from './cropPlannerRates';

export type CropGoal = CropTarget & {
  count: number;
  owned: number; // 调用方须在各目标间互斥分配已有收获，同一份收获只能抵扣一个目标。
};

export interface CropStock {
  seeds: number;
  giant: number; // 可移栽的成熟丰硕植株总数，含保留量
  alien: number; // 可移栽的成熟奇异植株总数，含保留量
  keepGiant: number;
  keepAlien: number;
}

export interface CropPlanInput {
  plots: number;
  goals: readonly CropGoal[];
  stock: Readonly<Partial<Record<number, CropStock>>>;
  // 只带入工作台手填的连续普通果王数。种植等级和解锁提示留在界面层。
  pity: number | null;
  rates?: CropRatesBySeed;
}

function checkCount(value: number, min = 0) {
  if (!Number.isSafeInteger(value) || value < min) throw new RangeError('Invalid crop quantity');
}

function checkedSeed(key: string) {
  const seedId = Number(key);
  if (String(seedId) !== key) throw new RangeError('Invalid seed ID');
  getPlannerCrop(seedId);
  return seedId;
}

function availableStock(item: CropStock) {
  const { seeds, giant, alien, keepGiant, keepAlien } = item;
  for (const amount of [seeds, giant, alien, keepGiant, keepAlien]) checkCount(amount);
  if (keepGiant > giant || keepAlien > alien) throw new RangeError('Reserved plants exceed stock');
  return { seeds, giant: giant - keepGiant, alien: alien - keepAlien };
}

/**
 * 在点击计算时生成一份可传给 Worker 的快照。每种作物只扣一次保留量，
 * 没有填入的种子或植株不参与分配。这里不读写本地进度或旧计划。
 */
export function createCropPlanSnapshot(input: CropPlanInput, server: GameServer, now: number) {
  const { plots, goals, stock, pity, rates = {} } = input;
  if (!Number.isInteger(plots) || plots < 1 || plots > MAX_CROP_PLOTS) throw new RangeError('Invalid plot count');
  if (!Array.isArray(goals) || !goals.length) throw new RangeError('Missing crop goals');
  checkPityCount(pity);
  for (const [key, row] of Object.entries(rates)) {
    checkedSeed(key);
    if (!row) continue;
    for (const rate of [row.giant, row.alien, row.king]) rateProbability(rate ?? null);
  }

  // 计算时固定每个目标的出率及来源。非目标作物的记录不进入本次试算。
  const effectiveRates: Partial<Record<number, CropRates>> = {};
  const pending = new Set<number>();
  // Array.from 会逐项检查空槽。仅保留计算字段，避免把表单回调带进 Worker。
  const targets = Array.from(goals, (goal: CropGoal): CropGoal & { missing: number } => {
    checkCropTarget(goal);
    const { seedId, kind, count, owned } = goal;
    checkCount(count, 1);
    checkCount(owned);
    effectiveRates[seedId] ??= resolveCropRates(rates[seedId]);
    const missing = Math.max(0, count - owned);
    if (missing && kind !== 'giant' && kind !== 'alien') pending.add(seedId);
    return kind === 'variant'
      ? { seedId, kind, count, owned, missing, fruitId: goal.fruitId }
      : { seedId, kind, count, owned, missing };
  });

  const available: Partial<Record<number, ReturnType<typeof availableStock>>> = {};
  let squares = 0;
  for (const [key, item] of Object.entries(stock)) {
    if (!item) continue;
    const seedId = checkedSeed(key);
    const usable = availableStock(item);
    available[seedId] = usable;
    if (pending.has(seedId)) squares += kingSetsFromStock(usable);
  }

  return {
    gameDay: petitServerDayKey(now, server), plots, goals: targets, available, pity,
    rates: effectiveRates,
    // 仅表示本轮按现有库存可摆出的独占方阵上限，不保证成王，也不代表推荐数量。
    maxKingSquares: Math.min(squares, Math.floor(plots / KING_SQUARE.plots)),
  };
}

export type CropPlanSnapshot = ReturnType<typeof createCropPlanSnapshot>;
