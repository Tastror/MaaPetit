import details from '@/data/handbook/cropDetails.json';
import { shiftDay } from './calendarTime';
import { CROP_CATALOG } from './cropPlantingData';

// 玩家确认的可用总地块上限。所有分组共用这份面积。
export const MAX_CROP_PLOTS = 90;

// 规划器选用互不重叠的 2×2，不把示意图中共享植株的相邻方阵重复计数。
// 同种成熟亲株各一株，空余两格补种。判定失败不会消耗田里的作物。
export const KING_SQUARE = {
  plots: 4,
  seeds: 2,
  giant: 1,
  alien: 1,
  consumedOnSuccess: 4,
  consumedOnFailure: 0,
} as const;

/** 同一种作物扣除保留量后能凑齐的阵料套数。串行补阵可复用地块，此处不按面积截断。 */
export function kingSetsFromStock(stock: { seeds: number; giant: number; alien: number } | undefined) {
  if (!stock) return 0;
  return Math.min(
    Math.floor(stock.seeds / KING_SQUARE.seeds),
    Math.floor(stock.giant / KING_SQUARE.giant),
    Math.floor(stock.alien / KING_SQUARE.alien),
  );
}

// singleDay 只能直接确认单日作物。其余按本次核对过的种子 ID 记录，
// 以后新增的多茬作物需核对首熟天数，不能从 stages 或 rounds 推断。
const twoDaySeeds = new Set([
  30213, 30259, 120006, 120038, 120052, 120066, // 番茄、百香果、甜瓜、土豆、菠萝、卷心菜
  120094, 120108, 120122, 120136, 120150, 120206, // 玉米、草莓、黄瓜、胡萝卜、茄子、蓝莓
]);

const crops = new Map(CROP_CATALOG.map(crop => [crop.seedId, crop]));
const handbook: Readonly<Record<number, (typeof details.crops)[keyof typeof details.crops]>> = details.crops;

export function getPlannerCrop(seedId: number) {
  const crop = crops.get(seedId);
  const entry = handbook[seedId];
  if (!crop || !entry) throw new RangeError(`Unknown crop seed: ${seedId}`);
  if (!crop.singleDay && !twoDaySeeds.has(seedId)) {
    throw new RangeError(`Unknown first harvest interval for seed: ${seedId}`);
  }
  // 首熟、复熟和成王重试均按未使用速生促根肥的自然周期计。该肥对失败后重试间隔的影响待核实。
  const firstHarvestDays = crop.singleDay ? 1 : 2;
  return {
    crop,
    // 使用图鉴稳定的形态键。果实 ID 和 maxFruits 均不表示可移栽亲株数量。
    fruitIds: entry.fruits,
    firstHarvestDays,
    regrowthDays: crop.rounds > 1 ? firstHarvestDays : null,
    kingRetryDays: firstHarvestDays,
  } as const;
}

// 调用方用 petitServerDayKey(ms, server) 按服务器 06:00 日切取得起始游戏日。
function nextMaturityDay(startGameDay: string, days: number): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startGameDay) || shiftDay(startGameDay, 0) !== startGameDay) {
    throw new RangeError('Invalid game day');
  }
  const harvest = shiftDay(startGameDay, days);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(harvest)) throw new RangeError('Harvest date out of range');
  return harvest;
}

/** 首茬从播种日计，后续每茬从上次实际采摘日重新计一个生长周期。 */
export function cropHarvestDay(seedId: number, startGameDay: string, round = 1): string {
  const profile = getPlannerCrop(seedId);
  const days = round === 1 ? profile.firstHarvestDays : profile.regrowthDays;
  if (!Number.isInteger(round) || round < 1 || round > profile.crop.rounds || days === null) {
    throw new RangeError('Invalid harvest round');
  }
  return nextMaturityDay(startGameDay, days);
}

/** 任意一茬成王失败都保留四格作物，等同种作物下个生长周期成熟时再判定。 */
export function cropKingRetryDay(seedId: number, failedGameDay: string): string {
  return nextMaturityDay(failedGameDay, getPlannerCrop(seedId).kingRetryDays);
}
