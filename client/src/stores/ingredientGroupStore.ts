import { create } from 'zustand';
import {
  fetchIngredientGroups,
  updateIngredientGroups,
  type IngredientGroup,
  type IngredientGroupChange,
} from '@/services/ingredientGroupService';
import { watchJournal } from '@/services/hostClient';
import { loggers } from '@/utils/logger';

interface IngredientGroupState {
  /** 自定义食材组；null 表示还没读到（读到之前不能当成组都删了） */
  groups: IngredientGroup[] | null;
  error: string | null;
  load: () => Promise<void>;
  /** 新建、替换或删除一个组；失败时抛错，本地不变 */
  save: (id: string, change: IngredientGroupChange) => Promise<void>;
}

let unwatch: (() => void) | null = null;
/** 请求按发出的先后编号：保存之前发出的读取晚回来时，不盖掉保存的结果 */
let requestSeq = 0;
let shownSeq = 0;

export const useIngredientGroupStore = create<IngredientGroupState>((set) => {
  const accept = (groups: IngredientGroup[], request: number) => {
    if (request < shownSeq) return;
    shownSeq = request;
    set({ groups, error: null });
  };
  return {
    groups: null,
    error: null,
    load: async () => {
      const request = ++requestSeq;
      try {
        unwatch ??= watchJournal('cuisine-record-changed', () => void useIngredientGroupStore.getState().load());
        accept((await fetchIngredientGroups()).groups, request);
      } catch (error) {
        loggers.app.warn('读取食材组失败:', error);
        if (request >= shownSeq) set({ error: String(error) }); // 之后的读取或保存已经成功时不再报错
      }
    },
    save: async (id, change) => {
      const { groups } = await updateIngredientGroups({ [id]: change });
      accept(groups, ++requestSeq);
    },
  };
});
