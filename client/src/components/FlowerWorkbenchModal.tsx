import { FlowerInsights } from './FlowerInsights';
import { FlowerStock, RouteDetails, useFlowerCopy } from './FlowerStock';
import { reconcileStockNotes, availableStock, padSnapshotForManualLayout, parentNeeds, LEDGER_KEY, loadLedger, requirements, validSnapshot } from '@/utils/flowerJournal';
import { Slider } from '@/components/ui/Slider';
import { PageFrame, PageHeader, PageHeaderTabs } from '@/components/ui/PageFrame';
import { useModalFocusTrap } from './ui/Modal';
import { WorkbenchModalShell } from './ui/WorkbenchModalShell';
import { DialogFrame } from './ui/DialogFrame';
import { useFlowerDye } from '@/features/flower-dye';
import { FlowerHandbookDetail } from './handbook/FlowerHandbookDetail';
import { FlowerPlacementPanel, FlowerScanButton, useFlowerScan } from './FlowerPlacementPanel';
import { FlowerBreedingChart } from './FlowerBreedingChart';
import { ColorChip } from './FlowerColorChip';
import { HandbookBack, HandbookFilterRow, HandbookLayoutToggle, HandbookProgressPill, HandbookSearch, HandbookSection,
  WorkbenchNavigationBack, handbookSelected, type HandbookLayout, type ProgressFilter } from './handbook/HandbookUI';
import { ShopSearchButton } from './aggregator/ShopSearchButton';
import './flowerGarden.css';
import { columnLabel, gardenHistogram, heatColor } from '../utils/flowerGardenView';
import { HandbookItemIcon } from './handbook/HandbookItemIcon';
import { flowerIsletName, flowerPinyin, getFlowerDetails, isShopFlower, localizeFlowerText, SHOP_FLOWER_KEYS, shopSeedName, withShopFlowers } from '@/utils/handbookFlowers';
import { getColorName, getFamilyName, getFlowerCategoryLabel, getFlowerDisplayName } from '@/utils/flowerLabels';
import {
  FLOWER_INVENTORY_KEY,
  KNOWN_FLOWER_KEYS,
  MAX_FLOWER_STOCK,
  buildBreedRecommendations,
  collectFlowers,
  getInventoryLayoutInputs,
  getParentStockUpdate,
  readInventory,
  syncParentDraft,
  updateFlowerStock,
  type FlowerInventory,
} from '@/utils/flowerBoard';
import {
  CUSTOM_GARDEN_MAX_SIZE,
  CUSTOM_GARDEN_MIN_SIZE,
  FLOWER_PLAN_KEY,
  MAX_MAX_FLOWER_COUNT,
  canEditFlowerLayout,
  customFlowerPlan,
  defaultFlowerTrial,
  flowerPlanSettings,
  getTargetPriority,
  loadFlowerPlan,
  selectedFlowerRecipes,
  switchFlowerFamily,
  type FlowerPlan,
} from '@/utils/flowerPlan';
import { matchesHandbookQuery, matchesProgress } from '@/utils/handbook';
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { uiLanguage } from '@/i18n';
import { useSaveWorkbenchProgress } from '@/hooks/useSaveWorkbenchProgress';
import { FlowerOptimizationSettings, FlowerOptimizationStatus, useFlowerOptimization } from './FlowerOptimization';
import { AlbumControls } from './handbook/AlbumControls';
import { HandbookBatchMarkButton } from './handbook/HandbookBatchMarkButton';
import clsx from 'clsx';
import { SelectDropdown } from './ui/SelectDropdown';
import { NeighborGiftSelect } from './handbook/NeighborGiftSelect';
import { flowerGiftReactions } from '@/utils/handbookNeighborGifts';
import { neighbors } from '@/utils/handbookNeighbors';
import { countGifts, EMPTY_NEIGHBOR_GIFT_FILTER, matchesGiftFilter } from '@/utils/neighborGifts';
import {
  ChevronDown,
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Ban,
  BarChart3,
  BookOpen,
  Check,
  Droplets,
  Eraser,
  Flower2,
  Grid3X3,
  Info,
  Maximize2,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Plus,
  Sparkles,
  Sprout,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import {
  COLOR_SWATCHES,
  FLOWER_FAMILIES,
  WATER_BONUS_INFO,
  buildBreedingTree,
  canToggleMultiRecipe,
  computeEffectiveBreedingRate,
  estimateYieldDistribution,
  evaluateGarden,
  flowerKey, flowerRoutes, trialRecipe, TRIAL_RECIPES,
  getAllBaseFlowerKeys,
  getFamilyColorTiers,
  getFamilyRecipes,
  getFlowerIconName,
  getMultiRecipeByproductColors,
  getMultiRecipeTopology,
  getNextUnlockableRecipes,
  getWaterBonusPct,
  minimumFlowerParents,
  type BreedingTreeNode,
  type FlowerColorId,
  type FlowerFamilyId,
  type FlowerPlantCell,
  type FlowerRecipe,
  type QuantityMode,
  type SolveMultiRecipeParams,
} from '@/utils/flowerHybrid';

const OWNED_STORAGE_KEY = 'maapetit-flower-owned-v1';
const MAX_COUNT_STORAGE_KEY = 'maapetit-flower-max-count-v1';
const DEFAULT_MAX_FLOWER_COUNT = MAX_FLOWER_STOCK;
const MIN_MAX_FLOWER_COUNT = 4;
const CUSTOM_GARDEN_SIZE_OPTIONS = Array.from(
  { length: CUSTOM_GARDEN_MAX_SIZE - CUSTOM_GARDEN_MIN_SIZE + 1 },
  (_, idx) => CUSTOM_GARDEN_MIN_SIZE + idx,
);
const GARDEN_SIZE_PRESETS = [
  { rows: 5, cols: 5, label: '5×5' },
  { rows: 7, cols: 7, label: '7×7' },
  { rows: 9, cols: 9, label: '9×9' },
] as const;

type WorkbenchTab = 'recipes' | 'simulator' | 'dye';
type FlowerTarget = { family: FlowerFamilyId; color: FlowerColorId };

/** 花系点选按这三类各占一行 */
const FLOWER_FAMILY_GROUPS = ['permanent', 'starsea', 'seasonal'] as const;

interface FlowerWorkbenchModalProps {
  open: boolean;
  onClose: () => void;
  navigationBack?: () => void;
  variant?: 'modal' | 'page';
  backBanner?: ReactNode;
  initialTarget?: (FlowerTarget & { openDetail?: boolean }) | null;
  jumpSeq?: number;
  onJumpToNeighbor?: (id: string) => void;
  onJumpToStarsea?: (id: string) => void;
  /** Opens the aggregator's shop channel with this search (a 格连商店 seed). */
  onSearchAggregator?: (query: string) => void;
}

function loadMaxFlowerCount(): number {
  try {
    const raw = localStorage.getItem(MAX_COUNT_STORAGE_KEY);
    if (raw !== null) {
      const parsed = Number.parseInt(raw, 10);
      if (Number.isFinite(parsed)) {
        return Math.max(MIN_MAX_FLOWER_COUNT, Math.min(MAX_MAX_FLOWER_COUNT, parsed));
      }
    }
  } catch {
    // 忽略损坏的本地存储
  }
  return DEFAULT_MAX_FLOWER_COUNT;
}

function QuantityNumberInput({
  value,
  min,
  max,
  onCommit,
  ariaLabel,
  className,
}: {
  value: number;
  min: number;
  max: number;
  onCommit: (next: number) => void;
  ariaLabel: string;
  className?: string;
}) {
  const [draft, setDraft] = useState(() => String(value));

  useEffect(() => {
    setDraft(String(value));
  }, [value]);

  const commit = (raw: string) => {
    const parsed = Number.parseInt(raw, 10);
    const next = Number.isFinite(parsed) ? Math.max(min, Math.min(max, parsed)) : value;
    setDraft(String(next));
    if (next !== value) {
      onCommit(next);
    }
  };

  return (
    <input
      type="number"
      min={min}
      max={max}
      step={1}
      value={draft}
      aria-label={ariaLabel}
      onChange={(e) => {
        const raw = e.target.value;
        setDraft(raw);
        const parsed = Number.parseInt(raw, 10);
        if (Number.isFinite(parsed) && parsed >= min && parsed <= max) {
          onCommit(parsed);
        }
      }}
      onBlur={() => commit(draft)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
      }}
      className={clsx(
        'w-14 rounded-md border border-border bg-bg-secondary px-1.5 py-0.5 text-right font-mono text-xs font-bold text-text-primary tabular-nums mp-field',
        className,
      )}
    />
  );
}

function loadOwnedSet(): Set<string> {
  try {
    const raw = localStorage.getItem(OWNED_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return new Set(
          parsed
            .filter((item): item is string => typeof item === 'string')
            .map((item) => (item === 'daisy:champagne' ? 'daisy:pastel_pink' : item))
            .filter((item) => KNOWN_FLOWER_KEYS.has(item)),
        );
      }
    }
  } catch {
    // 忽略损坏的本地存储
  }
  return new Set(getAllBaseFlowerKeys());
}

function qualityTone(quality: string) {
  if (quality === 'gold' || quality === 'purple') return quality;
  return quality === 'blue' ? 'accent' : 'neutral';
}

function qualityThumbClass(quality: string) {
  if (quality === 'gold') {
    return 'mp-chip-gold';
  }
  if (quality === 'purple') {
    return 'mp-chip-purple';
  }
  if (quality === 'blue') {
    return 'mp-chip-blue';
  }
  return 'bg-bg-panel border-border/70';
}

function qualityMetaTagClass(quality: string) {
  if (quality === 'gold') {
    return 'mp-chip-gold font-semibold';
  }
  if (quality === 'purple') {
    return 'mp-chip-purple font-semibold';
  }
  if (quality === 'blue') {
    return 'mp-chip-blue font-semibold';
  }
  return 'bg-bg-panel text-text-secondary font-medium';
}

/**
 * 花卡片的图标：亮着是已收集、灰的是还没收集，点图标切换；右下角是手头数量（游戏仓库格子的样子），
 * 点它就地改，填了大于 0 的数自动算收集。没有数量时只在悬停卡片时露出「+」。
 */
function FlowerStockThumb({
  name,
  icon,
  quality,
  owned,
  stock,
  unlimited,
  onToggleOwned,
  onStock,
  className,
  iconClassName,
}: {
  name: string;
  icon: string;
  quality: string;
  owned: boolean;
  stock: number;
  /** 格连商店能买，要多少有多少：角上标 ∞，不填数量 */
  unlimited: boolean;
  onToggleOwned: () => void;
  onStock: (count: number) => void;
  className: string;
  iconClassName?: string;
}) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(false);
  const done = useRef(false);
  const commit = (raw: string) => {
    if (done.current) return;
    done.current = true;
    setEditing(false);
    const value = raw.trim() === '' ? 0 : Number(raw);
    if (Number.isFinite(value)) onStock(Math.max(0, Math.min(MAX_FLOWER_STOCK, Math.round(value))));
  };
  return (
    <div className={clsx('relative z-10 shrink-0', className)}>
      <button
        type="button"
        aria-pressed={owned}
        aria-label={`${t('handbook.markOwned')} · ${name}`}
        title={t('handbook.markOwned')}
        onClick={onToggleOwned}
        data-flower-collected={owned ? 'yes' : 'no'}
        className={clsx(
          'w-full h-full border inline-flex items-center justify-center overflow-hidden transition-colors rounded-[inherit] p-[inherit]',
          owned ? qualityThumbClass(quality) : 'bg-bg-panel border-border/70',
        )}
      >
        <HandbookItemIcon
          name={icon}
          size={64}
          className={clsx(iconClassName, !owned && 'grayscale opacity-40')}
        />
      </button>
      {unlimited ? (
        <span
          title={t('flowerWorkbench.shopUnlimited')}
          aria-label={t('flowerWorkbench.shopUnlimited')}
          data-flower-stock="unlimited"
          className="absolute -right-2 -bottom-2 min-w-6 h-5 px-1.5 rounded-full border border-border-strong bg-bg-secondary inline-flex items-center justify-center text-caption font-semibold text-text-primary"
        >
          ∞
        </span>
      ) : editing ? (
        <input
          autoFocus
          type="number"
          min={0}
          max={MAX_FLOWER_STOCK}
          inputMode="numeric"
          defaultValue={stock || ''}
          placeholder="0"
          aria-label={t('flowerWorkbench.stockEdit', { name })}
          onFocus={(event) => event.currentTarget.select()}
          onKeyDown={(event) => {
            if (event.key === 'Enter') commit(event.currentTarget.value);
            if (event.key === 'Escape') {
              // 只撤销这次编辑：不让弹窗的 Esc 连工作台一起关掉
              event.preventDefault();
              event.stopPropagation();
              done.current = true;
              setEditing(false);
            }
          }}
          onBlur={(event) => commit(event.currentTarget.value)}
          data-flower-stock-input
          className="absolute -right-2 -bottom-2 w-14 h-6 rounded-md border border-accent bg-bg-primary px-1.5 text-right text-caption tabular-nums text-text-primary"
        />
      ) : (
        <button
          type="button"
          onClick={() => {
            done.current = false;
            setEditing(true);
          }}
          aria-label={t('flowerWorkbench.stockEdit', { name })}
          title={t('flowerWorkbench.stockEdit', { name })}
          data-flower-stock={stock}
          className={clsx(
            'absolute -right-2 -bottom-2 min-w-6 h-5 px-1.5 rounded-full border bg-bg-secondary inline-flex items-center justify-center text-caption font-semibold tabular-nums transition-opacity',
            stock > 0
              ? 'border-border-strong text-text-primary'
              // 能悬停时没填的「+」平时藏着；触屏没有悬停，一直显示
              : 'border-border text-text-muted [@media(hover:hover)]:opacity-0 group-hover/flower:opacity-100 focus-visible:opacity-100',
          )}
        >
          {stock > 0 ? `×${stock}` : <Plus className="h-3 w-3" />}
        </button>
      )}
    </div>
  );
}

interface FlowerRecipeItemProps {
  family: FlowerFamilyId;
  color: FlowerColorId;
  generation: number;
  name: string;
  quality: string;
  genText: string;
  price?: number;
  source?: string | null;
  recipe?: FlowerRecipe;
  isOwned: boolean;
  stock: number;
  onOpen: () => void;
  onToggleOwned: () => void;
  onStock: (count: number) => void;
  onSimulate: (recipe: FlowerRecipe) => void;
  /** 格连商店的花：「格连商店」小字右边的按钮去聚合站搜种子 */
  onShopSearch?: (query: string) => void;
}

/** 商店卖种子的花才有「聚合站」按钮 */
function SeedShopButton({ family, color, onShopSearch }: {
  family: FlowerFamilyId; color: FlowerColorId; onShopSearch?: (query: string) => void;
}) {
  const seedName = shopSeedName(family, color);
  return seedName && onShopSearch ? <ShopSearchButton name={seedName} onSearch={onShopSearch} /> : null;
}

function FlowerRecipeCard({
  family,
  color,
  generation,
  name,
  quality,
  genText,
  price,
  source,
  recipe,
  isOwned,
  stock,
  onOpen,
  onToggleOwned,
  onStock,
  onSimulate,
  onShopSearch,
}: FlowerRecipeItemProps) {
  const { t } = useTranslation();
  const fallbackSource =
    source ?? (generation ? t('handbook.pendingFormula') : t('flowerWorkbench.initialSource'));
  // 格连商店的花只放去聚合站的按钮，不再写「格连商店」
  const shopButton = !!onShopSearch && !!shopSeedName(family, color);

  return (
    <article
      data-flower-card={color}
      className="group/flower relative @container min-w-0 mp-surface py-3.5 px-[clamp(14px,5cqi,18px)] hover:border-border-strong transition-colors flex flex-col gap-3"
    >
      <div className="flex items-start gap-[clamp(16px,5.5cqi,20px)] min-w-0">
        <FlowerStockThumb
          name={name}
          icon={getFlowerIconName(family, color)}
          quality={quality}
          owned={isOwned}
          stock={stock}
          unlimited={isShopFlower(family, color)}
          onToggleOwned={onToggleOwned}
          onStock={onStock}
          className="w-[72px] h-[72px] rounded-panel p-1"
        />
        <div className="flex-1 min-w-0 min-h-[72px] pt-[1px] flex flex-col gap-[5px]">
          <button
            type="button"
            onClick={onOpen}
            className="text-heading font-bold text-text-primary pr-3.5 truncate text-left after:absolute after:inset-0 after:rounded-panel"
          >
            {name}
          </button>
          <div className="flex items-center gap-1 whitespace-nowrap overflow-hidden">
            <span
              className={clsx(
                'mp-badge shrink-0',
                qualityMetaTagClass(quality),
              )}
            >
              {t(`handbook.labels.${quality}`)}
            </span>
            <span className="mp-badge mp-badge-neutral font-medium text-text-secondary shrink-0">
              {genText}
            </span>
          </div>
          <div className="flex items-center gap-1 min-h-[18px] text-caption text-text-muted tabular-nums">
            {price ? (
              <span className="font-semibold text-text-primary">
                {t('flowerWorkbench.priceCoins', { price })}
              </span>
            ) : (
              <span className="truncate">{fallbackSource}</span>
            )}
          </div>
        </div>
      </div>

      <div className="mt-auto pt-1.5 flex items-center justify-between gap-2 text-caption">
        {recipe ? (
          <>
            <div className="flex items-center gap-1 min-w-0 overflow-hidden">
              <span className="inline-flex items-center gap-1 h-6 px-1.5 rounded-xs border border-border bg-bg-canvas text-text-primary min-w-0">
                <HandbookItemIcon name={getFlowerIconName(family, recipe.parentA)} size={15} />
                <span className="truncate">{getColorName(family, recipe.parentA)}</span>
              </span>
              <span className="text-text-muted shrink-0">+</span>
              <span className="inline-flex items-center gap-1 h-6 px-1.5 rounded-xs border border-border bg-bg-canvas text-text-primary min-w-0">
                <HandbookItemIcon name={getFlowerIconName(family, recipe.parentB)} size={15} />
                <span className="truncate">{getColorName(family, recipe.parentB)}</span>
              </span>
            </div>
            <button
              type="button"
              onClick={() => onSimulate(recipe)}
              className="relative z-10 mp-btn mp-btn-xs shrink-0"
            >
              {t('flowerWorkbench.simulateRecipe')}
            </button>
          </>
        ) : (
          <>
            {shopButton ? (
              <SeedShopButton family={family} color={color} onShopSearch={onShopSearch} />
            ) : (
              <span className="text-text-muted truncate">{fallbackSource}</span>
            )}
            {generation === 0 && (
              <span className="inline-flex items-center h-6 px-2 rounded-xs bg-bg-panel text-text-muted shrink-0">
                {t('flowerWorkbench.baseParent')}
              </span>
            )}
          </>
        )}
      </div>
    </article>
  );
}

function FlowerRecipeListRow({
  family,
  color,
  generation,
  name,
  quality,
  genText,
  price,
  source,
  recipe,
  isOwned,
  stock,
  onOpen,
  onToggleOwned,
  onStock,
  onSimulate,
  onShopSearch,
}: FlowerRecipeItemProps) {
  const { t } = useTranslation();
  const fallbackSource =
    source ?? (generation ? t('handbook.pendingFormula') : t('flowerWorkbench.initialSource'));
  // 格连商店的花只放去聚合站的按钮，不再写「格连商店」
  const shopButton = !!onShopSearch && !!shopSeedName(family, color);

  return (
    <article
      data-flower-list-row={color}
      className="group/flower relative min-w-0 mp-surface hover:border-border-strong transition-colors py-3.5 px-4 @[940px]:py-2.5 @[940px]:px-3.5 @[1120px]:px-4 @[1400px]:px-5 flex flex-col gap-3 @[940px]:grid @[940px]:grid-cols-[262px_minmax(0,1fr)_96px_88px] @[1120px]:grid-cols-[292px_minmax(0,1fr)_110px_96px] @[1400px]:grid-cols-[332px_minmax(0,1fr)_124px_108px] @[940px]:items-center @[940px]:gap-3 @[1120px]:gap-3.5 @[1400px]:gap-5"
    >
      <div className="flex items-start gap-4 @[940px]:gap-3 min-w-0">
        <FlowerStockThumb
          name={name}
          icon={getFlowerIconName(family, color)}
          quality={quality}
          owned={isOwned}
          stock={stock}
          unlimited={isShopFlower(family, color)}
          onToggleOwned={onToggleOwned}
          onStock={onStock}
          className="w-[72px] h-[72px] rounded-panel p-1 @[940px]:w-[50px] @[940px]:h-[50px] @[1120px]:w-[54px] @[1120px]:h-[54px] @[1400px]:w-[58px] @[1400px]:h-[58px] @[940px]:rounded-md @[940px]:p-[3px]"
          iconClassName="!w-full !h-full"
        />
        <div className="flex-1 min-w-0 pt-[1px] flex flex-col gap-[5px]">
          <button
            type="button"
            onClick={onOpen}
            className="text-heading @[940px]:text-heading font-bold @[940px]:leading-5 text-text-primary pr-3.5 @[940px]:pr-0 truncate text-left after:absolute after:inset-0 after:rounded-panel"
          >
            {name}
          </button>
          <div className="flex flex-wrap items-center gap-1">
            <span
              className={clsx(
                'mp-badge',
                qualityMetaTagClass(quality),
              )}
            >
              {t(`handbook.labels.${quality}`)}
            </span>
            <span className="mp-badge mp-badge-neutral font-medium text-text-secondary">
              {genText}
            </span>
          </div>
          {price ? (
            <div
              data-flower-l2-price={color}
              className="flex @[940px]:hidden items-center min-h-[18px] text-caption font-semibold text-text-primary tabular-nums"
            >
              {t('flowerWorkbench.priceCoins', { price })}
            </div>
          ) : null}
        </div>
      </div>

      <div className="hidden @[940px]:flex items-center flex-wrap gap-1.5 min-w-0">
        {recipe ? (
          <>
            <span className="inline-flex items-center gap-1 h-6 px-2 rounded-xs border border-border bg-bg-canvas text-caption font-medium text-text-primary whitespace-nowrap">
              <HandbookItemIcon name={getFlowerIconName(family, recipe.parentA)} size={15} />
              <span>{getFlowerDisplayName(family, recipe.parentA)}</span>
            </span>
            <span className="text-xs text-text-muted">+</span>
            <span className="inline-flex items-center gap-1 h-6 px-2 rounded-xs border border-border bg-bg-canvas text-caption font-medium text-text-primary whitespace-nowrap">
              <HandbookItemIcon name={getFlowerIconName(family, recipe.parentB)} size={15} />
              <span>{getFlowerDisplayName(family, recipe.parentB)}</span>
            </span>
          </>
        ) : (
          <>
            {shopButton ? (
              <SeedShopButton family={family} color={color} onShopSearch={onShopSearch} />
            ) : (
              <span className="text-caption text-text-muted truncate">{fallbackSource}</span>
            )}
          </>
        )}
      </div>

      <div className="hidden @[940px]:block text-right text-body font-semibold text-text-primary tabular-nums whitespace-nowrap">
        {price ? t('flowerWorkbench.priceCoins', { price }) : '—'}
      </div>

      <div className="hidden @[940px]:flex justify-end relative z-10">
        {recipe ? (
          <button
            type="button"
            onClick={() => onSimulate(recipe)}
            className="mp-btn mp-btn-xs shrink-0"
          >
            {t('flowerWorkbench.simulateRecipe')}
          </button>
        ) : generation === 0 ? (
          <span className="inline-flex items-center h-6 px-2 rounded-xs bg-bg-panel text-caption text-text-muted whitespace-nowrap">
            {t('flowerWorkbench.baseParent')}
          </span>
        ) : (
          <span className="text-caption text-text-muted">—</span>
        )}
      </div>

      <div
        data-flower-l2-footer={color}
        className="mt-auto pt-1.5 flex @[940px]:hidden items-center justify-between gap-2 text-caption"
      >
        {recipe ? (
          <>
            <div className="flex items-center gap-1 min-w-0 overflow-hidden">
              <span className="inline-flex items-center gap-1 h-6 px-1.5 rounded-xs border border-border bg-bg-canvas text-text-primary min-w-0">
                <HandbookItemIcon name={getFlowerIconName(family, recipe.parentA)} size={15} />
                <span className="truncate">{getFlowerDisplayName(family, recipe.parentA)}</span>
              </span>
              <span className="text-text-muted shrink-0">+</span>
              <span className="inline-flex items-center gap-1 h-6 px-1.5 rounded-xs border border-border bg-bg-canvas text-text-primary min-w-0">
                <HandbookItemIcon name={getFlowerIconName(family, recipe.parentB)} size={15} />
                <span className="truncate">{getFlowerDisplayName(family, recipe.parentB)}</span>
              </span>
            </div>
            <button
              type="button"
              onClick={() => onSimulate(recipe)}
              className="relative z-10 mp-btn mp-btn-xs shrink-0"
            >
              {t('flowerWorkbench.simulateRecipe')}
            </button>
          </>
        ) : (
          <>
            {shopButton ? (
              <SeedShopButton family={family} color={color} onShopSearch={onShopSearch} />
            ) : (
              <span className="text-text-muted truncate">{fallbackSource}</span>
            )}
            {generation === 0 && (
              <span className="inline-flex items-center h-6 px-2 rounded-xs bg-bg-panel text-text-muted shrink-0">
                {t('flowerWorkbench.baseParent')}
              </span>
            )}
          </>
        )}
      </div>
    </article>
  );
}

function BreedingTreeView({
  node,
  owned,
  onSimulateRecipe,
  depth = 0,
}: {
  node: BreedingTreeNode;
  owned: ReadonlySet<string>;
  onSimulateRecipe: (recipe: FlowerRecipe) => void;
  depth?: number;
}) {
  const { t } = useTranslation();
  const isOwned = owned.has(flowerKey(node.family, node.color));
  return (
    <div className={clsx('space-y-2.5', depth > 0 && 'ml-4 pl-4 border-l-2 border-accent/25')}>
      <div className="flex flex-wrap items-center gap-2">
        <ColorChip
          family={node.family}
          color={node.color}
          size={depth === 0 ? 'md' : 'sm'}
          showFamily={depth === 0}
        />
        <span className="rounded-md bg-bg-tertiary px-2 py-0.5 text-xs font-medium text-text-secondary">
          {node.isBase ? t('flowerWorkbench.baseSeed') : t('flowerWorkbench.hybridColor')}
        </span>
        {isOwned && (
          <span className="inline-flex items-center gap-1 rounded-md bg-success/15 px-2 py-0.5 text-xs font-semibold text-text-primary">
            <Check className="h-3.5 w-3.5" />
            {t('flowerWorkbench.owned')}
          </span>
        )}
      </div>
      {node.recipes.map(({ recipe, parentA, parentB }) => (
        <div
          key={recipe.id}
          className="p-3.5 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <ColorChip family={recipe.family} color={recipe.parentA} size="sm" />
              <span className="text-text-secondary font-bold">+</span>
              <ColorChip family={recipe.family} color={recipe.parentB} size="sm" />
              <ArrowRight className="h-4 w-4 text-text-secondary" />
              <ColorChip family={recipe.family} color={recipe.result} size="sm" />
            </div>
            <button
              type="button"
              onClick={() => onSimulateRecipe(recipe)}
              className="mp-btn mp-btn-sm"
            >
              <Wand2 className="h-3.5 w-3.5" />
              {t('flowerWorkbench.oneClickLayout')}
            </button>
          </div>
          {(!parentA.isBase || !parentB.isBase) && (
            <div className="space-y-2.5 pt-1">
              {!parentA.isBase && (
                <BreedingTreeView
                  node={parentA}
                  owned={owned}
                  onSimulateRecipe={onSimulateRecipe}
                  depth={depth + 1}
                />
              )}
              {!parentB.isBase && parentB.color !== parentA.color && (
                <BreedingTreeView
                  node={parentB}
                  owned={owned}
                  onSimulateRecipe={onSimulateRecipe}
                  depth={depth + 1}
                />
              )}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

export function FlowerWorkbenchModal({
  open,
  onClose,
  navigationBack,
  variant = 'modal',
  backBanner,
  initialTarget = null,
  jumpSeq,
  onJumpToNeighbor,
  onJumpToStarsea,
  onSearchAggregator,
}: FlowerWorkbenchModalProps) {
  const { t, i18n } = useTranslation();
  const isPage = variant === 'page';
  /** First seed shop or islet, translated; Chinese-only sources are hidden in other UI languages. */
  const flowerSourceLabel = (info: ReturnType<typeof getFlowerDetails>) => {
    const shop = info?.seed?.shops?.[0]?.name;
    if (shop) return localizeFlowerText(shop, t, i18n.language);
    const islet = info?.acquisition[0];
    return islet && flowerIsletName(islet, i18n.language);
  };
  const [initial] = useState(() => ({ ...loadFlowerPlan(), maxFlowerCount: loadMaxFlowerCount() }));
  const [tab, setTab] = useState<WorkbenchTab>(initial.showSimulator ? 'simulator' : 'recipes');
  const openTab = (next: WorkbenchTab) => {
    setDetail(null);
    setTab(next);
  };
  // 「下一步可直接杂交出的新花」默认收起，点进度条旁的按钮展开
  // 「能直接杂交出的新花」和「手头能配」两个列表，默认都收起，同时只展开一个
  const [nextView, setNextView] = useState<'new' | 'stock' | null>(null);
  const [selectedFamily, setSelectedFamily] = useState<FlowerFamilyId>('moon_rose');
  const [selectedTargetColor, setSelectedTargetColor] = useState<FlowerColorId>('black_velvet');

  const dialog = useRef<HTMLDivElement>(null);
  // Details can belong to a different family than the current recipe search.
  const [detail, setDetail] = useState<FlowerTarget | null>(initialTarget?.openDetail ? initialTarget : null);
  const openRecipeDetail = (color: FlowerColorId) => setDetail({ family: selectedFamily, color });
  const dye = useFlowerDye({
    active: open && tab === 'dye',
    onOpen: () => openTab('dye'),
    onDetail: (family, color) => setDetail({ family, color }),
  });
  const [query, setQuery] = useState('');
  const [progressFilter, setProgressFilter] = useState<ProgressFilter>('all');
  const [neighborGift, setNeighborGift] = useState(EMPTY_NEIGHBOR_GIFT_FILTER);
  const [layout, setLayout] = useState<HandbookLayout>('grid');

  const lastAppliedJumpSeqRef = useRef<number>(0);
  const initializedModalRef = useRef(false);

  useEffect(() => {
    if (!open) return;
    if (isPage && jumpSeq !== undefined) {
      if (jumpSeq === 0 || jumpSeq === lastAppliedJumpSeqRef.current) return;
      lastAppliedJumpSeqRef.current = jumpSeq;
    } else if (!isPage) {
      if (initializedModalRef.current) return;
      initializedModalRef.current = true;
    }
    if (initialTarget && KNOWN_FLOWER_KEYS.has(flowerKey(initialTarget.family, initialTarget.color))) {
      setQuery('');
      setProgressFilter('all');
      setNeighborGift(EMPTY_NEIGHBOR_GIFT_FILTER);
      setSelectedFamily(initialTarget.family);
      setSelectedTargetColor(initialTarget.color);
      openTab('recipes');
      if (initialTarget.openDetail) setDetail(initialTarget);
    } else if (!isPage) {
      setDetail(null);
    }
  }, [open, isPage, jumpSeq, initialTarget]);

  useModalFocusTrap({
    active: open && !isPage,
    containerRef: dialog,
    onEscape: detail ? () => setDetail(null) : navigationBack ?? onClose,
  });

  // 收集进度（本地持久化）
  const [owned, setOwned] = useState<Set<string>>(() => loadOwnedSet());

  const [inventory, setInventory] = useState(readInventory);
  const [ledger, setLedger] = useState(loadLedger);
  const ledgerFailed = useSaveWorkbenchProgress(LEDGER_KEY, ledger, open, undefined, { load: loadLedger, apply: setLedger });
  // 格连商店能买的花要多少有多少：手头数量不计，凡是问「够不够」的地方都当无限
  const available = useMemo(() => withShopFlowers(availableStock(inventory, ledger)), [inventory, ledger]);
  const [gardenView, setGardenView] = useState<'flowers' | 'text' | 'heat'>('flowers');
  const [diagnose, setDiagnose] = useState(false);
  const [inspected, inspect] = useState<number | null>(null);
  const l = useFlowerCopy();
  const [plan, setPlan] = useState(initial.plan);
  const {
    spaceMode, customRows, customCols, customObstacles, boundaryMode, customTool,
    simFamily, activeTargets, quantityMode, colorCounts, totalCount, strictNoByproduct,
    objective, priorityMode, customOrder, guestWaterCount, npcWaterCount, baseRatePct,
    brushColor, manualCells,
  } = plan;
  const updatePlan = (changes: Partial<FlowerPlan>) => setPlan(prev => ({ ...prev, ...changes }));
  const reSolve = (changes: Partial<FlowerPlan> = {}) => updatePlan({ ...changes, manualCells: null });
  const [maxFlowerCount, setMaxFlowerCount] = useState(initial.maxFlowerCount);
  const [maxCountDraft, setMaxCountDraft] = useState<string>(() => String(maxFlowerCount));
  const applyStoredMaxFlowerCount = useCallback((value: number) => {
    setMaxFlowerCount(value);
    setMaxCountDraft(String(value));
  }, []);
  const [isPainting, setIsPainting] = useState(false);

  const saveFailed = useSaveWorkbenchProgress(OWNED_STORAGE_KEY, owned, open, undefined, {
    load: loadOwnedSet,
    apply: setOwned,
  });
  const inventorySaveFailed = useSaveWorkbenchProgress(FLOWER_INVENTORY_KEY, inventory, open, undefined, {
    load: readInventory,
    apply: setInventory,
  });
  // 只在选中目标、优先级或地形等设置发生变化时写盘，跳过临时试算。
  const settings = JSON.stringify({ plan: flowerPlanSettings(plan), showSimulator: tab === 'simulator' });
  const planSaveFailed = useSaveWorkbenchProgress(FLOWER_PLAN_KEY, settings, open, String);

  const maxCountSaveFailed = useSaveWorkbenchProgress(MAX_COUNT_STORAGE_KEY, maxFlowerCount, open, String, {
    load: loadMaxFlowerCount,
    apply: applyStoredMaxFlowerCount,
  });

  useEffect(() => {
    if (!open) return;
    const onMouseUp = () => setIsPainting(false);
    window.addEventListener('mouseup', onMouseUp);
    return () => window.removeEventListener('mouseup', onMouseUp);
  }, [open]);

  const familyTiers = useMemo(() => getFamilyColorTiers(selectedFamily), [selectedFamily]);
  const familyRecipes = useMemo(() => getFamilyRecipes(selectedFamily), [selectedFamily]);
  const matchesFamily = (family: FlowerFamilyId, color: FlowerColorId, search = query) =>
    matchesHandbookQuery(search, getFamilyName(family), flowerPinyin[family], getFlowerDisplayName(family, color), getFlowerIconName(family, color));
  const matchesGift = (family: FlowerFamilyId, color: FlowerColorId, gift = neighborGift) =>
    matchesGiftFilter(gift, (neighborId) => flowerGiftReactions(family, color, neighborId));
  const matchingFamilies = (search: string, gift = neighborGift) =>
    FLOWER_FAMILIES.filter(({ id }) =>
      getFamilyColorTiers(id).some(({ color }) => matchesFamily(id, color, search) && matchesGift(id, color, gift)));
  const giftCounts = useMemo(
    () => countGifts(
      FLOWER_FAMILIES.flatMap(({ id: family }) => getFamilyColorTiers(family).map(({ color }) => ({ family, color }))),
      neighbors.map(({ id }) => id),
      ({ family, color }, neighborId) => flowerGiftReactions(family, color, neighborId),
    ),
    [],
  );
  const visibleFamilies = matchingFamilies(query);
  const visibleColors = familyTiers.filter(({ color }) => matchesFamily(selectedFamily, color) &&
    matchesGift(selectedFamily, color) && matchesProgress(progressFilter, owned.has(flowerKey(selectedFamily, color))));
  const qualityOf = (color: FlowerColorId, generation: number) =>
    getFlowerDetails(selectedFamily, color)?.quality ?? (generation ? 'blue' : 'common');


  // 切换花系时自动选中该花系最高代的稀有色作为默认反查目标
  const handleSelectFamily = (fam: FlowerFamilyId) => {
    setSelectedFamily(fam);
    const tiers = getFamilyColorTiers(fam);
    const rarest = tiers[tiers.length - 1];
    if (rarest) setSelectedTargetColor(rarest.color);
  };

  const breedingTree = useMemo(
    () => buildBreedingTree(selectedFamily, selectedTargetColor),
    [selectedFamily, selectedTargetColor],
  );

  const simTiers = useMemo(() => getFamilyColorTiers(simFamily), [simFamily]);
  const trial = trialRecipe(plan.trialRoute)?.family === simFamily;
  const simRecipes = useMemo(() => trial ? flowerRoutes(simFamily, plan.trialRoute) :
    getFamilyRecipes(simFamily), [simFamily, trial, plan.trialRoute]);
  const activeRecipes = useMemo(() => {
    const selected = selectedFlowerRecipes(simRecipes, activeTargets);
    if (selected.length > 0) return selected;
    return simRecipes[0] ? [simRecipes[0]] : [];
  }, [simRecipes, activeTargets]);
  const activeRecipe = activeRecipes[0];
  const multiTopology = useMemo(() => getMultiRecipeTopology(activeRecipes), [activeRecipes]);
  const parentColors = multiTopology.parentColors;
  const targetColors = multiTopology.targetColors;
  const priority = useMemo(
    () => getTargetPriority(simFamily, targetColors, priorityMode, customOrder),
    [simFamily, targetColors, priorityMode, customOrder],
  );
  const moveTarget = (index: number, offset: number) => {
    const order = [...priority.ordered];
    const other = index + offset;
    [order[index], order[other]] = [order[other], order[index]];
    updatePlan({ customOrder: order });
  };
  const isMultiRecipe = activeRecipes.length > 1;
  const isSelfCross =
    activeRecipes.length === 1 && activeRecipes[0].parentA === activeRecipes[0].parentB;
  const familySupportsMultiRecipe = useMemo(
    () =>
      isMultiRecipe ||
      simRecipes.some(
        (r) => !activeRecipes.some((s) => s.id === r.id) && canToggleMultiRecipe(activeRecipes, r),
      ),
    [simRecipes, activeRecipes, isMultiRecipe],
  );

  const byproductRiskColors = useMemo(
    () => getMultiRecipeByproductColors(activeRecipes, plan.trialRoute),
    [activeRecipes, plan.trialRoute],
  );

  const effectiveRate = useMemo(
    () => computeEffectiveBreedingRate(baseRatePct / 100, guestWaterCount, npcWaterCount),
    [baseRatePct, guestWaterCount, npcWaterCount],
  );

  const changeInventory = (next: FlowerInventory, keepLayout = false, nextLedger = reconcileStockNotes(ledger, inventory, next, false)) => {
    if (nextLedger !== ledger) setLedger(nextLedger);
    setInventory(next);
    // 和试算用的一样把商店花当无限：扫描改了商店花的手头数量，也不该冲掉试算里手填的值
    const previousAvailable = withShopFlowers(availableStock(inventory, ledger));
    const nextAvailable = withShopFlowers(availableStock(next, nextLedger));
    const { affectsPlan, remaining } = syncParentDraft(simFamily, parentColors, colorCounts, previousAvailable, nextAvailable);
    if (affectsPlan) (keepLayout ? updatePlan : reSolve)({ quantityMode: 'fixed_pair', colorCounts: remaining });
    else if (remaining !== colorCounts) updatePlan({ colorCounts: remaining });
  };
  useFlowerScan(open, inventory, (next, seen) => {
    changeInventory(next, true);
    setOwned(prev => collectFlowers(prev, seen));
  });

  useEffect(() => {
    if (!open) {
      setPlan(prev => ({ ...prev, ...defaultFlowerTrial(activeRecipe?.parentA ?? null) }));
    }
  }, [open, activeRecipe]);

  const effectiveQuantityMode: QuantityMode =
    (spaceMode === 'unbounded' && quantityMode === 'unlimited') ||
    (isSelfCross && quantityMode === 'auto_split')
      ? 'fixed_pair'
      : quantityMode;

  const inputs = useMemo(
    () => getInventoryLayoutInputs(activeRecipes, available, colorCounts, maxFlowerCount),
    [activeRecipes, available, colorCounts, maxFlowerCount],
  );
  const missingRecipes = effectiveQuantityMode === 'fixed_pair' ? inputs.missing : [];
  const { pending, exceedsStockLimit } = useMemo(
    () => {
      const edited = { ...inputs.editedCounts };
      for (const color of Object.keys(edited) as FlowerColorId[]) {
        // 商店花的试算数量不写回手头数量
        if (isShopFlower(simFamily, color)) delete edited[color];
        else edited[color] = edited[color]! + (ledger[flowerKey(simFamily, color)]?.reserve ?? 0);
      }
      return getParentStockUpdate(inventory, simFamily, edited);
    },
    [inventory, simFamily, inputs.editedCounts, ledger],
  );

  const requiredParents = minimumFlowerParents(activeRecipes);
  const minTotalForAutoSplit = Math.min(maxFlowerCount, Math.max(2, requiredParents));
  const effTotalCount = Math.max(minTotalForAutoSplit, Math.min(maxFlowerCount, totalCount));

  const setParentColorCount = (color: FlowerColorId, next: number) => {
    reSolve({ colorCounts: { ...colorCounts, [color]: next } });
  };

  const saveParentCounts = () => {
    if (!pending) return;
    setInventory(pending);
    updatePlan({ colorCounts: {} });
  };

  const commitMaxFlowerCount = (raw: string) => {
    const parsed = Number.parseInt(raw, 10);
    const next = Number.isFinite(parsed)
      ? Math.max(MIN_MAX_FLOWER_COUNT, Math.min(MAX_MAX_FLOWER_COUNT, parsed))
      : maxFlowerCount;
    setMaxFlowerCount(next);
    setMaxCountDraft(String(next));
    updatePlan({
      totalCount: Math.max(minTotalForAutoSplit, Math.min(next, totalCount)),
    });
  };

  const showingSimulator = open && tab === 'simulator';
  // 同一份输入快照用于后台计算和结果校验。
  const solveParams = useMemo<SolveMultiRecipeParams>(() => {
    const solveRecipes = effectiveQuantityMode === 'fixed_pair' ? inputs.recipes : activeRecipes;
    return {
      family: simFamily,
      recipes: showingSimulator ? solveRecipes : [],
      targetRanks: priority.ranks,
      spaceMode,
      rows: customRows,
      cols: customCols,
      obstacles: spaceMode === 'custom' ? customObstacles : undefined,
      boundaryMode,
      quantityMode: effectiveQuantityMode,
      colorCounts: effectiveQuantityMode === 'fixed_pair' ? inputs.colorCounts : {},
      totalCount: effTotalCount,
      strictNoByproduct,
      objective,
      effectiveRate,
    };
  }, [
    showingSimulator,
    priority,
    simFamily,
    activeRecipes,
    spaceMode,
    customRows,
    customCols,
    customObstacles,
    boundaryMode,
    effectiveQuantityMode,
    inputs,
    effTotalCount,
    strictNoByproduct,
    objective,
    effectiveRate,
  ]);

  const insufficient = effectiveQuantityMode === 'auto_split' && effTotalCount < requiredParents;
  const solver = useFlowerOptimization(solveParams, spaceMode === 'custom' && manualCells !== null, open);
  const {
    layout: solvedLayout, params: displayedParams, computing, optimizing,
    optimize, cancel, unavailable, progress, canContinue,
  } = solver;

  // 画布尺寸、障碍和花位取自同一次求解，避免调整地形时混用新旧网格。
  const {
    rows: displayRows, cols: displayCols, obstacles: displayObstacles, boundaryMode: displayBoundary,
  } = solvedLayout;
  const canEdit = canEditFlowerLayout(plan, displayedParams) && (!computing || customTool === 'obstacle');
  const isManualOverride = canEdit && manualCells !== null && manualCells.length === solvedLayout.cells.length;
  const displayCells = isManualOverride ? manualCells : solvedLayout.cells;
  const tooLargeToEdit = Math.max(displayRows, displayCols) > CUSTOM_GARDEN_MAX_SIZE;

  const evaluation = useMemo(
    () =>
      evaluateGarden(displayRows, displayCols, displayCells, {
        obstacles: displayObstacles,
        boundaryMode: displayBoundary,
        trialRoute: trialRecipe(activeRecipe?.id)?.id,
        targetFamily: activeRecipe?.family,
        targetColors,
      }),
    [displayRows, displayCols, displayCells, displayObstacles, displayBoundary, activeRecipe, targetColors],
  );

  const histogram = useMemo(
    () => gardenHistogram(displayCells, displayObstacles, evaluation.perCell),
    [displayCells, displayObstacles, evaluation],
  );
  const peak = Math.max(1, ...histogram.map(bin => bin.count));
  const maxChecks = histogram[histogram.length - 1]?.checks ?? 0;
  useEffect(() => { inspect(null); }, [displayCols, displayRows, canEdit]);

  const yieldInput = useMemo(() => ({
    rows: displayRows,
    cols: displayCols,
    cells: displayCells,
    obstacles: displayObstacles,
    boundaryMode: displayBoundary,
    trialRoute: trialRecipe(activeRecipe?.id)?.id,
    targetFamily: activeRecipe?.family,
    targetColors,
    baseRate: baseRatePct / 100,
    guestWaterCount,
    npcWaterCount,
  }), [displayRows, displayCols, displayCells, displayObstacles, displayBoundary,
    activeRecipe, targetColors, baseRatePct, guestWaterCount, npcWaterCount]);
  const deferredYieldInput = useDeferredValue(yieldInput);

  const yieldEstimate = useMemo(
    () =>
      estimateYieldDistribution(
        deferredYieldInput.rows,
        deferredYieldInput.cols,
        deferredYieldInput.cells,
        {
          obstacles: deferredYieldInput.obstacles,
          boundaryMode: deferredYieldInput.boundaryMode,
          trialRoute: deferredYieldInput.trialRoute,
          targetFamily: deferredYieldInput.targetFamily,
          targetColors: deferredYieldInput.targetColors,
          baseRate: deferredYieldInput.baseRate,
          guestWaterCount: deferredYieldInput.guestWaterCount,
          npcWaterCount: deferredYieldInput.npcWaterCount,
        },
      ),
    [deferredYieldInput],
  );

  const handleResizeCustomGarden = (nextRows: number, nextCols: number) => {
    const r = Math.max(CUSTOM_GARDEN_MIN_SIZE, Math.min(CUSTOM_GARDEN_MAX_SIZE, nextRows));
    const c = Math.max(CUSTOM_GARDEN_MIN_SIZE, Math.min(CUSTOM_GARDEN_MAX_SIZE, nextCols));
    const next = new Array<boolean>(r * c).fill(false);
    for (let y = 0; y < Math.min(r, customRows); y++) {
      for (let x = 0; x < Math.min(c, customCols); x++) {
        next[y * c + x] = customObstacles[y * customCols + x];
      }
    }
    reSolve({ customRows: r, customCols: c, customObstacles: next });
  };

  const handleEnterCustomFromSolved = () => {
    const custom = customFlowerPlan(displayRows, displayCols, displayCells);
    if (custom) updatePlan(custom);
  };

  const applyCustomCellAction = (index: number, isRightClick = false) => {
    setPlan((prev) => {
      if (!canEdit || !canEditFlowerLayout(prev, displayedParams)) return prev;
      if (customTool === 'obstacle' || prev.customObstacles[index]) {
        if (prev.customObstacles[index] === !isRightClick) return prev;
        const obstacles = [...prev.customObstacles];
        obstacles[index] = !isRightClick;
        return { ...prev, customObstacles: obstacles, manualCells: customTool === 'obstacle' ? null : prev.manualCells };
      }

      const base = prev.manualCells ?? solvedLayout.cells;
      const nextVal: FlowerPlantCell | null =
        isRightClick || brushColor === null ? null : { family: simFamily, color: brushColor };
      const curr = base[index];
      if (
        (curr === null && nextVal === null) ||
        (curr !== null &&
          nextVal !== null &&
          curr.family === nextVal.family &&
          curr.color === nextVal.color)
      ) {
        return prev;
      }
      const copy = [...base];
      copy[index] = nextVal;
      return { ...prev, manualCells: copy };
    });
  };

  // 明确点选某条配方时，以本次选择为准。
  const chooseRecipe = (recipe: FlowerRecipe, resetQuantity = false) => {
    setPlan(prev => ({
      ...switchFlowerFamily(prev, recipe.family),
      activeTargets: [recipe.result],
      trialRoute: trialRecipe(recipe.id)?.id,
      brushColor: recipe.parentA,
      manualCells: null,
      ...(resetQuantity && { quantityMode: 'fixed_pair', colorCounts: {} }),
    }));
  };

  const handleSelectSimRecipe = (recipe: FlowerRecipe) => {
    // 路线图中点击产物切到单配方，旁边的加号和勾选按钮负责混种。
    chooseRecipe(recipe);
  };

  const handleToggleMultiRecipe = (recipe: FlowerRecipe) => {
    if (recipe.family !== simFamily || !canToggleMultiRecipe(activeRecipes, recipe)) {
      chooseRecipe(recipe);
      return;
    }
    const nextTargets = targetColors.includes(recipe.result)
      ? targetColors.filter(color => color !== recipe.result)
      : [...targetColors, recipe.result];
    reSolve({ activeTargets: nextTargets });
  };

  const handleSimulateRecipe = (recipe: FlowerRecipe) => {
    chooseRecipe(recipe, true);
    openTab('simulator');
  };

  const toggleOwned = (family: FlowerFamilyId, color: FlowerColorId) => {
    const key = flowerKey(family, color);
    setOwned((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  /** 卡片上改手头数量；填了大于 0 的数，这朵花一定收集过 */
  const setStock = (family: FlowerFamilyId, color: FlowerColorId, count: number) => {
    const next = updateFlowerStock(inventory, family, color, count);
    if (next !== inventory) changeInventory(next);
    if (count > 0) setOwned((prev) => collectFlowers(prev, [flowerKey(family, color)]));
  };

  const setFamilyOwnedAll = (family: FlowerFamilyId, selectAll: boolean) => {
    const tiers = getFamilyColorTiers(family);
    setOwned((prev) => {
      const next = new Set(prev);
      for (const tier of tiers) {
        const key = flowerKey(family, tier.color);
        if (selectAll || tier.generation === 0) next.add(key);
        else next.delete(key);
      }
      return next;
    });
  };

  const totalCatalogColors = useMemo(
    () => FLOWER_FAMILIES.reduce((sum, fam) => sum + getFamilyColorTiers(fam.id).length, 0),
    [],
  );
  const nextUnlockables = useMemo(() => {
    const known = new Set([...owned, ...SHOP_FLOWER_KEYS]);
    for (const key of Object.keys(inventory)) if (inventory[key] > 0) known.add(key);
    return getNextUnlockableRecipes(known).map(recipe => {
      return flowerRoutes(recipe.family).find(r => r.result === recipe.result &&
        parentNeeds(r, available).every(p => p.missing === 0)) ?? recipe;
    });
  }, [owned, inventory, available]);
  /** 手头的花现在能配的全部组合（原「种花看板」的「现在能配」）：两个父本各 1 朵，自交要 2 朵 */
  const stockCombos = useMemo(() => buildBreedRecommendations(available), [available]);
  const selectedTargetOwned = owned.has(flowerKey(selectedFamily, selectedTargetColor));

  if (!open) return null;

  const flowerTabs = [
    {
      id: 'recipes',
      label: t('flowerWorkbench.tabRecipes'),
      badge: `${owned.size}/${totalCatalogColors}`,
      icon: BookOpen,
    },
    { id: 'simulator', label: t('flowerWorkbench.tabSimulator'), icon: Grid3X3 },
    dye.tab,
  ] as const;

  const workbenchContent = (
    <>
      {isPage ? (
        <PageHeader
          title={t('redesign.nav.flower')}
          backBanner={backBanner}
          navigation={
            <PageHeaderTabs
              overflowLabel={t('common.more')}
              ariaLabel={t('flowerWorkbench.title')}
              activeId={tab}
              items={flowerTabs.map((item) => ({
                id: item.id,
                content: item.label,
              }))}
              layoutKey={flowerTabs.map((item) => item.label).join('|')}
              onSelect={openTab}
            />
          }
          context={
            <HandbookProgressPill
              label={t('handbook.flowerColorPill', '花色收集')}
              current={owned.size}
              total={totalCatalogColors}
            />
          }
          actions={<AlbumControls />}
        />
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border bg-bg-secondary px-6 py-4">
          <div className="flex items-center gap-3.5 min-w-0">
            {navigationBack && <WorkbenchNavigationBack onBack={navigationBack} />}
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-accent/15 text-accent shrink-0 border border-accent/25">
              <Flower2 className="h-6 w-6" />
            </div>
            <div className="min-w-0">
              <h2 className="text-lg font-bold tracking-tight text-text-primary">
                {t('flowerWorkbench.title')}
              </h2>
              <p className="mt-0.5 text-xs text-text-secondary truncate">
                {t('flowerWorkbench.subtitle')}
              </p>
            </div>
          </div>

          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex flex-wrap items-center gap-1 rounded-xl border border-border/80 bg-bg-tertiary/70 p-1">
              {flowerTabs.map((item) => {
                const Icon = item.icon;
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => openTab(item.id)}
                    className={clsx(
                      'inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition-all',
                      active
                        ? handbookSelected
                        : 'text-text-secondary hover:bg-bg-hover hover:text-text-primary',
                    )}
                  >
                    <Icon className="h-4 w-4" />
                    <span>{item.label}</span>
                    {'badge' in item && (
                      <span
                        className={clsx(
                          'rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums',
                          active
                            ? 'bg-[var(--mp-selected-bg)] text-text-primary'
                            : 'bg-bg-primary text-text-secondary',
                        )}
                      >
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-transparent p-2 text-text-secondary hover:border-border hover:bg-bg-hover hover:text-text-primary transition-colors"
              aria-label={t('flowerWorkbench.closeAria')}
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>
      )}
      {(saveFailed || inventorySaveFailed || maxCountSaveFailed || planSaveFailed || solver.saveFailed) && (
        <p role="alert" className="shrink-0 border-b border-warning/30 bg-warning/10 px-6 py-2 text-sm text-text-primary">
          {inventorySaveFailed || planSaveFailed || maxCountSaveFailed || solver.saveFailed
            ? t('flowerWorkbench.planSaveFailed') : t('common.workbenchSaveFailed')}
        </p>
      )}

      {/* 主体滚动区 */}
      <div key={tab} className={clsx(isPage ? 'grow shrink-0' : 'flex-1 min-h-0 overflow-y-auto', 'px-[var(--mp-page-gutter,24px)] py-5 space-y-5')}>
        {tab === 'dye' && <div hidden={!isPage && !!detail}>{dye.panel}</div>}
        {!isPage && detail ? <div key={flowerKey(detail.family, detail.color)} className="space-y-4">
          <HandbookBack onBack={() => setDetail(null)} />
          <FlowerHandbookDetail family={detail.family} color={detail.color}
            renderHairDye={dye.renderHairDye}
            owned={owned.has(flowerKey(detail.family, detail.color))} onToggle={() => toggleOwned(detail.family, detail.color)}
            onFlower={color => setDetail({ family: detail.family, color })} onSimulate={handleSimulateRecipe}
            onNeighbor={onJumpToNeighbor} onStarsea={onJumpToStarsea} />
          <HandbookSection title={t('flowerWorkbench.breedingTreeTitle')}>
            <BreedingTreeView node={buildBreedingTree(detail.family, detail.color)} owned={owned} onSimulateRecipe={handleSimulateRecipe} />
          </HandbookSection>
        </div> : <>

          {/* ── Tab 1: 配方与目标反查（对齐 Artideck 新版筛选卡 + 自适应网格 + 容器响应列表） ── */}
          {tab === 'recipes' && (
            <div className="space-y-3">
              {/* 统一筛选浮层卡片：工具行 + 花系芯片行 */}
              <div className="mp-surface px-3.5 py-3 flex flex-col gap-2.5">
                <HandbookFilterRow className="gap-2">
                  <HandbookSearch
                    value={query}
                    placeholder={t('flowerWorkbench.searchPlaceholder')}
                    onChange={(value) => {
                      setQuery(value);
                      const matches = matchingFamilies(value);
                      if (matches.length && (value.trim() || !matches.some(f => f.id === selectedFamily))) {
                        handleSelectFamily(matches[0].id);
                      }
                    }}
                  />
                  <SelectDropdown
                    triggerClassName="mp-control-sm"
                    className="w-28"
                    value={progressFilter}
                    onChange={(id) => {
                      if (id === 'all' || id === 'owned' || id === 'missing') setProgressFilter(id);
                    }}
                    ariaLabel={t('handbook.progress')}
                    options={['all', 'missing', 'owned'].map((id) => ({
                      value: id,
                      label: id === 'all' ? t('handbook.progress') : t(`handbook.labels.${id}`),
                    }))}
                  />
                  <NeighborGiftSelect
                    value={neighborGift}
                    counts={giftCounts}
                    onChange={(next) => {
                      setNeighborGift(next);
                      // 当前花系里没有对方喜欢的花时，跳到第一个有的花系
                      const matches = matchingFamilies(query, next);
                      if (matches.length && !matches.some((family) => family.id === selectedFamily)) {
                        handleSelectFamily(matches[0].id);
                      }
                    }}
                  />
                  <HandbookBatchMarkButton
                    ids={visibleColors.map(({ color }) => flowerKey(selectedFamily, color))}
                    owned={owned}
                    onApply={(keys, checked) => {
                      setOwned((previous) => {
                        const next = new Set(previous);
                        for (const key of keys) {
                          if (checked) next.add(key);
                          else next.delete(key);
                        }
                        return next;
                      });
                    }}
                    className="ml-auto"
                    showWhenEmpty
                  />
                  <HandbookLayoutToggle value={layout} onChange={setLayout} />
                </HandbookFilterRow>

                {/* 花系按常驻 / 星海 / 赛季分三行，每行自动换行，不用横向滚动 */}
                <div className="pt-2 border-t border-border/60 flex flex-col gap-1.5" data-flower-family-rows>
                  {FLOWER_FAMILY_GROUPS.map((group) => {
                    const families = visibleFamilies.filter((fam) => fam.category === group);
                    if (families.length === 0) return null;
                    return (
                      <div key={group} className="flex items-start gap-2" data-flower-family-group={group}>
                        <span className="w-16 shrink-0 pt-1 text-caption font-semibold text-text-muted">
                          {getFlowerCategoryLabel(group)}
                        </span>
                        <div className="flex min-w-0 flex-1 flex-wrap gap-1.5">
                          {families.map((fam) => {
                            const active = fam.id === selectedFamily;
                            const tiers = getFamilyColorTiers(fam.id);
                            const famOwned = tiers.filter((item) =>
                              owned.has(flowerKey(fam.id, item.color)),
                            ).length;
                            return (
                              <button
                                key={fam.id}
                                aria-pressed={active}
                                type="button"
                                onClick={() => handleSelectFamily(fam.id)}
                                className={clsx('mp-dex-chip sm', active && 'active')}
                              >
                                {tiers[0] && (
                                  <HandbookItemIcon
                                    name={getFlowerIconName(fam.id, tiers[0].color)}
                                    size={15}
                                  />
                                )}
                                <span>{getFamilyName(fam.id)}</span>
                                <span className="opacity-70 tabular-nums text-caption">
                                  {famOwned}/{tiers.length}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* 收集（原「收集进度」页签）：总数在页头或页签上，这里是当前花系和下一步能直接杂交出的新花 */}
              <div className="mp-surface px-3.5 py-2.5 space-y-2.5" data-flower-progress>
                {(() => {
                  const famOwned = familyTiers.filter((item) => owned.has(flowerKey(selectedFamily, item.color))).length;
                  const allOwned = famOwned === familyTiers.length;
                  return (
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-text-secondary">
                      <span className="text-sm font-semibold text-text-primary">
                        {t('flowerWorkbench.familyProgress', {
                          family: getFamilyName(selectedFamily),
                          owned: famOwned,
                          total: familyTiers.length,
                        })}
                      </span>
                      <button
                        type="button"
                        onClick={() => setFamilyOwnedAll(selectedFamily, !allOwned)}
                        className="font-semibold text-text-primary hover:underline"
                      >
                        {allOwned ? t('flowerWorkbench.keepBaseOnly') : t('flowerWorkbench.selectAllFamily')}
                      </button>
                      <span className="ml-auto inline-flex flex-wrap items-center gap-2">
                        <FlowerScanButton />
                        {/* 商店花的数量不计，只剩它们时没有可清空的 */}
                        {Object.keys(inventory).some((key) => !SHOP_FLOWER_KEYS.has(key)) && (
                          <button
                            type="button"
                            onClick={() => changeInventory({}, false, reconcileStockNotes(ledger, inventory, {}, true))}
                            className="mp-btn mp-btn-sm mp-btn-ghost"
                            data-flower-stock-clear
                          >
                            <Eraser className="h-3.5 w-3.5" />
                            {t('flowerWorkbench.stockClear')}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setNextView((view) => (view === 'new' ? null : 'new'))}
                          aria-expanded={nextView === 'new'}
                          className="mp-btn mp-btn-sm"
                          data-flower-next-toggle
                        >
                          <Sparkles className="h-3.5 w-3.5 text-accent" />
                          {t('flowerWorkbench.nextUnlockablesShort', { count: nextUnlockables.length })}
                          <ChevronDown className={clsx('h-3.5 w-3.5 transition-transform', nextView === 'new' && 'rotate-180')} />
                        </button>
                        <button
                          type="button"
                          onClick={() => setNextView((view) => (view === 'stock' ? null : 'stock'))}
                          aria-expanded={nextView === 'stock'}
                          className="mp-btn mp-btn-sm"
                          data-flower-stock-toggle
                        >
                          <Sprout className="h-3.5 w-3.5 text-accent" />
                          {t('flowerWorkbench.stockCombos', { count: stockCombos.length })}
                          <ChevronDown className={clsx('h-3.5 w-3.5 transition-transform', nextView === 'stock' && 'rotate-180')} />
                        </button>
                        <button
                          type="button"
                          onClick={() => setOwned(new Set(getAllBaseFlowerKeys()))}
                          className="mp-btn mp-btn-sm mp-btn-ghost"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          {t('flowerWorkbench.resetToBase')}
                        </button>
                      </span>
                    </div>
                  );
                })()}
                {nextView === 'stock' && (
                  // 商店花不限量，任何时候都至少配得出一组，列表不会空
                  <div className="grid grid-cols-1 gap-x-3 md:grid-cols-2" data-flower-stock-list>
                    {stockCombos.map((item) => (
                      <div
                        key={item.id}
                        className="flex items-center justify-between gap-3 border-b border-border px-1 py-2"
                      >
                        <div className="flex flex-wrap items-center gap-1.5 text-sm">
                          <span className="font-semibold text-text-primary mr-1">
                            {getFamilyName(item.family)}
                          </span>
                          <ColorChip family={item.family} color={item.parentA} size="sm" />
                          {item.selfCross ? (
                            <span className="text-text-secondary font-bold">×2</span>
                          ) : (
                            <>
                              <span className="text-text-secondary font-bold">+</span>
                              <ColorChip family={item.family} color={item.parentB} size="sm" />
                            </>
                          )}
                          <ArrowRight className="h-4 w-4 text-text-secondary" />
                          <ColorChip family={item.family} color={item.result} size="sm" />
                        </div>
                        <button
                          type="button"
                          onClick={() => handleSimulateRecipe(item.recipe)}
                          className="mp-btn mp-btn-sm shrink-0"
                        >
                          <Wand2 className="h-3.5 w-3.5" />
                          {t('flowerWorkbench.goLayout')}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                {nextView === 'new' && (
                  nextUnlockables.length > 0 ? (
                    <div className="grid grid-cols-1 gap-x-3 md:grid-cols-2" data-flower-next-list>
                      {nextUnlockables.map((recipe) => (
                        <div
                          key={recipe.id}
                          className="flex items-center justify-between gap-3 border-b border-border px-1 py-2"
                        >
                          <div className="flex flex-wrap items-center gap-1.5 text-sm">
                            <span className="font-semibold text-text-primary mr-1">
                              {getFamilyName(recipe.family)}
                            </span>
                            <ColorChip family={recipe.family} color={recipe.parentA} size="sm" />
                            <span className="text-text-secondary font-bold">+</span>
                            <ColorChip family={recipe.family} color={recipe.parentB} size="sm" />
                            <ArrowRight className="h-4 w-4 text-text-secondary" />
                            <ColorChip family={recipe.family} color={recipe.result} size="sm" />
                            <RouteDetails recipe={recipe} stock={available} />
                          </div>
                          <button
                            type="button"
                            onClick={() => handleSimulateRecipe(recipe)}
                            className="mp-btn mp-btn-sm shrink-0"
                          >
                            <Wand2 className="h-3.5 w-3.5" />
                            {t('flowerWorkbench.goLayout')}
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-sm text-text-secondary">{t('flowerWorkbench.noNextUnlockables')}</p>
                  )
                )}
              </div>

              {/* 自适应网格 / 容器响应列表；先说明卡片图标的用法，不然看不出能点 */}
              {visibleColors.length > 0 && (
                <p className="flex items-center gap-1.5 text-caption text-text-muted" data-flower-card-hint>
                  <Info className="h-3.5 w-3.5 shrink-0" />
                  {t('flowerWorkbench.cardHint')}
                </p>
              )}
              {visibleColors.length > 0 ? (
                layout === 'list' ? (
                  <div className="@container w-full" data-flower-list-stage="true">
                    <div className="hidden @[940px]:grid @[940px]:grid-cols-[262px_minmax(0,1fr)_96px_88px] @[1120px]:grid-cols-[292px_minmax(0,1fr)_110px_96px] @[1400px]:grid-cols-[332px_minmax(0,1fr)_124px_108px] items-center gap-3 @[1120px]:gap-3.5 @[1400px]:gap-5 px-3.5 @[1120px]:px-4 @[1400px]:px-5 pt-0.5 pb-1.5 text-caption font-semibold text-text-muted">
                      <span>{t('flowerWorkbench.listColFlower')}</span>
                      <span>{t('flowerWorkbench.listColFormulaSource')}</span>
                      <span className="text-right">{t('flowerWorkbench.listColPrice')}</span>
                      <span className="text-right">{t('flowerWorkbench.listColAction')}</span>
                    </div>
                    <div className="flex flex-col gap-3.5 @[940px]:gap-2 pt-2 pr-2 @[940px]:pt-0 @[940px]:pr-0">
                      {visibleColors.map(({ color, generation }) => {
                        const info = getFlowerDetails(selectedFamily, color);
                        return (
                          <FlowerRecipeListRow
                            key={color}
                            family={selectedFamily}
                            color={color}
                            generation={generation}
                            name={getFlowerDisplayName(selectedFamily, color)}
                            quality={qualityOf(color, generation)}
                            genText={
                              generation === 0
                                ? t('flowerWorkbench.genBase')
                                : t('flowerWorkbench.genHybrid', { generation })
                            }
                            price={info?.price}
                            source={flowerSourceLabel(info)}
                            recipe={familyRecipes.find((entry) => entry.result === color)}
                            isOwned={owned.has(flowerKey(selectedFamily, color))}
                            stock={inventory[flowerKey(selectedFamily, color)] ?? 0}
                            onStock={(count) => setStock(selectedFamily, color, count)}
                            onOpen={() => {
                              setSelectedTargetColor(color);
                              openRecipeDetail(color);
                            }}
                            onToggleOwned={() => toggleOwned(selectedFamily, color)}
                            onSimulate={handleSimulateRecipe}
                            onShopSearch={onSearchAggregator}
                          />
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-[repeat(auto-fill,minmax(285px,1fr))] gap-4 pt-2 pr-2 items-stretch" data-flower-grid="true">
                    {visibleColors.map(({ color, generation }) => {
                      const info = getFlowerDetails(selectedFamily, color);
                      return (
                        <FlowerRecipeCard
                          key={color}
                          family={selectedFamily}
                          color={color}
                          generation={generation}
                          name={getFlowerDisplayName(selectedFamily, color)}
                          quality={qualityOf(color, generation)}
                          genText={
                            generation === 0
                              ? t('flowerWorkbench.genBase')
                              : t('flowerWorkbench.genHybrid', { generation })
                          }
                          price={info?.price}
                          source={flowerSourceLabel(info)}
                          recipe={familyRecipes.find((entry) => entry.result === color)}
                          isOwned={owned.has(flowerKey(selectedFamily, color))}
                          stock={inventory[flowerKey(selectedFamily, color)] ?? 0}
                          onStock={(count) => setStock(selectedFamily, color, count)}
                          onOpen={() => {
                            setSelectedTargetColor(color);
                            openRecipeDetail(color);
                          }}
                          onToggleOwned={() => toggleOwned(selectedFamily, color)}
                          onSimulate={handleSimulateRecipe}
                          onShopSearch={onSearchAggregator}
                        />
                      );
                    })}
                  </div>
                )
              ) : (
                <p className="text-sm text-text-secondary">{t('handbook.noResults')}</p>
              )}

              <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
                {/* 左侧：目标花色 + 浇水速查（配方都在右侧的繁育路线里） */}
                <div className="lg:col-span-5 space-y-5">
                  <div className="mp-surface p-5 space-y-4">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-base font-semibold text-text-primary">
                        {t('flowerWorkbench.selectTargetTitle', {
                          family: getFamilyName(selectedFamily),
                        })}
                      </h3>
                      <span className="rounded-full bg-bg-tertiary px-2.5 py-0.5 text-xs font-medium text-text-secondary">
                        {t('flowerWorkbench.totalColors', { count: familyTiers.length })}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2.5">
                      {familyTiers.map(({ color, generation }) => {
                        const isTarget = selectedTargetColor === color;
                        const isColorOwned = owned.has(flowerKey(selectedFamily, color));
                        return (
                          <button
                            key={color}
                            type="button"
                            onClick={() => setSelectedTargetColor(color)}
                            className={clsx(
                              'flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-left transition-all',
                              isTarget
                                ? handbookSelected
                                : 'border-border bg-bg-secondary hover:border-accent/40 hover:bg-bg-hover',
                            )}
                          >
                            <ColorChip family={selectedFamily} color={color} size="sm" />
                            <div className="flex items-center gap-1.5 shrink-0">
                              <span className="text-xs font-medium text-text-secondary">
                                {generation === 0
                                  ? t('flowerWorkbench.genBase')
                                  : t('flowerWorkbench.genN', { n: generation })}
                              </span>
                              {isColorOwned && <Check className="h-3.5 w-3.5 text-success" />}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* 官方浇水杂交加成速查 */}
                  <div className="mp-surface p-5 space-y-3.5">
                    <div className="flex items-center gap-2">
                      <Droplets className="h-4.5 w-4.5 text-accent" />
                      <h3 className="text-base font-semibold text-text-primary">
                        {t('flowerWorkbench.waterBonusTitle')}
                      </h3>
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-1">
                      <div className="p-3.5 space-y-2">
                        <p className="text-sm font-semibold text-text-primary">
                          {t('flowerWorkbench.friendWater')}
                        </p>
                        <div className="grid grid-cols-4 gap-1.5">
                          {WATER_BONUS_INFO.guest.map((g) => (
                            <div
                              key={g.count}
                              className="px-2 py-1.5 text-center"
                            >
                              <div className="text-xs text-text-secondary">
                                {t('flowerWorkbench.waterCount', { count: g.count })}
                              </div>
                              <div className="text-sm font-bold text-text-primary tabular-nums">
                                +{g.percent}%
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                      <div className="p-3.5 space-y-2">
                        <p className="text-sm font-semibold text-text-primary">
                          {t('flowerWorkbench.npcWater')}
                        </p>
                        <div className="grid grid-cols-4 gap-1.5">
                          {WATER_BONUS_INFO.npc.map((n) => (
                            <div
                              key={n.count}
                              className="px-2 py-1.5 text-center"
                            >
                              <div className="text-xs text-text-secondary">
                                {t('flowerWorkbench.waterCount', { count: n.count })}
                              </div>
                              <div className="text-sm font-bold text-text-primary tabular-nums">
                                +{n.percent}%
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* 右侧：递归多代反查路线树 */}
                <div className="lg:col-span-7 space-y-5">
                  <div className="mp-surface p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/70 pb-3.5">
                      <div className="flex items-center gap-2.5">
                        <h3 className="text-base font-bold text-text-primary">
                          {t('flowerWorkbench.breedingTreeTitle')}
                        </h3>
                        <span className="text-text-secondary">·</span>
                        <span className="text-base font-semibold text-text-primary">
                          {getFlowerDisplayName(selectedFamily, selectedTargetColor)}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => toggleOwned(selectedFamily, selectedTargetColor)}
                        className={clsx(
                          'inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors',
                          selectedTargetOwned
                            ? 'border-success/50 bg-success/15 text-text-primary hover:bg-success/20'
                            : 'border-border bg-bg-secondary text-text-secondary hover:border-accent/40 hover:text-text-primary',
                        )}
                      >
                        <Check className="h-3.5 w-3.5" />
                        {selectedTargetOwned
                          ? t('flowerWorkbench.markedOwned')
                          : t('flowerWorkbench.markOwned')}
                      </button>
                    </div>

                    <BreedingTreeView
                      node={breedingTree}
                      owned={owned}
                      onSimulateRecipe={handleSimulateRecipe}
                    />
                  </div>

                </div>
              </div>
            </div>
          )}

          {/* ── Tab 2: 空间 + 数量双约束排阵计算器 ── */}
          {tab === 'simulator' && (
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
              {/* 左侧：空间模式 + 交互网格 + 统计与概率分布 */}
              <div className="lg:col-span-7 space-y-4">
                {/* 空间模式切换栏 */}
                <div className="mp-surface p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-text-primary">
                        {t('flowerWorkbench.spaceModeLabel')}
                      </span>
                      <div className="inline-flex rounded-xl border border-border bg-bg-secondary p-0.5">
                        <button
                          type="button"
                          onClick={() => reSolve({ spaceMode: 'unbounded' })}
                          className={clsx(
                            'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors',
                            spaceMode === 'unbounded'
                              ? handbookSelected
                              : 'text-text-secondary hover:text-text-primary',
                          )}
                        >
                          <Maximize2 className="h-3.5 w-3.5" />
                          {t('flowerWorkbench.spaceUnbounded')}
                        </button>
                        <button
                          type="button"
                          onClick={() => reSolve({ spaceMode: 'custom' })}
                          className={clsx(
                            'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors',
                            spaceMode === 'custom'
                              ? handbookSelected
                              : 'text-text-secondary hover:text-text-primary',
                          )}
                        >
                          <Grid3X3 className="h-3.5 w-3.5" />
                          {t('flowerWorkbench.spaceCustom')}
                        </button>
                      </div>
                    </div>

                    {spaceMode === 'unbounded' ? (
                      <button
                        type="button"
                        onClick={handleEnterCustomFromSolved}
                        disabled={computing || tooLargeToEdit || insufficient}
                        data-mp-tooltip={tooLargeToEdit ? t('flowerWorkbench.customSizeExceeded', { size: CUSTOM_GARDEN_MAX_SIZE }) : undefined}
                        className="mp-btn mp-btn-sm"
                      >
                        <SlidersHorizontal className="h-3.5 w-3.5" />
                        {t('flowerWorkbench.toCustomEdit')}
                      </button>
                    ) : (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {isManualOverride && (
                          <button
                            type="button"
                            onClick={() => reSolve()}
                            className="mp-btn mp-btn-xs"
                          >
                            <Wand2 className="h-3.5 w-3.5" />
                            {t('flowerWorkbench.reSolveBtn')}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => reSolve({ customObstacles: new Array<boolean>(customRows * customCols).fill(false) })}
                          className="inline-flex items-center gap-1 rounded-lg border border-border bg-bg-secondary px-2.5 py-1 text-xs font-medium text-text-secondary hover:bg-bg-hover hover:text-text-primary transition-colors"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          {t('flowerWorkbench.clearObstacles')}
                        </button>
                        <button
                          type="button"
                          onClick={() => updatePlan({ customTool: 'plant', manualCells: new Array<FlowerPlantCell | null>(customRows * customCols).fill(null) })}
                          className="inline-flex items-center gap-1 rounded-lg border border-border bg-bg-secondary px-2.5 py-1 text-xs font-medium text-text-secondary hover:border-error/40 hover:bg-error/10 hover:underline transition-colors"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          {t('flowerWorkbench.clearGarden')}
                        </button>
                      </div>
                    )}
                  </div>

                  {spaceMode === 'unbounded' ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-success/30 bg-success/8 px-3 py-2 text-xs text-text-secondary">
                      <span>{t('flowerWorkbench.unboundedBanner')}</span>
                      <span className="shrink-0 rounded-md bg-bg-primary px-2 py-0.5 font-mono font-semibold text-text-primary border border-border/60">
                        {t('flowerWorkbench.compactSize', {
                          rows: evaluation.boundingBoxRows || displayRows,
                          cols: evaluation.boundingBoxCols || displayCols,
                        })}
                      </span>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1 border-t border-border/60">
                      {/* 尺寸预设 + 自定义行列 */}
                      <div className="flex flex-wrap items-center gap-1.5 text-xs">
                        <span className="font-semibold text-text-secondary">
                          {t('flowerWorkbench.gardenSize')}
                        </span>
                        {GARDEN_SIZE_PRESETS.map((preset) => {
                          const active = customRows === preset.rows && customCols === preset.cols;
                          return (
                            <button
                              key={preset.label}
                              type="button"
                              onClick={() => handleResizeCustomGarden(preset.rows, preset.cols)}
                              className={clsx(
                                'rounded-lg px-2 py-1 font-semibold transition-colors border',
                                active
                                  ? handbookSelected
                                  : 'border-border bg-bg-secondary text-text-secondary hover:bg-bg-hover hover:text-text-primary',
                              )}
                            >
                              {preset.label}
                            </button>
                          );
                        })}
                        <SelectDropdown
                          ariaLabel={t('flowerWorkbench.rowsN', { n: customRows })}
                          value={String(customRows)}
                          onChange={(val) => handleResizeCustomGarden(Number(val), customCols)}
                          align="start"
                          minMenuWidth={104}
                          className="min-w-[82px]"
                          triggerClassName="!h-7 !rounded-lg !border-border !bg-bg-secondary !px-2 !py-0 !text-xs !text-text-primary"
                          options={CUSTOM_GARDEN_SIZE_OPTIONS.map((n) => ({
                            value: String(n),
                            label: t('flowerWorkbench.rowsN', { n }),
                          }))}
                        />
                        <span className="text-text-secondary font-semibold">×</span>
                        <SelectDropdown
                          ariaLabel={t('flowerWorkbench.colsN', { n: customCols })}
                          value={String(customCols)}
                          onChange={(val) => handleResizeCustomGarden(customRows, Number(val))}
                          align="start"
                          minMenuWidth={104}
                          className="min-w-[82px]"
                          triggerClassName="!h-7 !rounded-lg !border-border !bg-bg-secondary !px-2 !py-0 !text-xs !text-text-primary"
                          options={CUSTOM_GARDEN_SIZE_OPTIONS.map((n) => ({
                            value: String(n),
                            label: t('flowerWorkbench.colsN', { n }),
                          }))}
                        />
                      </div>

                      {/* 边界模式 + 绘制工具 */}
                      <div className="flex flex-wrap items-center gap-2">
                        <div className="inline-flex rounded-lg border border-border bg-bg-secondary p-0.5 text-xs">
                          <button
                            type="button"
                            onClick={() => reSolve({ boundaryMode: 'open_grass' })}
                            data-mp-tooltip={t('flowerWorkbench.boundaryOpenHint')}
                            className={clsx(
                              'rounded-md px-2.5 py-1 font-semibold transition-colors',
                              boundaryMode === 'open_grass'
                                ? 'bg-success/20 text-text-primary'
                                : 'text-text-secondary hover:text-text-primary',
                            )}
                          >
                            {t('flowerWorkbench.boundaryOpenGrass')}
                          </button>
                          <button
                            type="button"
                            onClick={() => reSolve({ boundaryMode: 'walled' })}
                            data-mp-tooltip={t('flowerWorkbench.boundaryWalledHint')}
                            className={clsx(
                              'rounded-md px-2.5 py-1 font-semibold transition-colors',
                              boundaryMode === 'walled'
                                ? 'bg-bg-primary text-text-primary shadow-xs'
                                : 'text-text-secondary hover:text-text-primary',
                            )}
                          >
                            {t('flowerWorkbench.boundaryWalled')}
                          </button>
                        </div>

                        <div className="inline-flex rounded-lg border border-border bg-bg-secondary p-0.5 text-xs">
                          <button
                            type="button"
                            onClick={() => updatePlan({ customTool: 'obstacle' })}
                            className={clsx(
                              'inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-semibold transition-colors',
                              customTool === 'obstacle'
                                ? handbookSelected
                                : 'text-text-secondary hover:text-text-primary',
                            )}
                          >
                            <Ban className="h-3 w-3" />
                            {t('flowerWorkbench.obstacleTool')}
                          </button>
                          <button
                            type="button"
                            onClick={() => updatePlan({ customTool: 'plant' })}
                            className={clsx(
                              'inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-semibold transition-colors',
                              customTool === 'plant'
                                ? handbookSelected
                                : 'text-text-secondary hover:text-text-primary',
                            )}
                          >
                            <Flower2 className="h-3 w-3" />
                            {t('flowerWorkbench.plantTool')}
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* 16×16 区块承载上限监控条（10000 ÷ 75 = 133 朵）+ 花种株数汇总 */}
                {(() => {
                  const CHUNK_LOAD_LIMIT = 10000;
                  const FLOWER_UNIT_LOAD = 75;
                  const CHUNK_FLOWER_CAP = Math.floor(CHUNK_LOAD_LIMIT / FLOWER_UNIT_LOAD);
                  const speciesCounts = new Map<string, { key: string; name: string; color: string; count: number }>();
                  let totalFlowers = 0;
                  for (let i = 0; i < displayCells.length; i++) {
                    if (displayObstacles[i]) continue;
                    const cell = displayCells[i];
                    if (!cell) continue;
                    totalFlowers += 1;
                    const key = `${cell.family}:${cell.color}`;
                    const prev = speciesCounts.get(key);
                    if (prev) {
                      prev.count += 1;
                    } else {
                      speciesCounts.set(key, {
                        key,
                        name: getFlowerDisplayName(cell.family, cell.color),
                        color: COLOR_SWATCHES[cell.color]?.bg ?? '#3b82f6',
                        count: 1,
                      });
                    }
                  }
                  const totalLoad = totalFlowers * FLOWER_UNIT_LOAD;
                  const isOverCap = totalFlowers > CHUNK_FLOWER_CAP;
                  const capPct = Math.min(100, Math.round((totalFlowers / CHUNK_FLOWER_CAP) * 100));
                  const speciesList = Array.from(speciesCounts.values()).sort((a, b) => b.count - a.count);

                  return (
                    <div className="mp-surface p-4 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-text-primary inline-flex items-center gap-1.5">
                          <Flower2 className="h-3.5 w-3.5 text-accent" />
                          <span>{t('flowerWorkbench.capacityReferenceTitle', { cap: CHUNK_FLOWER_CAP })}</span>
                        </span>
                        <div className="flex items-center gap-2 font-mono tabular-nums">
                          <span className="text-text-secondary">
                            {t('flowerWorkbench.capacityReferenceLoad', { load: totalLoad.toLocaleString(uiLanguage()), limit: CHUNK_LOAD_LIMIT.toLocaleString(uiLanguage()) })}
                          </span>
                          <span
                            className={clsx(
                              'rounded-md px-2 py-0.5 font-semibold',
                              isOverCap
                                ? 'bg-error/15 text-error'
                                : 'bg-success/15 text-success',
                            )}
                          >
                            {t('flowerWorkbench.capacityReferenceFlowers', { total: totalFlowers, cap: CHUNK_FLOWER_CAP })}
                          </span>
                        </div>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-bg-tertiary">
                        <div
                          className={clsx(
                            'h-full rounded-full transition-all duration-300',
                            isOverCap ? 'bg-error' : 'bg-accent',
                          )}
                          style={{ width: `${capPct}%` }}
                        />
                      </div>
                      {isOverCap && (
                        <div className="flex items-center gap-2 rounded-xl border border-warning/40 bg-warning/12 px-3 py-2 text-xs font-medium text-warning">
                          <AlertTriangle className="h-4 w-4 shrink-0" />
                          <span>
                            {t('flowerWorkbench.capacityReferenceExceeded', { total: totalFlowers, cap: CHUNK_FLOWER_CAP })}
                          </span>
                        </div>
                      )}
                      {speciesList.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                          <div aria-hidden="true" className="flex h-2 w-full overflow-hidden rounded-full border border-border">
                            {speciesList.map(sp => (
                              <span key={sp.key} style={{ backgroundColor: sp.color, flex: sp.count }} />
                            ))}
                          </div>
                          {speciesList.map((sp) => (
                            <span
                              key={sp.key}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-bg-secondary px-2 py-0.5 text-xs text-text-primary tabular-nums"
                            >
                              <span
                                className="inline-block h-2.5 w-2.5 rounded-full shrink-0 border border-black/15"
                                style={{ backgroundColor: sp.color }}
                              />
                              <span>{sp.name}</span>
                              <strong className="font-mono text-text-secondary">×{sp.count}</strong>
                            </span>
                          ))}
                        </div>
                      )}
                      {trial && <p className="text-warning">{t('flowerWorkbench.trialOnly')}</p>}
                      <FlowerPlacementPanel reserve={Object.fromEntries(displayCells.flatMap(cell => cell ?
                        [[getFlowerIconName(cell.family, cell.color), ledger[flowerKey(cell.family, cell.color)]?.reserve ?? 0]] : []))}
                        rows={displayRows} cols={displayCols} cells={displayCells}
                        obstacles={displayObstacles} disabled={trial || displayedParams.recipes.some(r => !!trialRecipe(r.id))}
                        computing={computing || (insufficient && !isManualOverride)} />
                    </div>
                  );
                })()}

                <div className="mp-surface space-y-2 p-3 text-xs">
                  <label className="flex items-center gap-2"><input type="checkbox" checked={diagnose}
                    onChange={e => { setDiagnose(e.target.checked); inspect(null); }} />
                    {l('inspect_cells_painting_paused_during_inspection')}</label>
                  {diagnose && <p>{l('active_blocked_byproduct_competing_checks')}</p>}
                  {(diagnose || !canEdit) && inspected !== null && evaluation.perCell[inspected] && <p role="status">
                    <b>{columnLabel(inspected % displayCols)}{Math.floor(inspected / displayCols)+1}</b> ·
                    {displayCells[inspected] && !displayObstacles[inspected] && (
                      <span>{getFlowerDisplayName(displayCells[inspected].family, displayCells[inspected].color)} · </span>
                    )}
                    {displayObstacles[inspected] ? t('flowerWorkbench.obstacleBadge') : displayCells[inspected]
                      ? [t('flowerWorkbench.targetRecipeTitle')+' ×'+evaluation.perCell[inspected].targetJudgments,
                        l('byproduct')+' ×'+evaluation.perCell[inspected].byproductJudgments,
                        l('spawn_slots')+' ×'+evaluation.perCell[inspected].openNeighborCount,
                        evaluation.perCell[inspected].diagonalFallback ? l('diagonal') : ''].filter(Boolean).join(' · ')
                      : l('competing_checks')+evaluation.spawnCompetition[inspected]}
                  </p>}
                </div>
                {/* 交互式花田网格 */}
                <div className="mp-surface p-5 select-none space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-text-secondary">
                    <span>
                      {displayBoundary === 'open_grass'
                        ? t('flowerWorkbench.boundaryOpenHint')
                        : t('flowerWorkbench.boundaryWalledHint')}
                    </span>
                    <div className="flex items-center gap-2">
                      {isManualOverride && (
                        <span className="rounded-full bg-warning/15 px-2.5 py-0.5 text-xs font-semibold text-text-primary">
                          {t('flowerWorkbench.manualEditedBadge')}
                        </span>
                      )}
                      {evaluation.boundingBoxRows > 0 && (
                        <span className="font-mono text-text-secondary">
                          {t('flowerWorkbench.compactSize', {
                            rows: evaluation.boundingBoxRows,
                            cols: evaluation.boundingBoxCols,
                          })}
                        </span>
                      )}
                      {!isManualOverride && solveParams.recipes.length > 0 && (optimizing || !progress?.proof) && (
                        <button
                          type="button"
                          onClick={optimizing ? cancel : optimize}
                          disabled={insufficient || unavailable || (computing && !optimizing)}
                          className="mp-btn mp-btn-sm shrink-0"
                        >
                          {optimizing ? <X className="size-3.5" /> : <Sparkles className="size-3.5 text-accent" />}
                          {t(optimizing ? 'flowerWorkbench.cancelOptimization'
                            : canContinue ? 'flowerWorkbench.deep.resume' : 'flowerWorkbench.optimizeLayout')}
                        </button>
                      )}
                    </div>
                  </div>
                  {!isManualOverride && solveParams.recipes.length > 0 && (
                    <FlowerOptimizationStatus solver={solver} needed={insufficient ? requiredParents : 0} />
                  )}

                  {(() => {
                    const showHalo = displayedParams.spaceMode === 'unbounded';
                    const gridRows = showHalo ? displayRows + 2 : displayRows;
                    const gridCols = showHalo ? displayCols + 2 : displayCols;
                    const compactText = gridCols >= 8;
                    const denseGrid = gridCols >= 13;

                    return (
                      <>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flower-modes">
                          {(['flowers', 'text', 'heat'] as const).map(view => (
                            <button type="button" key={view} aria-pressed={gardenView === view}
                              onClick={() => setGardenView(view)}>
                              {t(view === 'flowers' ? 'flowerWorkbench.gardenFlowers'
                                : view === 'text' ? 'flowerWorkbench.gardenText' : 'flowerWorkbench.gardenHeat')}
                            </button>
                          ))}
                        </div>
                        <span className="flex items-center gap-2 text-text-secondary">
                          {gardenView === 'heat' && maxChecks > 0 && <>
                            <span>×0</span><i className="flower-ramp" /><span>×{maxChecks}</span>
                          </>}
                          {t('flowerWorkbench.targetJudgments')}
                        </span>
                      </div>
                      <div className="overflow-x-auto pb-1">
                        <div
                          className={clsx(
                            'flower-bed mx-auto rounded-2xl',
                            displayBoundary === 'walled' && 'is-walled',
                          )}
                          style={{
                            maxWidth: Math.min(gridCols * 74 + 54, 940),
                            minWidth: gridCols * (denseGrid ? 43 : 46) + 46,
                          }}
                        >
                          <div
                            className="grid gap-1"
                            style={{ gridTemplateColumns: `24px repeat(${gridCols}, minmax(0, 1fr))` }}
                          >
                            <span />
                            {Array.from({ length: gridCols }, (_, x) => (
                              <span className="flower-axis" key={'col'+x}>
                                {showHalo && (x === 0 || x === gridCols-1) ? '' : columnLabel(x - Number(showHalo))}
                              </span>
                            ))}
                            {Array.from({ length: gridRows * (gridCols + 1) }, (_, renderIdx) => {
                              const rr = Math.floor(renderIdx / (gridCols + 1));
                              const rc = renderIdx % (gridCols + 1) - 1;
                              const r = rr - Number(showHalo);
                              const c = rc - Number(showHalo);
                              if (rc < 0) return (
                                <span className="flower-axis" key={'row'+rr}>
                                  {r >= 0 && r < displayRows ? r + 1 : ''}
                                </span>
                              );
                              const distance = inspected === null || (canEdit && !diagnose) ? Infinity :
                                Math.max(Math.abs(r - Math.floor(inspected / displayCols)), Math.abs(c - inspected % displayCols));

                              if (
                                showHalo &&
                                (rr === 0 || rr === gridRows - 1 || rc === 0 || rc === gridCols - 1)
                              ) {
                                return (
                                  <div
                                    key={`halo-${renderIdx}`}
                                    className={clsx(
                                      'flower-grass aspect-square rounded-lg grid place-items-center',
                                      distance === 1 && 'is-near',
                                    )}
                                    data-mp-tooltip={t('flowerWorkbench.boundaryOpenHint')}
                                  >
                                    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
                                      <path d="M6 14Q6 10 3 8M10 14V5M14 14Q14 10 17 8" />
                                    </svg>
                                  </div>
                                );
                              }

                              const idx = r * displayCols + c;
                              const isObstacle = Boolean(displayObstacles[idx]);
                              const cell = isObstacle ? null : displayCells[idx];
                              const info = evaluation.perCell[idx];
                              const sw = cell ? COLOR_SWATCHES[cell.color] : null;

                              return (
                                <button
                                  key={idx}
                                  type="button"
                                  aria-label={[`${columnLabel(c)}${r+1}`, isObstacle ? t('flowerWorkbench.obstacleBadge') :
                                    cell ? getFlowerDisplayName(cell.family, cell.color) : t('flowerWorkbench.emptyBadge'),
                                    cell && (info.blocked ? t('flowerWorkbench.blockedBadge') :
                                      `×${info.targetJudgments} +${info.byproductJudgments}`)].filter(Boolean).join(' ')}
                                  onClick={diagnose || !canEdit ? () => inspect(idx === inspected ? null : idx)
                                    : e => { if (e.detail === 0) applyCustomCellAction(idx, false); }}
                                  onMouseDown={(e) => {
                                    if (!canEdit || diagnose || e.button === 1) return;
                                    e.preventDefault();
                                    setIsPainting(true);
                                    applyCustomCellAction(idx, e.button === 2);
                                  }}
                                  onMouseEnter={(e) => {
                                    if (!diagnose && canEdit && isPainting) {
                                      applyCustomCellAction(idx, (e.buttons & 2) !== 0);
                                    }
                                  }}
                                  onContextMenu={(e) => {
                                    if (!canEdit || diagnose) return;
                                    e.preventDefault();
                                    applyCustomCellAction(idx, true);
                                  }}
                                  data-mp-tooltip={
                                    isObstacle
                                      ? t('flowerWorkbench.obstacleCellTooltip')
                                      : cell
                                        ? info?.blocked
                                          ? t('flowerWorkbench.cellBlockedTooltip', {
                                              name: getFlowerDisplayName(cell.family, cell.color),
                                            })
                                          : t('flowerWorkbench.cellActiveTooltip', {
                                              name: getFlowerDisplayName(cell.family, cell.color),
                                              target: info?.targetJudgments ?? 0,
                                              byproduct:
                                                ((info?.byproductJudgments ?? 0) > 0
                                                  ? t('flowerWorkbench.cellByproductSuffix', {
                                                      count: info?.byproductJudgments ?? 0,
                                                    })
                                                  : '') +
                                                (info?.diagonalFallback
                                                  ? t('flowerWorkbench.cellDiagonalFallbackSuffix')
                                                  : ''),
                                            })
                                        : t('flowerWorkbench.emptyCellTooltip')
                                  }
                                  className={clsx(
                                    'flower-tile relative aspect-square flex flex-col items-center justify-center text-center',
                                    distance === 0 && 'is-selected',
                                    distance === 1 && 'is-near',
                                    !cell && !isObstacle && 'is-empty',
                                    denseGrid ? 'rounded-md border p-0.5' : 'rounded-xl border-2 p-1',
                                    isObstacle
                                      ? 'border-text-muted/40 bg-bg-tertiary text-text-secondary'
                                      : cell
                                        ? info?.blocked
                                          ? 'border-error ring-2 ring-error/45'
                                          : 'border-black/15 shadow-xs'
                                        : 'border-dashed border-border bg-bg-secondary/65',
                                    canEdit && 'hover:border-accent/60 cursor-pointer',
                                  )}
                                  style={
                                    isObstacle
                                      ? {
                                          backgroundImage:
                                            'repeating-linear-gradient(135deg, transparent, transparent 6px, rgba(128,128,128,0.16) 6px, rgba(128,128,128,0.16) 12px)',
                                        }
                                      : sw && gardenView === 'heat' && !info.blocked
                                        ? heatColor(info.targetJudgments, maxChecks)
                                        : sw
                                        ? {
                                            background: sw.accent
                                              ? `linear-gradient(135deg, ${sw.bg} 55%, ${sw.accent} 100%)`
                                              : sw.bg,
                                            color: sw.fg,
                                          }
                                        : undefined
                                  }
                                >
                                  {diagnose && !isObstacle && <span className="absolute -top-1 -right-1 z-10 rounded bg-bg-primary px-1 text-micro font-bold !text-text-primary">
                                    {cell ? info.blocked ? '×' : info.byproductJudgments ? '!' : info.targetJudgments ? '✓' : '–'
                                      : '#'+evaluation.spawnCompetition[idx]}
                                  </span>}
                                  {isObstacle ? (
                                    <>
                                      <Ban className="h-3.5 w-3.5 opacity-75" />
                                      {!compactText && (
                                        <span className="mt-0.5 text-micro font-semibold">
                                          {t('flowerWorkbench.obstacleBadge')}
                                        </span>
                                      )}
                                    </>
                                  ) : cell ? (
                                    <>
                                      {gardenView === 'flowers' ? (
                                        <HandbookItemIcon name={getFlowerIconName(cell.family, cell.color)}
                                          size={denseGrid ? 18 : 23} className="pointer-events-none !bg-transparent !p-0"
                                          fallbackIcon={<span className="flower-label">{getColorName(cell.family, cell.color)}</span>} />
                                      ) : (
                                        <span className="flower-label">
                                          {getColorName(cell.family, cell.color)}
                                        </span>
                                      )}
                                      {info?.blocked ? (
                                        <span className="flower-label text-micro">
                                          {t('flowerWorkbench.blockedBadge')}
                                        </span>
                                      ) : (
                                        <span className="flower-count">
                                          ×{info?.targetJudgments ?? 0}
                                          {(info?.byproductJudgments ?? 0) > 0 && (
                                            <span>
                                              +{info?.byproductJudgments}
                                            </span>
                                          )}
                                        </span>
                                      )}
                                    </>
                                  ) : (
                                    !denseGrid && (
                                      <span
                                        className={clsx(
                                          'font-medium text-text-secondary',
                                          compactText ? 'text-micro' : 'text-xs',
                                        )}
                                      >
                                        {t('flowerWorkbench.emptyBadge')}
                                      </span>
                                    )
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                      {histogram.length > 0 && (
                        <div className="flower-histogram">
                          <span>{t('flowerWorkbench.gardenDistribution')}</span>
                          {histogram.map(({ checks, count }) => (
                            <span key={checks} className="flower-bin">
                              ×{checks}
                              <i style={{ width: `${count / peak * 100}%`,
                                background: gardenView === 'heat' ? heatColor(checks, maxChecks).background : undefined }} />
                              <b>{count}</b>
                            </span>
                          ))}
                        </div>
                      )}
                      </>
                    );
                  })()}

                  <p className="text-center text-xs text-text-secondary">
                    {displayedParams.spaceMode === 'unbounded'
                      ? t('flowerWorkbench.paintHintUnbounded')
                      : customTool === 'obstacle'
                        ? t('flowerWorkbench.paintHintObstacle')
                        : t('flowerWorkbench.paintHintFlower')}
                  </p>

                  {!isManualOverride && !insufficient && !computing && solvedLayout.totalUnused > 0 && (
                    <div className="flex items-start gap-2 rounded-xl border border-warning/35 bg-warning/10 px-3 py-2 text-xs text-text-primary leading-relaxed">
                      <Info className="h-4 w-4 mt-0.5 shrink-0" />
                      <span>
                        {t('flowerWorkbench.unusedFlowersHint', {
                          used: solvedLayout.totalUsed,
                          unused: solvedLayout.totalUnused,
                        })}
                      </span>
                    </div>
                  )}
                </div>

                {/* 4 联核心统计 */}
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className="mp-surface px-3.5 py-3">
                    <p className="text-xs font-medium text-text-secondary">
                      {t('flowerWorkbench.targetJudgments')}
                    </p>
                    <p className="mt-1 text-2xl font-bold text-text-primary tabular-nums">
                      {evaluation.targetJudgments}
                    </p>
                  </div>
                  <div className="mp-surface px-3.5 py-3">
                    <p className="text-xs font-medium text-text-secondary">
                      {t('flowerWorkbench.byproductJudgments')}
                    </p>
                    <p
                      className={clsx(
                        'mt-1 w-fit rounded px-1 text-2xl font-bold tabular-nums text-text-primary',
                        evaluation.byproductJudgments > 0 ? 'bg-warning/15' : 'bg-success/15',
                      )}
                    >
                      {evaluation.byproductJudgments}
                    </p>
                  </div>
                  <div className="mp-surface px-3.5 py-3">
                    <p className="text-xs font-medium text-text-secondary">
                      {t('flowerWorkbench.plantedAndSlots')}
                    </p>
                    <p className="mt-1 text-2xl font-bold text-text-primary tabular-nums">
                      {evaluation.plantedCount}{' '}
                      <span className="text-sm font-medium text-text-secondary">
                        / {evaluation.activeSpawnSlots}
                      </span>
                    </p>
                  </div>
                  <div className="mp-surface px-3.5 py-3">
                    <p className="text-xs font-medium text-text-secondary">
                      {t('flowerWorkbench.blockedCount')}
                    </p>
                    <p
                      className={clsx(
                        'mt-1 w-fit rounded px-1 text-2xl font-bold tabular-nums text-text-primary',
                        evaluation.blockedCount > 0 ? 'bg-error/15' : 'bg-success/15',
                      )}
                    >
                      {evaluation.blockedCount}
                    </p>
                  </div>
                </div>

                {/* 次日产出期望与概率分布估算卡片 */}
                <div className="mp-surface p-4 space-y-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <BarChart3 className="h-4.5 w-4.5 text-accent" />
                      <h3 className="text-sm font-semibold text-text-primary">
                        {t('flowerWorkbench.probPanelTitle')}
                      </h3>
                    </div>
                    <span className="rounded-lg bg-accent/12 px-2.5 py-1 text-xs font-semibold text-text-primary tabular-nums">
                      {t('flowerWorkbench.effectiveRateLabel')}：
                      {(yieldEstimate.effectiveRate * 100).toFixed(1)}%
                    </span>
                  </div>

                  {/* 出苗规则与产量估算说明 */}
                  <div className="flex items-start gap-2 px-3 py-2 text-xs text-text-secondary leading-relaxed">
                    <Info className="h-4 w-4 mt-0.5 shrink-0 text-accent" />
                    <span>{t('flowerWorkbench.probDisclaimer')}</span>
                  </div>

                  {/* 浇水加成选择 + 单次基础成功率参考滑块 */}
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-text-secondary">
                          {t('flowerWorkbench.friendWater')}
                        </span>
                        <span className="font-semibold text-text-primary tabular-nums">
                          +{getWaterBonusPct('guest', guestWaterCount)}%
                        </span>
                      </div>
                      <div className="grid grid-cols-5 gap-1">
                        {[0, 1, 2, 3, 4].map((n) => (
                          <button
                            key={n}
                            type="button"
                            onClick={() => updatePlan({ guestWaterCount: n })}
                            className={clsx(
                              'rounded-lg border py-1 text-xs font-semibold tabular-nums transition-colors',
                              guestWaterCount === n
                                ? handbookSelected
                                : 'border-border bg-bg-secondary text-text-secondary hover:bg-bg-hover',
                            )}
                          >
                            {n === 0 ? '0' : t('flowerWorkbench.waterCount', { count: n })}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-text-secondary">
                          {t('flowerWorkbench.npcWater')}
                        </span>
                        <span className="font-semibold text-text-primary tabular-nums">
                          +{getWaterBonusPct('npc', npcWaterCount)}%
                        </span>
                      </div>
                      <div className="grid grid-cols-5 gap-1">
                        {[0, 1, 2, 3, 4].map((n) => (
                          <button
                            key={n}
                            type="button"
                            onClick={() => updatePlan({ npcWaterCount: n })}
                            className={clsx(
                              'rounded-lg border py-1 text-xs font-semibold tabular-nums transition-colors',
                              npcWaterCount === n
                                ? handbookSelected
                                : 'border-border bg-bg-secondary text-text-secondary hover:bg-bg-hover',
                            )}
                          >
                            {n === 0 ? '0' : t('flowerWorkbench.waterCount', { count: n })}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-text-secondary">
                        {t('flowerWorkbench.baseRateLabel')}
                      </span>
                      <span className="font-mono font-semibold text-text-primary tabular-nums">
                        {baseRatePct}%
                      </span>
                    </div>
                    <Slider
                      label={t('flowerWorkbench.baseRateLabel')}
                      min={2}
                      max={25}
                      step={1}
                      percent
                      value={baseRatePct}
                      onChange={next => updatePlan({ baseRatePct: next })}
                      className="w-full"
                    />
                  </div>

                  {/* 期望 / 不空军率 / 撞格损耗 */}
                  <div className="grid grid-cols-3 gap-2.5">
                    <div className="px-3 py-2.5">
                      <p className="text-caption font-medium text-text-secondary">
                        {t('flowerWorkbench.expectedDailyYield')}
                      </p>
                      <p className="mt-0.5 text-lg font-bold text-text-primary tabular-nums">
                        {t('flowerWorkbench.expectedUnit', {
                          value: yieldEstimate.expectedTargetYield.toFixed(2),
                        })}
                      </p>
                    </div>
                    <div className="px-3 py-2.5">
                      <p className="text-caption font-medium text-text-secondary">
                        {t('flowerWorkbench.atLeastOneProb')}
                      </p>
                      <p className="mt-0.5 text-lg font-bold text-text-primary tabular-nums">
                        {(yieldEstimate.atLeastOneProb * 100).toFixed(1)}%
                      </p>
                    </div>
                    <div className="px-3 py-2.5">
                      <p className="text-caption font-medium text-text-secondary">
                        {t('flowerWorkbench.collisionLossLabel')}
                      </p>
                      <p
                        className={clsx(
                          'mt-0.5 w-fit rounded px-1 text-lg font-bold tabular-nums text-text-primary',
                          yieldEstimate.collisionLoss >= 0.15 && 'bg-warning/15',
                        )}
                      >
                        {t('flowerWorkbench.collisionLossValue', {
                          value: yieldEstimate.collisionLoss.toFixed(2),
                        })}
                      </p>
                    </div>
                  </div>

                  {/* 多目标各花色预计日产细分（多色混种模式下展示） */}
                  {yieldEstimate.perTargetYields.length > 1 && (
                    <div className="space-y-1.5">
                      <p className="text-xs font-semibold text-text-secondary">
                        {t('flowerWorkbench.perTargetYieldTitle')}
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {yieldEstimate.perTargetYields.map((item) => (
                          <div
                            key={flowerKey(item.family, item.color)}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-accent/35 bg-accent/8 px-2.5 py-1 text-xs"
                          >
                            <ColorChip family={item.family} color={item.color} size="sm" />
                            <span className="font-mono font-bold text-text-primary tabular-nums">
                              {t('flowerWorkbench.expectedUnit', {
                                value: item.expectedYield.toFixed(2),
                              })}
                            </span>
                            <span className="text-caption text-text-secondary tabular-nums">
                              ({t('flowerWorkbench.judgmentsCount', { count: item.judgments })})
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* 概率分布柱状图 */}
                  <div className="space-y-2 pt-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs font-semibold text-text-secondary">
                        {t('flowerWorkbench.distributionChartTitle')}
                      </p>
                      <span
                        className="rounded-md bg-bg-tertiary px-2 py-0.5 text-micro font-medium text-text-secondary tabular-nums"
                        data-mp-tooltip={
                          yieldEstimate.estimationMethod === 'exact'
                            ? t('flowerWorkbench.estimationMethodExactHint')
                            : t('flowerWorkbench.estimationMethodSampledHint', {
                                count: yieldEstimate.sampleCount ?? 4096,
                              })
                        }
                      >
                        {yieldEstimate.estimationMethod === 'exact'
                          ? t('flowerWorkbench.estimationMethodExact')
                          : t('flowerWorkbench.estimationMethodSampled', {
                              count: yieldEstimate.sampleCount ?? 4096,
                            })}
                      </span>
                    </div>
                    <div className="space-y-1.5">
                      {yieldEstimate.distribution.map((bin) => {
                        const pct = Math.max(0, Math.min(100, bin.prob * 100));
                        return (
                          <div key={bin.label} className="flex items-center gap-2.5 text-xs">
                            <span className="w-12 shrink-0 text-right font-medium text-text-secondary tabular-nums">
                              {t('flowerWorkbench.distributionBinLabel', { label: bin.label })}
                            </span>
                            <div className="h-3.5 flex-1 overflow-hidden rounded-md bg-bg-tertiary">
                              <div
                                className={clsx(
                                  'h-full rounded-md transition-all duration-200',
                                  bin.count === 0 ? 'bg-text-muted/45' : 'bg-accent',
                                )}
                                style={{ width: `${Math.max(pct > 0.2 ? 1.5 : 0, pct)}%` }}
                              />
                            </div>
                            <span className="w-12 shrink-0 font-mono font-semibold text-text-primary tabular-nums">
                              {pct.toFixed(1)}%
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* 可触发杂交产出明细 */}
                {evaluation.outcomeCounts.length > 0 && (
                  <div className="mp-surface p-4 space-y-3">
                    <h3 className="text-sm font-semibold text-text-primary">
                      {t('flowerWorkbench.outcomesTitle')}
                    </h3>
                    <div className="flex flex-wrap gap-2">
                      {evaluation.outcomeCounts.map((item) => (
                        <div
                          key={flowerKey(item.family, item.color)}
                          className={clsx(
                            'inline-flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs',
                            item.isTarget
                              ? 'border-accent/45 bg-accent/10'
                              : 'border-warning/40 bg-warning/10',
                          )}
                        >
                          <ColorChip family={item.family} color={item.color} size="sm" showFamily />
                          <span
                            className={clsx(
                              'rounded px-1.5 py-0.5 text-micro font-semibold',
                              item.isTarget
                                ? handbookSelected
                                : 'bg-warning/20 text-text-primary',
                            )}
                          >
                            {item.isTarget
                              ? t('flowerWorkbench.targetTag')
                              : t('flowerWorkbench.byproductTag')}
                          </span>
                          <span className="font-mono font-bold text-text-primary tabular-nums">
                            {t('flowerWorkbench.judgmentsCount', { count: item.judgments })}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                <fieldset className="min-w-0 space-y-3" disabled={deferredYieldInput !== yieldInput || computing}><FlowerInsights
                  input={deferredYieldInput} estimate={yieldEstimate} available={available}
                  restore={g => {
                    if (!validSnapshot(g)) return false;
                    const normalized = padSnapshotForManualLayout(g);
                    if (Math.max(normalized.rows, normalized.cols) > CUSTOM_GARDEN_MAX_SIZE ||
                      Math.min(normalized.rows, normalized.cols) < CUSTOM_GARDEN_MIN_SIZE) return false;
                    const candidate = trialRecipe(normalized.trialRoute);
                    if (normalized.trialRoute && (!candidate || normalized.family !== candidate.family || normalized.targets.length !== 1 ||
                      normalized.targets[0] !== candidate.result)) return false;
                    const catalog = candidate ? [candidate] : getFamilyRecipes(normalized.family);
                    const selected = selectedFlowerRecipes(catalog, normalized.targets);
                    if (selected.length !== normalized.targets.length || getMultiRecipeTopology(selected).kind === 'disconnected') return false;
                    setPlan(prev => ({
                      ...switchFlowerFamily(prev, normalized.family), customRows: normalized.rows, customCols: normalized.cols,
                      boundaryMode: normalized.boundaryMode, spaceMode: 'custom', customObstacles: normalized.obstacles,
                      trialRoute: candidate?.id, activeTargets: normalized.targets,
                      brushColor: selected[0].parentA, customTool: 'plant', colorCounts: {},
                      manualCells: normalized.cells.map((color, i) => color && !normalized.obstacles[i] ? { family: normalized.family, color } : null),
                    }));
                    return true;
                  }} /></fieldset>
              </div>

              {/* 右侧：配方选择 + 数量滑块与求解约束 + 手动画笔 */}
              <div className="lg:col-span-5 space-y-4">
                {/* 1. 目标配方选择 */}
                <div className="mp-surface p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Wand2 className="h-4 w-4 text-accent" />
                      <h3 className="text-sm font-semibold text-text-primary">
                        {t('flowerWorkbench.targetRecipeTitle')}
                      </h3>
                    </div>
                    <SelectDropdown
                      ariaLabel={t('flowerWorkbench.targetRecipeTitle')}
                      value={simFamily}
                      onChange={(val) => setPlan(prev => switchFlowerFamily(prev, val as FlowerFamilyId))}
                      align="end"
                      minMenuWidth={140}
                      className="min-w-[116px]"
                      triggerClassName="!h-7 !rounded-lg !border-border !bg-bg-secondary !px-2.5 !py-0 !text-xs !font-semibold !text-text-primary"
                      options={FLOWER_FAMILIES.map((f) => ({
                        value: f.id,
                        label: getFamilyName(f.id),
                      }))}
                    />
                  </div>

                  {!trial && familySupportsMultiRecipe && (
                    <div className="flex flex-wrap items-center justify-between gap-2 text-caption">
                      {isMultiRecipe ? (
                        <>
                          <span className="inline-flex items-center gap-1 rounded-lg bg-accent/12 px-2 py-0.5 font-semibold text-text-primary">
                            {multiTopology.kind === 'star'
                              ? t('flowerWorkbench.multiRecipeBadgeStar', {
                                  colors: parentColors.length,
                                })
                              : t('flowerWorkbench.multiRecipeBadgeChain', {
                                  colors: parentColors.length,
                                })}
                          </span>
                          <button
                            type="button"
                            onClick={() => chooseRecipe(activeRecipe)}
                            className="font-medium text-accent hover:underline"
                          >
                            {t('flowerWorkbench.multiRecipeReset')}
                          </button>
                        </>
                      ) : (
                        <span className="text-text-secondary">
                          {t('flowerWorkbench.multiRecipeHint')}
                        </span>
                      )}
                    </div>
                  )}

                  {activeRecipes.map(recipe => <RouteDetails key={recipe.id} recipe={recipe} stock={available} />)}
                  <FlowerStock family={simFamily} ledger={ledger} stock={inventory}
                    required={requirements(displayCells, displayObstacles)}
                    edit={(notes, stock) => changeInventory(stock, false, notes)} />
                  {ledgerFailed && <p role="alert">{l('stock_notes_could_not_be_saved')}</p>}
                  {TRIAL_RECIPES.some(r => r.family === simFamily) && <div className="flex flex-wrap gap-2">
                    {flowerRoutes(simFamily).filter(r => TRIAL_RECIPES.some(c => c.family === r.family && c.result === r.result)).map(r =>
                      <button type="button" key={r.id} className="mp-btn mp-btn-sm"
                        aria-pressed={r.id === activeRecipe?.id} onClick={() => chooseRecipe(r, true)}>
                        {getColorName(simFamily, r.parentA)} + {getColorName(simFamily, r.parentB)} → {getColorName(simFamily, r.result)}
                        {!!trialRecipe(r.id) && ' · ' + t('flowerWorkbench.trialOnly')}
                      </button>)}
                  </div>}
                  <FlowerBreedingChart
                    family={simFamily}
                    activeRecipes={activeRecipes}
                    onSelectRecipe={handleSelectSimRecipe}
                    onToggleMultiRecipe={trial ? undefined : handleToggleMultiRecipe}
                  />

                  {isMultiRecipe && (
                    <section className="space-y-2 border-t border-border/70 pt-3 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h4 className="font-semibold text-text-primary">{t('flowerWorkbench.targetPriority')}</h4>
                        <div className="inline-flex flex-wrap rounded-lg border border-border bg-bg-secondary p-0.5">
                          {(['balanced', 'quality', 'custom'] as const).map(mode => (
                            <button
                              key={mode}
                              type="button"
                              aria-pressed={priorityMode === mode}
                              onClick={() => updatePlan({ priorityMode: mode })}
                              className={clsx(
                                'rounded-md px-2.5 py-1 font-semibold transition-colors',
                                priorityMode === mode ? handbookSelected : 'text-text-secondary hover:text-text-primary',
                              )}
                            >
                              {t(`flowerWorkbench.priority.${mode}`)}
                            </button>
                          ))}
                        </div>
                      </div>
                      <ol className="space-y-1">
                        {priority.ordered.map((color, index) => {
                          const quality = getFlowerDetails(simFamily, color)?.quality ?? 'common';
                          const count = evaluation.outcomeCounts.find(o => o.isTarget && o.color === color)?.judgments ?? 0;
                          return (
                            <li key={color} className="flex flex-wrap items-center gap-2 rounded-lg bg-bg-secondary/75 px-2 py-1">
                              {priorityMode === 'custom' && (
                                <span className="w-4 text-center font-mono font-semibold text-text-secondary">{index + 1}</span>
                              )}
                              <ColorChip family={simFamily} color={color} size="sm" />
                              <span className={clsx('mp-pill', qualityTone(quality))}>{t(`handbook.labels.${quality}`)}</span>
                              <span className="ml-auto font-medium tabular-nums text-text-primary">
                                {t('flowerWorkbench.judgmentsCount', { count })}
                              </span>
                              {priorityMode === 'custom' && (
                                <div className="flex gap-1">
                                  {([-1, 1] as const).map(offset => {
                                    const Icon = offset < 0 ? ArrowUp : ArrowDown;
                                    const action = offset < 0 ? t('contextMenu.moveUp') : t('contextMenu.moveDown');
                                    return (
                                      <button
                                        type="button"
                                        key={offset}
                                        data-mp-tooltip={action}
                                        aria-label={`${action} ${getColorName(simFamily, color)}`}
                                        disabled={index + offset < 0 || index + offset >= priority.ordered.length}
                                        onClick={() => moveTarget(index, offset)}
                                        className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-border bg-bg-primary text-text-primary enabled:hover:border-accent enabled:hover:text-accent disabled:opacity-30"
                                      >
                                        <Icon className="h-3.5 w-3.5" />
                                      </button>
                                    );
                                  })}
                                </div>
                              )}
                            </li>
                          );
                        })}
                      </ol>
                      <p className="text-caption leading-relaxed text-text-secondary">
                        {isManualOverride ? t('flowerWorkbench.priority.manualHint')
                          : t(`flowerWorkbench.priority.${priorityMode}Hint`)}
                      </p>
                    </section>
                  )}
                </div>

                {/* 2. 数量与求解约束（滑块实时求解） */}
                {activeRecipe && (
                  <div className="mp-surface p-4 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <SlidersHorizontal className="h-4 w-4 text-accent" />
                        <h3 className="text-sm font-semibold text-text-primary">
                          {t('flowerWorkbench.quantityConstraintTitle')}
                        </h3>
                      </div>

                      {effectiveQuantityMode !== 'unlimited' && (
                        <label
                          className="inline-flex items-center gap-1.5 text-xs text-text-secondary"
                          data-mp-tooltip={t('flowerWorkbench.quantityLimitHint', {
                            min: MIN_MAX_FLOWER_COUNT,
                            max: MAX_MAX_FLOWER_COUNT,
                          })}
                        >
                          <span className="font-medium">
                            {t('flowerWorkbench.quantityLimitLabel')}
                          </span>
                          <input
                            type="number"
                            min={MIN_MAX_FLOWER_COUNT}
                            max={MAX_MAX_FLOWER_COUNT}
                            step={1}
                            value={maxCountDraft}
                            onChange={(e) => {
                              const raw = e.target.value;
                              setMaxCountDraft(raw);
                              const parsed = Number.parseInt(raw, 10);
                              if (
                                Number.isFinite(parsed) &&
                                parsed >= MIN_MAX_FLOWER_COUNT &&
                                parsed <= MAX_MAX_FLOWER_COUNT
                              ) {
                                setMaxFlowerCount(parsed);
                              }
                            }}
                            onBlur={() => commitMaxFlowerCount(maxCountDraft)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                commitMaxFlowerCount(maxCountDraft);
                                e.currentTarget.blur();
                              }
                            }}
                            className="w-16 rounded-lg border border-border bg-bg-secondary px-2 py-0.5 text-right font-mono text-xs font-semibold text-text-primary tabular-nums mp-field"
                          />
                          {t('flowerWorkbench.unitPlantShort') && (
                            <span>{t('flowerWorkbench.unitPlantShort')}</span>
                          )}
                        </label>
                      )}
                    </div>

                    {/* 数量约束模式切换 */}
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        aria-pressed={effectiveQuantityMode === 'fixed_pair'}
                        onClick={() => reSolve({ quantityMode: 'fixed_pair' })}
                        className={clsx(
                          'rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors',
                          effectiveQuantityMode === 'fixed_pair'
                            ? handbookSelected
                            : 'border-border bg-bg-secondary text-text-secondary hover:text-text-primary',
                        )}
                      >
                        {t('flowerWorkbench.qtyModeFixedPair')}
                      </button>

                      {!isSelfCross && (
                        <button
                          type="button"
                          onClick={() => reSolve({ quantityMode: 'auto_split' })}
                          className={clsx(
                            'rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors',
                            effectiveQuantityMode === 'auto_split'
                              ? handbookSelected
                              : 'border-border bg-bg-secondary text-text-secondary hover:text-text-primary',
                          )}
                        >
                          {t('flowerWorkbench.qtyModeAutoSplit')}
                        </button>
                      )}

                      {spaceMode === 'custom' && (
                        <button
                          type="button"
                          onClick={() => reSolve({ quantityMode: 'unlimited' })}
                          className={clsx(
                            'rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors',
                            effectiveQuantityMode === 'unlimited'
                              ? handbookSelected
                              : 'border-border bg-bg-secondary text-text-secondary hover:text-text-primary',
                          )}
                        >
                          {t('flowerWorkbench.qtyModeUnlimited')}
                        </button>
                      )}
                    </div>

                    {effectiveQuantityMode === 'fixed_pair' && inputs.cappedStock.size > 0 && (
                      <p className="text-xs text-text-secondary" role="status">
                        {t('flowerWorkbench.cappedStockHint', {
                          stock: Array.from(inputs.cappedStock, ([color, n]) => `${getColorName(simFamily, color)} ×${n}`).join(' / '),
                          limit: maxFlowerCount,
                        })}
                      </p>
                    )}
                    {missingRecipes.length > 0 && !isManualOverride && (
                      <p className="text-xs text-text-secondary" role="status">
                        {t('flowerWorkbench.missingParents', {
                          targets: missingRecipes.map(r => getColorName(simFamily, r.result)).join(' / '),
                        })}
                      </p>
                    )}
                    {effectiveQuantityMode === 'unlimited' ? (
                      <p className="px-3 py-2.5 text-xs text-text-secondary">
                        {t('flowerWorkbench.unlimitedCustomHint')}
                      </p>
                    ) : effectiveQuantityMode === 'auto_split' && !isSelfCross ? (
                      <div className="space-y-3">
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-semibold text-text-primary">
                              {t('flowerWorkbench.totalCountLabel')}
                            </span>
                            <div className="inline-flex items-center gap-1">
                              <QuantityNumberInput
                                value={effTotalCount}
                                min={minTotalForAutoSplit}
                                max={maxFlowerCount}
                                ariaLabel={t('flowerWorkbench.totalCountLabel')}
                                onCommit={(next) => reSolve({ totalCount: next })}
                              />
                              {t('flowerWorkbench.unitPlantShort') && (
                                <span className="font-medium text-text-secondary">
                                  {t('flowerWorkbench.unitPlantShort')}
                                </span>
                              )}
                            </div>
                          </div>
                          <Slider
                            label={t('flowerWorkbench.totalCountLabel')}
                            min={minTotalForAutoSplit}
                            max={maxFlowerCount}
                            step={1}
                            value={effTotalCount}
                            onChange={next => reSolve({ totalCount: next })}
                            className="w-full"
                          />
                        </div>
                        {!computing && solvedLayout.bestSplitByColor && (
                          <div className="rounded-xl border border-accent/35 bg-accent/10 px-3 py-2 text-xs font-semibold text-text-primary">
                            {parentColors.length === 2
                              ? t('flowerWorkbench.recommendedSplit', {
                                  nameA: getColorName(activeRecipe.family, parentColors[0]),
                                  countA: solvedLayout.bestSplitByColor[parentColors[0]] ?? 0,
                                  nameB: getColorName(activeRecipe.family, parentColors[1]),
                                  countB: solvedLayout.bestSplitByColor[parentColors[1]] ?? 0,
                                })
                              : t('flowerWorkbench.recommendedSplitMulti', {
                                  items: parentColors
                                    .map((c) => {
                                      const count = solvedLayout.bestSplitByColor?.[c] ?? 0;
                                      const unit = t('flowerWorkbench.unitPlantShort');
                                      return unit
                                        ? `${getColorName(activeRecipe.family, c)} ${count} ${unit}`
                                        : `${count} ${getColorName(activeRecipe.family, c)}`;
                                    })
                                    .join(' + '),
                                })}
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {parentColors.map((color) => {
                          const curVal = inputs.displayCounts[color] ?? 0;
                          const label = t('flowerWorkbench.parentCountLabel', {
                            name: getColorName(activeRecipe.family, color),
                          });
                          const isHub = isMultiRecipe && multiTopology.hubColor === color;
                          return (
                            <div key={color} className="space-y-1.5">
                              <div className="flex items-center justify-between gap-2 text-xs">
                                <span className="inline-flex items-center gap-1.5 font-semibold text-text-primary">
                                  <ColorChip
                                    family={activeRecipe.family}
                                    color={color}
                                    size="sm"
                                  />
                                  {label}
                                  {isHub && (
                                    <span className="rounded bg-accent/15 px-1.5 py-0.5 text-micro font-semibold text-accent">
                                      {t('flowerWorkbench.hubParentTag')}
                                    </span>
                                  )}
                                </span>
                                <div className="inline-flex items-center gap-1">
                                  <QuantityNumberInput
                                    value={curVal}
                                    min={0}
                                    max={maxFlowerCount}
                                    ariaLabel={label}
                                    onCommit={(next) => setParentColorCount(color, next)}
                                  />
                                  {t('flowerWorkbench.unitPlantShort') && (
                                    <span className="font-medium text-text-secondary">
                                      {t('flowerWorkbench.unitPlantShort')}
                                    </span>
                                  )}
                                </div>
                              </div>
                              <Slider
                                min={0}
                                max={maxFlowerCount}
                                step={1}
                                value={curVal}
                                label={label}
                                onChange={next => setParentColorCount(color, next)}
                                className="w-full"
                              />
                            </div>
                          );
                        })}
                        {exceedsStockLimit && (
                          <p role="status" className="text-xs text-text-secondary">
                            {t('flowerWorkbench.stockLimitHint', { max: MAX_FLOWER_STOCK })}
                          </p>
                        )}
                        <div className="flex flex-wrap items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              handleSelectFamily(simFamily);
                              openTab('recipes');
                            }}
                            className="me-auto inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline"
                          >
                            {t('flowerWorkbench.editInventory')}
                            <ArrowRight className="h-3.5 w-3.5" />
                          </button>
                          {/* 改过任何亲本的试算数量就能还原，包括只改了商店花（它不写回手头数量，pending 里没有） */}
                          {Object.keys(inputs.editedCounts).length > 0 && (
                            <button
                              type="button"
                              onClick={() => reSolve({ colorCounts: {} })}
                              className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium text-text-secondary hover:bg-bg-hover hover:text-text-primary"
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                              {t('flowerWorkbench.restoreInventory')}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={saveParentCounts}
                            disabled={!pending}
                            className="mp-btn mp-btn-sm mp-btn-primary"
                          >
                            <Save className="h-3.5 w-3.5" />
                            {t('flowerWorkbench.saveInventory')}
                          </button>
                        </div>
                      </div>
                    )}

                    {/* 优化目标与严格防串色 */}
                    <div className="space-y-2.5 pt-2 border-t border-border/60">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-medium text-text-secondary">
                          {t('flowerWorkbench.objectiveLabel')}
                        </span>
                        <div className="inline-flex rounded-lg border border-border bg-bg-secondary p-0.5">
                          <button
                            type="button"
                            onClick={() => reSolve({ objective: 'max_judgments' })}
                            className={clsx(
                              'rounded-md px-2.5 py-1 font-semibold transition-colors',
                              objective === 'max_judgments'
                                ? handbookSelected
                                : 'text-text-secondary hover:text-text-primary',
                            )}
                          >
                            {t('flowerWorkbench.objectiveJudgments')}
                          </button>
                          <button
                            type="button"
                            onClick={() => reSolve({ objective: 'max_expected' })}
                            className={clsx(
                              'rounded-md px-2.5 py-1 font-semibold transition-colors',
                              objective === 'max_expected'
                                ? handbookSelected
                                : 'text-text-secondary hover:text-text-primary',
                            )}
                          >
                            {t('flowerWorkbench.objectiveExpected')}
                          </button>
                        </div>
                      </div>

                      <FlowerOptimizationSettings solver={solver} />

                      {!isSelfCross && (
                        <label className="flex items-center gap-2 text-xs font-medium text-text-primary cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={strictNoByproduct}
                            onChange={(e) => reSolve({ strictNoByproduct: e.target.checked })}
                            className="h-3.5 w-3.5 rounded"
                          />
                          <span>{t('flowerWorkbench.strictNoByproductLabel')}</span>
                        </label>
                      )}

                      {byproductRiskColors.length > 0 && (
                        <div className="flex items-start gap-2 rounded-xl border border-warning/35 bg-warning/10 p-2.5 text-xs text-text-primary leading-relaxed">
                          <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                          <span>
                            {t('flowerWorkbench.byproductRiskNotice', {
                              colors: byproductRiskColors
                                .map((c) => getColorName(activeRecipe.family, c))
                                .join(' / '),
                            })}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* 3. 手动微调画笔（自由圈定地形模式下展示） */}
                {spaceMode === 'custom' && (
                  <div className="mp-surface p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold text-text-primary">
                        {t('flowerWorkbench.brushSectionTitle')}
                      </h3>
                      <span className="text-xs text-text-secondary">
                        {getFamilyName(simFamily)}
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => updatePlan({ customTool: 'plant', brushColor: null })}
                        className={clsx(
                          'inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition-colors',
                          customTool === 'plant' && brushColor === null
                            ? handbookSelected
                            : 'border-border bg-bg-secondary text-text-secondary hover:bg-bg-hover hover:text-text-primary',
                        )}
                      >
                        <Eraser className="h-3.5 w-3.5" />
                        {t('flowerWorkbench.eraser')}
                      </button>
                      {simTiers.map(({ color }) => (
                        <button
                          key={color}
                          type="button"
                          onClick={() => updatePlan({ customTool: 'plant', brushColor: color })}
                          className={clsx(
                            'rounded-full border-2 p-0.5 transition-all',
                            customTool === 'plant' && brushColor === color
                              ? 'border-transparent bg-[var(--mp-selected-bg)] scale-110'
                              : 'border-transparent hover:border-border',
                          )}
                        >
                          <ColorChip family={simFamily} color={color} size="sm" />
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {evaluation.blockedCount > 0 && (
                  <div className="flex items-start gap-2 rounded-xl border border-error/35 bg-error/10 p-3 text-xs text-text-primary leading-relaxed">
                    <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
                    <span>
                      {t('flowerWorkbench.blockedWarning', { count: evaluation.blockedCount })}
                    </span>
                  </div>
                )}
              </div>
            </div>
          )}

          </>}
      </div>
      {isPage && detail && (
        <DialogFrame
          open
          onClose={() => setDetail(null)}
          title={getFlowerDisplayName(detail.family, detail.color)}
          width={780}
          closeLabel={t('common.close')}
          bodyClassName="space-y-4"
        >
          <FlowerHandbookDetail
            renderHairDye={dye.renderHairDye}
            family={detail.family}
            color={detail.color}
            owned={owned.has(flowerKey(detail.family, detail.color))}
            onToggle={() => toggleOwned(detail.family, detail.color)}
            onFlower={color => setDetail({ family: detail.family, color })}
            onSimulate={handleSimulateRecipe}
            onNeighbor={onJumpToNeighbor}
            onStarsea={onJumpToStarsea}
          />
          <HandbookSection title={t('flowerWorkbench.breedingTreeTitle')}>
            <BreedingTreeView
              node={buildBreedingTree(detail.family, detail.color)}
              owned={owned}
              onSimulateRecipe={handleSimulateRecipe}
            />
          </HandbookSection>
        </DialogFrame>
      )}
    </>
  );

  if (isPage) {
    return (
      <PageFrame scrollKey={tab}>
        {workbenchContent}
      </PageFrame>
    );
  }

  return (
    <WorkbenchModalShell
      title={t('flowerWorkbench.title')}
      onClose={onClose}
      dialogRef={dialog}
    >
      {workbenchContent}
    </WorkbenchModalShell>
  );
}
