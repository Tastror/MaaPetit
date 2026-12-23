import { describe, expect, it } from 'vitest';
import { CROP_CATALOG } from '@/utils/cropPlantingData';
import { evaluateRadiantProbabilities } from '@/utils/cropRadiant';
import { evaluateRadiantProbabilities as workbenchEvaluator } from '@/utils/cropPlanting';

const wheat = CROP_CATALOG.find(crop => crop.seedId === 30212)!;

describe('radiant variants given a king fruit', () => {
  it('keeps the workbench entry point backed by the same evaluator', () => {
    expect(workbenchEvaluator).toBe(evaluateRadiantProbabilities);
  });

  it('preserves the base weights and probabilities for all 68 variants', () => {
    expect(CROP_CATALOG).toHaveLength(17);
    for (const crop of CROP_CATALOG) {
      const { entries } = evaluateRadiantProbabilities(crop, 0, {});
      expect(entries, crop.name).toHaveLength(4);
      expect(entries.map(entry => entry.mutant.fruitId)).toEqual(crop.mutants.map(mutant => mutant.fruitId));
      expect(entries.reduce((sum, entry) => sum + entry.effectiveWeight, 0)).toBe(10_000);
      for (const entry of entries) {
        const { isMaterial, name } = entry.mutant;
        expect(entry.boosted, name).toBe(false);
        expect(entry.effectiveWeight, name).toBe(isMaterial ? 1000 : 3000);
        expect(entry.shareWhenRadiant, name).toBeCloseTo(isMaterial ? 0.1 : 0.3);
        expect(entry.overallProb, name).toBeCloseTo(isMaterial ? 0.01 : 0.03);
      }
    }
  });

  it('adds the configured bonus once at the inclusive threshold for every variant', () => {
    for (const crop of CROP_CATALOG) {
      crop.mutants.forEach((mutant, index) => {
        const atCount = (count: number) =>
          evaluateRadiantProbabilities(crop, 0, { [mutant.colorTags[0]]: count }).entries[index];
        const below = atCount(mutant.tagThreshold - 1);
        expect(below.boosted, mutant.name).toBe(false);
        expect(below.effectiveWeight, mutant.name).toBe(mutant.baseWeight);
        for (const count of [mutant.tagThreshold, mutant.tagThreshold + 1]) {
          const entry = atCount(count);
          expect(entry.boosted, mutant.name).toBe(true);
          expect(entry.effectiveWeight, mutant.name).toBe(mutant.baseWeight + mutant.tagBoostWeight);
        }
      });
    }
  });

  it('sums matching color tags and normalizes simultaneous bonuses across the pool', () => {
    const { entries } = evaluateRadiantProbabilities(wheat, 2, { 变异绿: 1.8, 变异青: 1, 变异红: -1 });
    expect(entries.map(entry => entry.matchedCount)).toEqual([2, 0, 2, 2]);
    expect(entries.map(entry => entry.effectiveWeight)).toEqual([7000, 3000, 7000, 1000]);
    expect(entries[0].shareWhenRadiant).toBeCloseTo(7 / 18, 10);
    expect(entries[0].overallProb).toBeCloseTo(7 / 36, 10);
  });

  it.each([
    [-1, 0, 0.1], [0, 0, 0.1], [1, 1, 0.2], [2.9, 2, 0.5], [3, 3, 0.6], [4, 4, 1], [5, 4, 1],
  ])('applies pity %s after king formation, independently of variant shares', (count, clamped, trigger) => {
    const result = evaluateRadiantProbabilities(wheat, count, { 变异红: 2 });
    expect(result.pityCommonCount).toBe(clamped);
    expect(result.radiantTriggerProb).toBe(trigger);
    expect(result.entries.reduce((sum, entry) => sum + entry.shareWhenRadiant, 0)).toBeCloseTo(1, 10);
    expect(result.entries.reduce((sum, entry) => sum + entry.overallProb, 0)).toBeCloseTo(trigger, 10);
    expect(result.entries[1].shareWhenRadiant).toBe(0.5);
    expect(result.entries[1].overallProb).toBe(trigger * 0.5);
  });
});
