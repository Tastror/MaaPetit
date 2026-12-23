import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { readKnownProgress } from '@/utils/handbook';
import { toast } from 'sonner';
import { useSaveWorkbenchProgress } from './useSaveWorkbenchProgress';

export function useHandbookProgress(
  key: string,
  ids: ReadonlySet<string>,
  open: boolean,
  getLabel?: (id: string) => string | undefined,
) {
  const { t } = useTranslation();
  const [owned, setOwned] = useState(() => readKnownProgress(key, ids));
  const ownedRef = useRef(owned);
  ownedRef.current = owned;
  const openRef = useRef(open);
  openRef.current = open;
  const toastId = `workbench-progress-${key}`;
  const toastActive = useRef(false);
  const dismissToast = () => {
    if (!toastActive.current) return;
    toastActive.current = false;
    toast.dismiss?.(toastId);
  };

  useEffect(() => {
    if (!open) dismissToast();
    return dismissToast;
  }, [open, toastId]);
  const loadOwned = useCallback(() => readKnownProgress(key, ids), [key, ids]);
  const saveFailed = useSaveWorkbenchProgress(key, owned, open, undefined, {
    load: loadOwned,
    apply: setOwned,
  });

  const toggle = useCallback((id: string, label?: string) => {
    const wasOwned = ownedRef.current.has(id);
    const next = new Set(ownedRef.current);
    if (wasOwned) next.delete(id);
    else next.add(id);
    ownedRef.current = next;
    setOwned(next);
    const itemLabel = label ?? getLabel?.(id);
    toastActive.current = true;
    toast(itemLabel
      ? t('common.workbenchProgressChangedItem', { name: itemLabel, defaultValue: `已更新「${itemLabel}」的收集状态` })
      : t('common.workbenchProgressChanged', '已更新收集状态'), {
        id: `workbench-progress-${key}`,
        duration: 5000,
        action: {
          label: t('common.undo', '撤销'),
          onClick: () => {
            if (!openRef.current) return;
            setOwned((previous) => {
              const next = new Set(previous);
              if (wasOwned) next.add(id);
              else next.delete(id);
              ownedRef.current = next;
              return next;
            });
          },
        },
      });
  }, [getLabel, key, open, t]);

  function mark(ids: readonly string[], checked: boolean) {
    setOwned((previous) => {
      const next = new Set(previous);
      for (const id of ids) {
        if (checked) next.add(id);
        else next.delete(id);
      }
      ownedRef.current = next;
      return next;
    });
  }
  return { owned, saveFailed, toggle, mark };
}
