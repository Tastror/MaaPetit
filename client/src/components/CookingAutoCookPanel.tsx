import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import clsx from 'clsx';
import { Check, Compass, Flame, Plus, Square } from 'lucide-react';
import { SelectDropdown } from './ui/SelectDropdown';
import { ConfirmDialog } from './ConfirmDialog';
import { IngredientGroupManager } from './IngredientGroupManager';
import { AutoCookAddRecipe, AutoCookPlanList, AutoCookReserveList } from './CookingAutoCookPlanEditor';
import type { CuisineInventory } from '@/services/cuisineRecordService';
import { cuisineScanAvailable, startAutoCook, stopCuisineScan, useCuisineScan } from '@/services/cuisineScanService';
import { useAutoCookPlanStore, useExplorePlanStore } from '@/stores/cookingAutoCookPlanStore';
import { useCuisineRecordStore } from '@/stores/cuisineRecordStore';
import { useIngredientGroups } from '@/hooks/useIngredientGroups';
import { hasCuisineAlbumData, ownedRecipeIds } from '@/utils/cuisineOwnedRecipes';
import { getRecipeStatus } from '@/utils/cuisineRecipeStatus';
import {
  AUTO_COOK_MAX_DISHES,
  AUTO_COOK_QUALITIES,
  EXPLORE_CATEGORIES,
  AUTO_COOK_STARS,
  autoCookParams,
  explorable as canExplore,
  needsUnlock,
  plannable,
  stillToExplore,
  type AutoCookPlan,
  type StockLimits,
} from '@/utils/cookingAutoCookPlan';
import type { RecipeStatusInfo } from '@/utils/cuisineRecipeStatus';
import { CUISINE_RECIPES, getRecipeName, type CuisineRecipe } from '@/utils/cuisineRecipes';

const recipeById = new Map(CUISINE_RECIPES.map((recipe) => [recipe.id, recipe]));

type PanelMode = 'cook' | 'explore';

/** 两个页签发起的是同一个任务（自动做菜），运行中两边都显示「停止」 */
function RunButton({ plan, mode }: { plan: AutoCookPlan; mode: PanelMode }) {
  const { t } = useTranslation();
  const explore = mode === 'explore';
  const kind = useCuisineScan((state) => state.kind);
  const message = useCuisineScan((state) => (state.messageKind === 'autoCook' ? state.message : ''));
  const available = cuisineScanAvailable();
  const note = !available ? t('cookingWorkbench.autoCookDesktopOnly') : message;
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      {note && <span className="text-caption text-text-muted" role="status">{note}</span>}
      {kind === 'autoCook' ? (
        <button
          type="button"
          onClick={stopCuisineScan}
          className="mp-btn mp-btn-sm mp-btn-danger shrink-0"
          data-autocook-run="running"
        >
          <Square className="h-3.5 w-3.5 shrink-0" />
          {t('cookingWorkbench.autoCookStop')}
        </button>
      ) : (
        <button
          type="button"
          onClick={() => void startAutoCook(autoCookParams(plan, explore))}
          disabled={!available || kind !== null || plan.entries.length === 0}
          data-mp-tooltip={t(explore ? 'cookingWorkbench.exploreStartHint' : 'cookingWorkbench.autoCookStartHint')}
          className="mp-btn mp-btn-sm mp-btn-primary shrink-0"
          data-autocook-run
        >
          {explore ? <Compass className="h-3.5 w-3.5 shrink-0" /> : <Flame className="h-3.5 w-3.5 shrink-0" />}
          {t(explore ? 'cookingWorkbench.exploreStart' : 'cookingWorkbench.autoCookStart')}
        </button>
      )}
    </span>
  );
}

/**
 * 料理记录说还没学会的菜要加进自动做菜时的弹窗：自动做菜会跳过它，可以只加入自动探索，
 * 或者两边都加（探索完学会了，下次自动做菜就会做）。
 */
export function ExploreFirstDialog({
  recipe,
  info,
  collected = null,
  onClose,
}: {
  /** 要问的菜；null 时不显示 */
  recipe: CuisineRecipe | null;
  info: RecipeStatusInfo | undefined;
  /** 图鉴收集了没有（自由烹饪专属的菜只看这个）；null 是不知道 */
  collected?: boolean | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const id = recipe?.id ?? '';
  const cookFull = useAutoCookPlanStore((state) => state.plan.entries.length >= AUTO_COOK_MAX_DISHES);
  const exploring = useExplorePlanStore((state) => state.plan.entries.some((entry) => entry.recipe === id));
  const exploreFull = useExplorePlanStore((state) => state.plan.entries.length >= AUTO_COOK_MAX_DISHES);
  if (!recipe) return null;
  const canAddExplore = !exploring && !exploreFull && canExplore(info, recipe, collected);
  const explore = () => useExplorePlanStore.getState().add(recipe.id, 0, 'unlock');
  const message = [
    t('cookingWorkbench.exploreFirstBody'),
    exploring ? t('cookingWorkbench.exploreFirstInList') : exploreFull ? t('cookingWorkbench.exploreFirstFull') : '',
  ].filter(Boolean).join(' ');
  return (
    <ConfirmDialog
      open
      title={t('cookingWorkbench.exploreFirstTitle', { name: getRecipeName(recipe) })}
      message={message}
      cancelText={t('common.cancel')}
      secondaryConfirmText={canAddExplore ? t('cookingWorkbench.exploreFirstExplore') : undefined}
      onSecondaryConfirm={canAddExplore ? () => { explore(); onClose(); } : undefined}
      confirmText={t(canAddExplore ? 'cookingWorkbench.exploreFirstBoth' : 'cookingWorkbench.exploreFirstCook')}
      confirmDisabled={cookFull}
      onConfirm={() => {
        if (canAddExplore) explore();
        useAutoCookPlanStore.getState().add(recipe.id);
        onClose();
      }}
      onCancel={onClose}
      layerClassName="z-[170]"
    />
  );
}

const planToggle = (added: boolean) =>
  clsx(
    'relative z-10 inline-flex h-[20px] shrink-0 items-center gap-0.5 whitespace-nowrap rounded-xs px-1.5 text-caption font-medium text-accent disabled:opacity-40',
    added ? 'bg-accent/15' : 'hover:bg-accent/10',
  );

/**
 * 菜谱卡片右下角的「+自动做菜」：已在清单里时显示「✓ 自动做菜」，再点一下移出。份数等在「自动做菜」页签里调。
 * 料理记录说还没学会的菜（自由烹饪专属的菜是图鉴里没收集）先弹窗问（见 ExploreFirstDialog）。
 */
export function AutoCookToggleButton({
  recipe,
  info,
  collected = null,
}: {
  recipe: CuisineRecipe;
  info: RecipeStatusInfo | undefined;
  collected?: boolean | null;
}) {
  const { t } = useTranslation();
  const added = useAutoCookPlanStore((state) => state.plan.entries.some((entry) => entry.recipe === recipe.id));
  const full = useAutoCookPlanStore((state) => state.plan.entries.length >= AUTO_COOK_MAX_DISHES);
  const [asking, setAsking] = useState(false);
  const toggle = () => {
    if (added) useAutoCookPlanStore.getState().remove(recipe.id);
    else if (needsUnlock(info, recipe, collected)) setAsking(true);
    else useAutoCookPlanStore.getState().add(recipe.id);
  };
  return (
    <>
      <button
        type="button"
        onClick={toggle}
        // A dish not learned yet still opens the dialog when the list is full: it can go to Auto-Explore alone.
        disabled={!added && full && !needsUnlock(info)}
        aria-pressed={added}
        data-mp-tooltip={t(added ? 'cookingWorkbench.autoCookAddedTip' : full ? 'cookingWorkbench.autoCookFull' : 'cookingWorkbench.autoCookAddTip', { count: AUTO_COOK_MAX_DISHES })}
        className={planToggle(added)}
        data-autocook-toggle={recipe.id}
      >
        {added ? <Check className="h-3 w-3" /> : <Plus className="h-3 w-3" />}
        {t('cookingWorkbench.tabAutoCook')}
      </button>
      <ExploreFirstDialog recipe={asking ? recipe : null} info={info} collected={collected} onClose={() => setAsking(false)} />
    </>
  );
}

/**
 * 料理卡片、料理详情和友邻轻量食谱卡共用的「+自动做菜」：自动做菜做得了的菜才放（自由烹饪专属的菜也算）。
 * 没给 info 时按当前料理记录算（友邻那边没有工作台的状态表），记录还没读过就先读一次。
 */
export function PlanButton({ recipe, info }: { recipe: CuisineRecipe; info?: RecipeStatusInfo }) {
  const record = useCuisineRecordStore((state) => state.view?.record ?? null);
  const loaded = useCuisineRecordStore((state) => state.view !== null);
  useEffect(() => {
    if (!info && !loaded) void useCuisineRecordStore.getState().load();
  }, [info, loaded]);
  const owned = useMemo(() => ownedRecipeIds(record), [record]);
  // 自由烹饪专属菜只认图鉴收集：没同步过万象收藏时不知道（null）
  const collected = hasCuisineAlbumData(record, owned) ? owned.has(recipe.id) : null;
  const status = info ?? getRecipeStatus(recipe, record, owned.has(recipe.id));
  return plannable(recipe) ? <AutoCookToggleButton recipe={recipe} info={status} collected={collected} /> : null;
}

/**
 * 工作台「自动做菜」页签：排好要做的菜、份数和食材，从这里发起时只用这里的方案。
 * ``mode="explore"`` 是「自动探索」页签：只列还没学会的菜，每道只探索，方案另存一份。
 */
export function CookingAutoCookPanel({
  statusById,
  inventory,
  mode = 'cook',
  collected,
}: {
  statusById: Map<string, RecipeStatusInfo>;
  inventory: CuisineInventory | null;
  mode?: PanelMode;
  /**
   * 图鉴已收集的菜：自由烹饪专属的菜只在没收集时能探索、自动做菜只做收集了的；null 是没同步过万象收藏，
   * 这些菜都不探索，自动做菜照常做
   */
  collected?: ReadonlySet<string> | null;
}) {
  const { t } = useTranslation();
  const explore = mode === 'explore';
  const store = explore ? useExplorePlanStore : useAutoCookPlanStore;
  // 自动做菜里没学会的菜：清单那一行直接转去自动探索；搜索加菜时先弹窗问
  const toExplore = explore ? undefined : (recipeId: string) => useExplorePlanStore.getState().add(recipeId, 0, 'unlock');
  const [asking, setAsking] = useState<string | null>(null);
  const [clearMode, setClearMode] = useState<PanelMode | null>(null);
  const plan = store((state) => state.plan);
  const running = useCuisineScan((state) => state.kind !== null);
  const { setEntries, setReserveAll, setQuality, setStars, setStopWhenFull, clear } = store.getState();
  const explorable = useCallback(
    (recipe: CuisineRecipe) => canExplore(statusById.get(recipe.id), recipe, collected ? collected.has(recipe.id) : null),
    [statusById, collected],
  );
  // 探索清单里已经学会的菜自动移出（见 stillToExplore）；任务运行期间不改清单。
  useEffect(() => {
    if (!explore || running) return;
    const kept = stillToExplore(plan.entries, statusById, collected ?? undefined);
    if (kept.length < plan.entries.length) setEntries(kept);
  }, [explore, running, plan.entries, statusById, collected, setEntries]);
  const qualityOptions = AUTO_COOK_QUALITIES.map((quality) => ({
    value: quality,
    label: t(`cookingWorkbench.autoCookQuality_${quality}`),
  }));
  const starOptions = AUTO_COOK_STARS.map((stars) => ({
    value: String(stars),
    label: t(`cookingWorkbench.autoCookStars_${stars}`),
  }));
  const groups = useIngredientGroups();
  const limits: StockLimits = { maxQuality: plan.maxQuality, maxStars: plan.maxStars, reserve: plan.reserve, groups };

  return (
    <section className="shrink-0 space-y-3" data-cooking-autocook={explore ? 'explore' : ''}>
      <div className="flex flex-wrap items-center gap-3">
        <AutoCookAddRecipe
          entries={plan.entries}
          statusById={statusById}
          onChange={setEntries}
          only={explore ? explorable : undefined}
          categories={explore ? EXPLORE_CATEGORIES : undefined}
          onUnlearned={explore ? undefined : setAsking}
          collected={collected}
        />
        <ExploreFirstDialog
          recipe={asking ? recipeById.get(asking) ?? null : null}
          info={asking ? statusById.get(asking) : undefined}
          collected={asking && collected ? collected.has(asking) : null}
          onClose={() => setAsking(null)}
        />
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <RunButton plan={plan} mode={mode} />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-text-secondary">
        <label className="inline-flex items-center gap-2">
          {t('cookingWorkbench.autoCookQuality')}
          <SelectDropdown
            value={plan.maxQuality}
            options={qualityOptions}
            onChange={(value) => setQuality(value as typeof plan.maxQuality)}
            ariaLabel={t('cookingWorkbench.autoCookQuality')}
            minMenuWidth={150}
            triggerClassName="mp-control-sm"
          />
        </label>
        <label className="inline-flex items-center gap-2" data-mp-tooltip={t('cookingWorkbench.autoCookStarsHint')}>
          {t('cookingWorkbench.autoCookStars')}
          <SelectDropdown
            value={String(plan.maxStars)}
            options={starOptions}
            onChange={(value) => setStars(Number(value) as typeof plan.maxStars)}
            ariaLabel={t('cookingWorkbench.autoCookStars')}
            minMenuWidth={150}
            triggerClassName="mp-control-sm"
          />
        </label>
        <IngredientGroupManager />
        {plan.entries.length > 0 && (
          <button type="button" onClick={() => setClearMode(mode)} className="mp-btn mp-btn-sm mp-btn-ghost mp-btn-destructive ml-auto">
            {t('cookingWorkbench.autoCookClear')}
          </button>
        )}
      </div>
      <ConfirmDialog
        open={clearMode === mode && plan.entries.length > 0}
        title={t('cookingWorkbench.autoCookClear')}
        message={t(explore ? 'cookingWorkbench.exploreClearConfirm' : 'cookingWorkbench.autoCookClearConfirm', {
          count: plan.entries.length,
        })}
        cancelText={t('common.cancel')}
        confirmText={t('cookingWorkbench.autoCookClear')}
        destructive
        confirmOnEnter={false}
        onConfirm={() => { setClearMode(null); clear(); }}
        onCancel={() => setClearMode(null)}
        layerClassName="z-[170]"
      />
      <AutoCookReserveList
        entries={plan.entries}
        reserve={plan.reserve}
        inventory={inventory}
        limits={limits}
        onChange={setReserveAll}
        label={
          <span className="cursor-help" data-mp-tooltip={t('cookingWorkbench.autoCookReserveHint')}>
            {t('cookingWorkbench.autoCookReserve')}
          </span>
        }
      />
      {!explore && (
        <div className="text-xs text-text-secondary">
          <label className="inline-flex cursor-pointer items-center gap-1.5" data-mp-tooltip={t('cookingWorkbench.autoCookStopWhenFullHint')}>
            <input type="checkbox" checked={plan.stopWhenFull} onChange={(event) => setStopWhenFull(event.target.checked)} />
            {t('cookingWorkbench.autoCookStopWhenFull')}
          </label>
        </div>
      )}

      <AutoCookPlanList
        entries={plan.entries}
        statusById={statusById}
        inventory={inventory}
        limits={limits}
        onChange={setEntries}
        emptyText={t(explore ? 'cookingWorkbench.exploreEmpty' : 'cookingWorkbench.autoCookEmpty')}
        explore={explore}
        onExplore={toExplore}
        collected={collected}
      />
      <p className="whitespace-pre-line text-caption text-text-muted">{t(explore ? 'cookingWorkbench.exploreNote' : 'cookingWorkbench.autoCookNote')}</p>
    </section>
  );
}
