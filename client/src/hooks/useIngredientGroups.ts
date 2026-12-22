import { useEffect, useMemo } from 'react';
import { useIngredientGroupStore } from '@/stores/ingredientGroupStore';
import { groupMembers, type GroupMembers } from '@/utils/ingredientGroups';

/** 全部食材组的成员（预设的和自定义的）；自定义的没读过就先读一次 */
export function useIngredientGroups(): GroupMembers {
  const groups = useIngredientGroupStore((state) => state.groups);
  useEffect(() => {
    if (useIngredientGroupStore.getState().groups === null) void useIngredientGroupStore.getState().load();
  }, []);
  return useMemo(() => groupMembers(groups), [groups]);
}
