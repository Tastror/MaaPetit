import type { MouseEvent } from 'react';
import clsx from 'clsx';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';
import { useAppStore } from '@/stores/appStore';
import { useOptionalShell } from './shell/ShellContext';
import { isTauri, isWindowsOS } from '@/utils/paths';
import { Tooltip } from './ui/Tooltip';

/**
 * 灵动岛专属线性图标：圆角视口 + 顶部居中悬浮胶囊。
 * 关闭态为轻量描边胶囊，开启态胶囊实心高亮并点亮底部状态光条。
 */
function DynamicIslandIcon({ active }: { active: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="size-[17px]"
      aria-hidden="true"
    >
      <rect x="2.75" y="4.25" width="18.5" height="15.5" rx="3.75" />
      <rect
        x="7.25"
        y="7.25"
        width="9.5"
        height="3.5"
        rx="1.75"
        fill={active ? 'currentColor' : 'none'}
        strokeWidth={active ? 1.2 : 1.65}
      />
      {active && <path d="M9.25 14.75h5.5" strokeWidth={1.8} opacity={0.75} />}
    </svg>
  );
}

/**
 * 桌面侧边栏快捷工具区中的灵动岛 / 数据悬浮窗一键开关。
 *
 * 与 `OverlaySection` 保持一致，仅在 Windows Tauri 桌面端显示：
 * - 左键：直接切换 `fishingOverlay.enabled`，由现有同步桥接管理原生窗口生命周期；
 * - 右键：快速跳转至「设置 → 悬浮窗」，方便调整样式与显示策略。
 */
export function IslandToolbarButton() {
  const { t } = useTranslation();
  const shell = useOptionalShell();
  const {
    enabled,
    uiMode,
    backendOS,
    setFishingOverlay,
    setSettingsTargetSection,
    setCurrentPage,
  } = useAppStore(
    useShallow((state) => ({
      enabled: state.fishingOverlay.enabled,
      uiMode: state.fishingOverlay.uiMode,
      backendOS: state.backendOS,
      setFishingOverlay: state.setFishingOverlay,
      setSettingsTargetSection: state.setSettingsTargetSection,
      setCurrentPage: state.setCurrentPage,
    })),
  );

  if (!isTauri() || !isWindowsOS(backendOS)) return null;

  const isIsland = uiMode === 'dynamic-island';
  const modeName = isIsland
    ? t('settings.overlayIslandShort', '灵动岛')
    : t('settings.fishingOverlay', '钓鱼数据悬浮窗');
  const actionLabel = enabled
    ? t('settings.overlayQuickDisable', { name: modeName, defaultValue: '关闭{{name}}' })
    : t('settings.overlayQuickEnable', { name: modeName, defaultValue: '开启{{name}}' });
  const settingsHint = t('settings.overlayQuickSettingsHint', '右键进入悬浮窗设置');
  const tooltip = `${actionLabel} · ${settingsHint}`;

  const handleOpenOverlaySettings = (event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    setSettingsTargetSection('overlays');
    if (shell) {
      shell.navigateRootPage('settings');
    } else {
      setCurrentPage('settings');
    }
  };

  return (
    <Tooltip content={tooltip}>
      <button
        type="button"
        data-testid="sidebar-island-toggle"
        aria-label={actionLabel}
        aria-pressed={enabled}
        onClick={() => setFishingOverlay({ enabled: !enabled })}
        onContextMenu={handleOpenOverlaySettings}
        className={clsx(
          'size-8 max-w-full rounded-md inline-flex items-center justify-center transition-colors focus-visible:outline-2 focus-visible:outline-accent',
          enabled
            ? 'text-accent bg-[var(--mp-accent-soft)]'
            : 'text-text-secondary hover:bg-bg-hover hover:text-text-primary',
        )}
      >
        <DynamicIslandIcon active={enabled} />
      </button>
    </Tooltip>
  );
}
