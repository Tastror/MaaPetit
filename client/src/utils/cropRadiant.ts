import { RADIANT_PITY_TABLE, type CropDef, type CropMutantDef, type MutantColorTag } from './cropPlantingData';

export interface RadiantEvalEntry {
  mutant: CropMutantDef;
  matchedCount: number;
  boosted: boolean;
  effectiveWeight: number;
  /** 在触发「焕彩」前提下，抽中这一款的占比（0~1） */
  shareWhenRadiant: number;
  /** 已成王时，得到这一款焕彩果王的概率（0~1），等于焕彩触发率乘以款式占比 */
  overallProb: number;
}

export interface RadiantEvalResult {
  pityCommonCount: number;
  /** 已成王时，按当前保底档位触发焕彩的概率（0~1） */
  radiantTriggerProb: number;
  entries: RadiantEvalEntry[];
}

/** 按周围 1 格的颜色标签和连续普通果王次数计算成王后的分布，不包含成王概率。 */
export function evaluateRadiantProbabilities(
  crop: CropDef,
  pityCommonCount: number,
  surroundingTagCounts: Readonly<Partial<Record<MutantColorTag, number>>>,
): RadiantEvalResult {
  const clampedPity = Math.max(0, Math.min(4, Math.floor(pityCommonCount)));
  const pityRow = RADIANT_PITY_TABLE[clampedPity] ?? RADIANT_PITY_TABLE[0];
  const radiantTriggerProb = pityRow.radiantPct / 100;

  const raw = crop.mutants.map((mutant) => {
    const matchedCount = mutant.colorTags.reduce(
      (sum, tag) => sum + Math.max(0, Math.floor(surroundingTagCounts[tag] ?? 0)),
      0,
    );
    const boosted = matchedCount >= mutant.tagThreshold;
    const effectiveWeight = mutant.baseWeight + (boosted ? mutant.tagBoostWeight : 0);
    return { mutant, matchedCount, boosted, effectiveWeight };
  });

  const totalWeight = raw.reduce((s, item) => s + item.effectiveWeight, 0) || 1;
  const entries: RadiantEvalEntry[] = raw.map((item) => {
    const shareWhenRadiant = item.effectiveWeight / totalWeight;
    return {
      ...item,
      shareWhenRadiant,
      overallProb: radiantTriggerProb * shareWhenRadiant,
    };
  });

  return {
    pityCommonCount: clampedPity,
    radiantTriggerProb,
    entries,
  };
}
