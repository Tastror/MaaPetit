/**
 * 星屿的丰饶宝箱：每座岛只能开一次，由玩家自己标开过没有。
 * 和「去过」分开记，去过的岛不一定开过箱。
 */
import { Check } from 'lucide-react';
import clsx from 'clsx';
import { useTranslation } from 'react-i18next';

export interface ChestMark {
  opened: boolean;
  onToggle: () => void;
}

/** 详情里的一行：名称和标记按钮 */
export function IsletChestRow({ opened, onToggle }: ChestMark) {
  const { t } = useTranslation();
  return (
    <div className="flex items-center justify-between gap-2" data-islet-chest={opened ? 'opened' : 'unopened'}>
      <span className="text-xs font-semibold text-text-secondary">{t('handbook.chest.name')}</span>
      <button
        type="button"
        aria-pressed={opened}
        onClick={onToggle}
        className={clsx('mp-btn mp-btn-sm', opened && '!border-success/45 !bg-success/12 !text-success font-semibold')}
      >
        {opened && <Check className="w-3.5 h-3.5 shrink-0" />}
        <span>{t(opened ? 'handbook.chest.opened' : 'handbook.chest.mark')}</span>
      </button>
    </div>
  );
}

/** 卡片上的小标签，只在开过箱时出现 */
export function IsletChestBadge() {
  const { t } = useTranslation();
  return (
    <span className="mp-badge shrink-0 bg-success/15 text-success font-semibold" data-islet-chest-badge>
      {t('handbook.chest.opened')}
    </span>
  );
}

/** 「没开过箱的」筛选开关 */
export function IsletChestFilter({ active, onToggle }: { active: boolean; onToggle: () => void }) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      aria-pressed={active}
      data-islet-chest-filter
      onClick={onToggle}
      className={clsx('mp-btn mp-btn-sm', active && 'mp-btn-selected')}
    >
      {t('handbook.chest.unopenedOnly')}
    </button>
  );
}
