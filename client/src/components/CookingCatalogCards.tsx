import { type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import clsx from 'clsx';
import type { TFunction } from 'i18next';
import { GAME_ICONS } from '@/assets/gameIcons';
import { HandbookItemIcon } from './handbook/HandbookItemIcon';
import {
  getApplianceLabel,
  getCategoryLabel,
  getQualityLabel,
  getRecipeBuffLabel,
  getRecipeName,
  getRecipeTagLabel,
  getSlotLabel,
  type CookingApplianceId,
  type CuisineRecipe,
  type IngredientSlot,
} from '@/utils/cuisineRecipes';

const APPLIANCE_ICON_MAP: Partial<Record<CookingApplianceId, string>> = {
  pot: GAME_ICONS.appliancePot,
  oven: GAME_ICONS.applianceOven,
  juicer: GAME_ICONS.applianceJuicer,
};

function getZeroSlotHint(recipe: CuisineRecipe, t: TFunction): string {
  if (recipe.category === 'miracle' && recipe.tags.length > 0) {
    return t('cookingWorkbench.miracleEmptyHint', {
      tag: getRecipeTagLabel(recipe.tags[0]),
    });
  }
  if (recipe.category === 'mysterious') {
    return t('cookingWorkbench.mysteriousEmptyHint');
  }
  return t('cookingWorkbench.noFixedIngredients');
}

function CookingApplianceCell({
  appliance,
  size = 'card',
}: {
  appliance: CookingApplianceId;
  size?: 'card' | 'list';
}) {
  const { t } = useTranslation();
  const iconSrc = APPLIANCE_ICON_MAP[appliance];
  const label =
    appliance === 'any'
      ? t('cookingWorkbench.applianceAnyCard')
      : getApplianceLabel(appliance);

  const iconClass =
    size === 'card'
      ? appliance === 'oven'
        ? 'w-[28px] h-[28px] -mx-[2px] -translate-y-[1px]'
        : appliance === 'pot'
          ? 'w-[26px] h-[26px] -ml-[1px]'
          : 'w-[23px] h-[23px] -mx-[3px] translate-y-[0.5px]'
      : appliance === 'oven'
        ? 'w-[27px] h-[27px] -mx-[2px] -translate-y-[1px]'
        : appliance === 'pot'
          ? 'w-[25px] h-[25px] -ml-[1px]'
          : 'w-[22px] h-[22px] -mx-[3px] translate-y-[0.5px]';

  return (
    <span
      className={clsx(
        'inline-flex items-center justify-start gap-1 min-h-[24px] max-w-full text-body leading-4 [overflow-wrap:anywhere]',
        iconSrc ? 'font-semibold text-text-secondary' : 'font-medium text-text-muted',
      )}
    >
      {iconSrc && (
        <img
          src={iconSrc}
          alt=""
          aria-hidden="true"
          className={clsx('object-contain block shrink-0', iconClass)}
        />
      )}
      <span>{label}</span>
    </span>
  );
}

function StaticIngredientChips({
  recipe,
  onOpen,
}: {
  recipe: CuisineRecipe;
  onOpen: () => void;
}) {
  const { t } = useTranslation();
  if (recipe.ingredients.length === 0) {
    return (
      <span className="inline-flex items-center min-h-[24px] text-caption text-text-muted">
        {getZeroSlotHint(recipe, t)}
      </span>
    );
  }
  return (
    <>
      {recipe.ingredients.map((slot: IngredientSlot, idx: number) => {
        const slotText = getSlotLabel(slot);
        const isRare = slot.quality !== 'normal';
        const title = isRare
          ? t('cookingWorkbench.slotQualityTitle', {
              slot: slotText,
              quality: getQualityLabel(slot.quality),
            })
          : undefined;
        return (
          <span
            key={`${recipe.id}-slot-${idx}`}
            data-mp-tooltip={title}
            onClick={isRare ? onOpen : undefined}
            className={clsx(
              'mp-cook-ing-chip',
              isRare && 'relative z-10 cursor-pointer',
              slot.quality === 'gold' && 'is-gold',
              slot.quality === 'purple' && 'is-purple',
            )}
          >
            {slotText}
          </span>
        );
      })}
    </>
  );
}

function CatalogBuffBadge({ recipe }: { recipe: CuisineRecipe }) {
  const { t } = useTranslation();
  if (recipe.buffFamily === 'none') {
    return (
      <span className="inline-flex items-center min-h-[24px] px-2 rounded-xs bg-bg-panel text-caption font-medium leading-tight text-text-secondary">
        {t('cookingWorkbench.pureStamina')}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center h-[24px] px-2 rounded-xs bg-[var(--mp-accent-soft)] text-accent text-caption font-semibold leading-none whitespace-nowrap max-w-full truncate">
      {getRecipeBuffLabel(recipe)}
    </span>
  );
}

function StaminaReadout({
  stamina,
  className,
}: {
  stamina: number | null;
  className?: string;
}) {
  const { t } = useTranslation();
  if (stamina === null) {
    return (
      <span className={clsx('text-caption text-text-muted whitespace-nowrap', className)}>
        {t('cookingWorkbench.staminaTbd')}
      </span>
    );
  }
  return (
    <div className={clsx('inline-flex items-center gap-1 whitespace-nowrap tabular-nums', className)}>
      <span className="text-body font-semibold leading-none text-text-secondary">
        {t('cookingWorkbench.staminaShort')}
      </span>
      <span className="inline-flex items-center text-reading font-bold leading-none text-text-primary tracking-[-0.02em]">
        <span className="text-body font-bold leading-none mr-[0.5px] -translate-y-[0.5px]">+</span>
        <span>{stamina}</span>
      </span>
    </div>
  );
}

interface CatalogCardProps {
  recipe: CuisineRecipe;
  onOpen: () => void;
  /** 当前账号下还没解锁：菜品图标变灰 */
  locked?: boolean;
  /** 当前账号下的菜谱状态（解锁、熟练度），可点击修改 */
  statusSlot?: ReactNode;
  /** 网格卡片右下角的按钮（如「+自动探索」） */
  actionSlot?: ReactNode;
}

/** 未解锁的菜图标是灰的，和其他图鉴里还没收集的图标一个样子；只表示状态，不能点 */
const LOCKED_ICON = 'grayscale opacity-40';

/** Artideck 定稿网格卡 */
export function CookingCatalogGridCard({
  recipe,
  onOpen,
  locked = false,
  statusSlot,
  actionSlot,
}: CatalogCardProps) {
  const displayName = getRecipeName(recipe);

  return (
    <article
      data-cooking-card={recipe.id}
      className="relative [container-type:inline-size] w-full min-w-0 mp-surface py-[14px] px-[clamp(14px,5cqi,18px)] flex flex-col gap-3 transition-colors hover:border-border-strong text-text-primary"
    >
      {/* Header: 72×72 品质图框 + 固定 3 行头部 */}
      <div className="flex items-start gap-[clamp(16px,5.5cqi,20px)] min-w-0">
        <div
          className={clsx(
            'w-[72px] h-[72px] rounded-panel p-1 inline-flex items-center justify-center shrink-0 overflow-hidden',
            `mp-cook-thumb-${recipe.quality}`,
          )}
        >
          <HandbookItemIcon
            name={recipe.name}
            size={64}
            className={clsx('!bg-transparent !p-0 !rounded-none', locked && LOCKED_ICON)}
          />
        </div>

        <div className="flex-1 min-w-0 min-h-[72px] pt-[1px] flex flex-col gap-[5px]">
          <button
            type="button"
            onClick={onOpen}
            className="text-left pr-[14px] text-heading font-bold text-text-primary truncate hover:underline after:absolute after:inset-0 after:rounded-panel"
          >
            {displayName}
          </button>

          {/* Row 2: 菜系… → 分类（品质看图框底色，不再重复文字） */}
          <div className="flex items-center flex-wrap gap-1">
            {recipe.tags.map((tag) => (
              <span key={tag} className="mp-cook-tag">
                {getRecipeTagLabel(tag)}
              </span>
            ))}
            <span className="mp-cook-tag">{getCategoryLabel(recipe.category)}</span>
          </div>

          {/* Row 3: 状态（无值仍占位保齐高度）；解锁条件在详情里 */}
          <div className="flex items-center gap-1 min-h-[18px] whitespace-nowrap overflow-hidden">
            {statusSlot}
          </div>
        </div>
      </div>

      {/* Keep both rows aligned when a localized label exceeds the thumbnail width. */}
      <div className="grid grid-cols-[minmax(80px,max-content)_minmax(0,1fr)] items-start gap-y-3 gap-x-2">
        <CookingApplianceCell appliance={recipe.appliance} size="card" />
        <div className="flex min-w-0 flex-wrap items-center gap-[5px]">
          <StaticIngredientChips recipe={recipe} onOpen={onOpen} />
        </div>
        <StaminaReadout stamina={recipe.stamina} className="h-[24px]" />
        <div className="flex min-w-0 items-center gap-2">
          <CatalogBuffBadge recipe={recipe} />
          {actionSlot && <span className="ml-auto shrink-0">{actionSlot}</span>}
        </div>
      </div>

    </article>
  );
}

/** 单 DOM 容器响应式列表行：通过 @container cooklist 在 L1(≥940) / L2(480–939) / 手机(<480) 间零重复节点切换 */
function CookingCatalogListRow({
  recipe,
  onOpen,
  locked = false,
  statusSlot,
}: CatalogCardProps) {
  const displayName = getRecipeName(recipe);

  return (
    <article
      data-cooking-list-row={recipe.id}
      className="mp-cook-list-row relative min-w-0 mp-surface transition-colors hover:border-border-strong text-text-primary"
    >
      {/* 1. 菜品图框 + 标题与标签 */}
      <div className="mp-cook-row-dish">
        <div
          className={clsx(
            'mp-cook-row-thumb inline-flex items-center justify-center shrink-0 overflow-hidden',
            `mp-cook-thumb-${recipe.quality}`,
          )}
        >
          <HandbookItemIcon
            name={recipe.name}
            size={64}
            className={clsx('!w-full !h-full !bg-transparent !p-0 !rounded-none', locked && LOCKED_ICON)}
          />
        </div>
        <div className="mp-cook-row-info">
          <div className="mp-cook-row-title-line">
            <button
              type="button"
              onClick={onOpen}
              className="mp-cook-row-name text-left font-bold text-text-primary truncate hover:underline after:absolute after:inset-0 after:rounded-panel"
            >
              {displayName}
            </button>
          </div>
          <div className="flex items-center flex-wrap gap-1">
            {statusSlot}
            {recipe.tags.map((tag) => (
              <span key={tag} className="mp-cook-tag">
                {getRecipeTagLabel(tag)}
              </span>
            ))}
            <span className="mp-cook-tag">{getCategoryLabel(recipe.category)}</span>
          </div>
        </div>
      </div>

      {/* 2. 厨具 */}
      <div className="mp-cook-row-app">
        <CookingApplianceCell appliance={recipe.appliance} size="list" />
      </div>

      {/* 3. 静态食材芯片 */}
      <div className="mp-cook-row-ings">
        <StaticIngredientChips recipe={recipe} onOpen={onOpen} />
      </div>

      {/* 4–5. 力气 / Buff（L1 下 display:contents 直入网格，L2 组成底栏，手机单独一行） */}
      <div className="mp-cook-row-bottom">
        <div className="mp-cook-row-benefit">
          <div className="mp-cook-row-stamina">
            <StaminaReadout stamina={recipe.stamina} />
          </div>
          <div className="mp-cook-row-buff">
            <CatalogBuffBadge recipe={recipe} />
          </div>
        </div>
      </div>
    </article>
  );
}

export function CookingCatalogList({
  recipes,
  onOpen,
  isLocked,
  renderStatus,
}: {
  recipes: readonly CuisineRecipe[];
  onOpen: (recipeId: string) => void;
  isLocked?: (recipeId: string) => boolean;
  renderStatus?: (recipeId: string) => ReactNode;
}) {
  const { t } = useTranslation();

  return (
    <section data-cooking-list-stage="true" className="mp-cook-list-stage">
      <div className="mp-cook-l1-head text-caption font-semibold text-text-muted tracking-[0.01em]">
        <span>{t('cookingWorkbench.listColDish')}</span>
        <span>{t('cookingWorkbench.appliance')}</span>
        <span>{t('cookingWorkbench.listColIngredients')}</span>
        <span>{t('cookingWorkbench.buff')}</span>
        <span className="text-right">{t('cookingWorkbench.listColStamina')}</span>
      </div>
      <div className="mp-cook-list-rows">
        {recipes.map((recipe) => {
          return (
            <CookingCatalogListRow
              key={recipe.id}
              recipe={recipe}
              onOpen={() => onOpen(recipe.id)}
              locked={isLocked?.(recipe.id)}
              statusSlot={renderStatus?.(recipe.id)}
            />
          );
        })}
      </div>
    </section>
  );
}
