/**
 * 自动流里「自动做菜」的「菜谱清单」「单独保留」选项的编辑器（input_type
 * `cooking_plan`、`cooking_reserve`）。用工作台「自动做菜」页签的同一组组件，选项值是
 * 和页签交给智能体的参数同形状的 JSON 文本（见 utils/cookingPlanOption.ts）。
 *
 * 能读到当前账号的料理记录时显示菜谱状态、库存估算和每种食材还能用几个，读不到就不显示。
 * 这个模块带着菜谱和食材资料，由 OptionEditor 按需加载。
 */
import { useEffect, useMemo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { AutoCookAddRecipe, AutoCookPlanList, AutoCookReserveList } from './CookingAutoCookPlanEditor';
import { useCuisineRecordStore } from '@/stores/cuisineRecordStore';
import { useIngredientGroups } from '@/hooks/useIngredientGroups';
import {
  AUTO_COOK_QUALITIES,
  AUTO_COOK_STARS,
  planFromOption,
  planOptionValue,
  reserveFromOption,
  reserveOptionValue,
  type AutoCookQuality,
  type AutoCookStars,
  type StockLimits,
} from '@/utils/cookingAutoCookPlan';
import type { CookingOptionKind } from '@/utils/cookingPlanOption';
import { CUISINE_RECIPES } from '@/utils/cuisineRecipes';
import { getRecipeStatus } from '@/utils/cuisineRecipeStatus';
import { hasCuisineAlbumData, ownedRecipeIds } from '@/utils/cuisineOwnedRecipes';

interface Props {
  kind: CookingOptionKind;
  label: ReactNode;
  value: string;
  /** 值读不出来时显示的说明（选项的 pattern_msg） */
  error: string;
  disabled: boolean;
  onChange: (value: string) => void;
  /** 同一任务交给智能体的参数（cookingOptionParams）：从里面取清单、品质和星级范围、保留数量 */
  params: Record<string, unknown>;
}

const text = (value: unknown) => (typeof value === 'string' ? value : '');

/** 当前账号的料理记录：没加载过就加载一次，失败时只是没有记录 */
function useCuisineRecord() {
  const record = useCuisineRecordStore((state) => state.view?.record ?? null);
  useEffect(() => {
    const store = useCuisineRecordStore.getState();
    if (!store.view && !store.loading) store.load().catch(() => undefined);
  }, []);
  return record;
}

function Invalid({ label, error, disabled, onClear }: { label: ReactNode; error: string; disabled: boolean; onClear: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="min-w-0 space-y-2 text-sm" data-cooking-option="invalid">
      <div className="min-w-0">{label}</div>
      <p className="text-xs text-error">{error}</p>
      <button
        type="button"
        disabled={disabled}
        onClick={onClear}
        className="mp-btn mp-btn-sm"
      >
        {t('cookingPlanOption.clear')}
      </button>
    </div>
  );
}

export function CookingPlanOptionEditor({ kind, label, value, error, disabled, onChange, params }: Props) {
  const { t } = useTranslation();
  const record = useCuisineRecord();
  const owned = useMemo(() => ownedRecipeIds(record), [record]);
  const statusById = useMemo(
    () => new Map(CUISINE_RECIPES.map((recipe) => [recipe.id, getRecipeStatus(recipe, record, owned.has(recipe.id))])),
    [record, owned],
  );
  const inventory = record?.inventory ?? null;
  const groups = useIngredientGroups();
  // Unknown without handbook data: an assorted dish is then not marked as skipped.
  const collected = hasCuisineAlbumData(record, owned) ? owned : null;
  // The task's own ranges, as the agent will get them: the reserve's "usable" and the estimates go by them.
  const ranges: StockLimits = {
    maxQuality: AUTO_COOK_QUALITIES.find((quality) => quality === params.max_quality) as AutoCookQuality | undefined,
    maxStars: AUTO_COOK_STARS.find((stars) => stars === Number(params.max_stars)) as AutoCookStars | undefined,
  };

  if (kind === 'reserve') {
    const reserve = reserveFromOption(value);
    if (!reserve) return <Invalid label={label} error={error} disabled={disabled} onClear={() => onChange('{}')} />;
    return (
      <div className="min-w-0 space-y-2" data-cooking-option="reserve">
        <div className="min-w-0">{label}</div>
        <AutoCookReserveList
          entries={planFromOption(text(params.plan)) ?? []}
          reserve={reserve}
          inventory={inventory}
          limits={ranges}
          onChange={(next) => onChange(reserveOptionValue(next))}
          emptyText={t('cookingPlanOption.reserveEmpty')}
          disabled={disabled}
        />
      </div>
    );
  }

  const entries = planFromOption(value);
  if (!entries) return <Invalid label={label} error={error} disabled={disabled} onClear={() => onChange('[]')} />;
  const limits: StockLimits = { ...ranges, reserve: reserveFromOption(text(params.reserve)) ?? {}, groups };
  const commit = (next: Parameters<typeof planOptionValue>[0]) => onChange(planOptionValue(next));
  return (
    <div className="min-w-0 space-y-2" data-cooking-option="plan">
      <div className="flex min-w-0 items-center justify-between gap-2">
        <div className="min-w-0">{label}</div>
        {entries.length > 0 && (
          <span className="shrink-0 text-xs tabular-nums text-text-secondary">
            {t('cookingPlanOption.summaryDishes', { count: entries.length })}
          </span>
        )}
      </div>
      <AutoCookAddRecipe entries={entries} statusById={statusById} collected={collected} onChange={commit} disabled={disabled} />
      <AutoCookPlanList
        entries={entries}
        statusById={statusById}
        collected={collected}
        inventory={inventory}
        limits={limits}
        onChange={commit}
        emptyText={t('cookingPlanOption.planEmpty')}
        showStockUnknown={false}
        disabled={disabled}
      />
      <p className="text-xs text-text-secondary">{t('cookingPlanOption.planHint')}</p>
    </div>
  );
}
