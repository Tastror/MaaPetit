import {
  isPreActionLocked,
  LEGACY_PREACTION_INDEX_PREFIX,
  LEGACY_PREACTION_KEY,
  type ConfigContainer,
  type LockedSecretEntry,
} from '@/utils/lockedSecrets';
import type { LegacyActionConfig } from '@/types/config';
import type { ActionConfig, OptionValue, ProjectInterface, SchedulePolicy } from '@/types/interface';
import { decryptPasswordOptionValues } from '@/utils/passwordOptionValues';
import { loggers } from '@/utils/logger';
import { generateId, sanitizeOptionValues } from '../helpers';

function isScheduleTime(value: unknown): value is string {
  return typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
}

/**
 * 仅为有效的开始时间保留可选结束时间，丢弃旧版整点 hours 字段。
 * 不做新旧数据迁移——旧配置中基于 hours 的时间点不会被转换为 times，加载后时间点为空，需用户重新配置。
 */
export function normalizeSchedulePolicies(inst: {
  schedulePolicies?: SchedulePolicy[];
}): SchedulePolicy[] | undefined {
  if (!Array.isArray(inst.schedulePolicies)) return undefined;
  // 宿主按原值精确匹配星期和 HH:mm，不能把原本不会触发的值补零或转成数字。
  return inst.schedulePolicies
    .filter((policy) => typeof policy?.name === 'string')
    .map((policy) => {
      const times = Array.isArray(policy.times) ? [...new Set(policy.times.filter(isScheduleTime))] : [];
      const endTimes: Record<string, string> = {};
      for (const start of times) {
        const end = policy.endTimes?.[start];
        if (isScheduleTime(end) && start !== end) endTimes[start] = end;
      }
      return {
        id: typeof policy.id === 'string' && policy.id.trim() ? policy.id : generateId(),
        name: policy.name,
        enabled: policy.enabled === true,
        weekdays: Array.isArray(policy.weekdays)
          ? [...new Set(policy.weekdays.filter((day) => Number.isInteger(day) && day >= 0 && day < 7))]
          : [],
        times,
        ...(Object.keys(endTimes).length > 0 && { endTimes }),
      };
    });
}

/** 向后兼容：将旧版单个 preAction 迁移为 preActions 数组 */
export function migratePreActions(
  inst: {
    id?: string;
    preActions?: ActionConfig[];
    preAction?: LegacyActionConfig;
  },
  container: ConfigContainer = 'instances',
  lockedSecrets: readonly LockedSecretEntry[] = [],
): ActionConfig[] | undefined {
  const instId = inst.id ?? '';
  if (inst.preActions && inst.preActions.length > 0) {
    return inst.preActions.map((a, idx) => {
      if (a.id) return a;
      const syntheticKey = `${LEGACY_PREACTION_INDEX_PREFIX}${idx}__`;
      const preserveKey =
        instId && isPreActionLocked(lockedSecrets, instId, syntheticKey, container);
      return { ...a, id: preserveKey ? syntheticKey : generateId() };
    });
  }
  if (inst.preAction) {
    const preserveKey =
      instId && isPreActionLocked(lockedSecrets, instId, LEGACY_PREACTION_KEY, container);
    return [{ ...inst.preAction, id: preserveKey ? LEGACY_PREACTION_KEY : generateId() }];
  }
  return undefined;
}

function cleanOptionValues(
  optionValues: Record<string, OptionValue>,
  pi: ProjectInterface | null,
): Record<string, OptionValue> {
  if (!pi?.option) return {};
  return sanitizeOptionValues(optionValues, pi.option, (message) => loggers.config.warn(message));
}

export function restoreOptionValuesFromConfig(
  optionValues: Record<string, OptionValue>,
  pi: ProjectInterface | null,
  projectName?: string,
): Record<string, OptionValue> {
  const cleaned = cleanOptionValues(optionValues, pi);
  if (!pi?.option) return cleaned;
  return decryptPasswordOptionValues(cleaned, pi.option, projectName);
}
