/**
 * 按账号的料理记录（烹饪等级、每道菜的状态、库存、图鉴收集的菜）。
 *
 * 存储在应用数据目录 `config/cuisine/CN/<uid>.json`，还没有识别到游戏账号时用
 * `config/cuisine/default.json`。库存单独存在同一账号的背包文件 `config/backpack/` 里，读的时候合在一起。
 * 桌面端、局域网 Web 和智能体扫描读写同一份文件。
 */
import { command, query } from './hostClient';

export type RecipeState = 'locked' | 'unlocked';
/** 游戏里的熟练度档位：0 待掌握（还没做过）、1 入门、2 掌握、3 熟练、4 完美（只有已解锁的菜才有） */
export type ProficiencyLevel = 0 | 1 | 2 | 3 | 4;
export type RecordSource = 'manual' | 'scan';

export interface RecipeRecordEntry {
  state: RecipeState;
  proficiency: ProficiencyLevel | null;
  source: RecordSource;
  updated_at: string | null;
}

/**
 * 扫描看到了、但没读全的一格：没认出图标、没读清数量，或两屏读到的不一样。
 * 数量未知，既不当成 0，也不当成有货。
 */
export interface UnresolvedStack {
  /** 格子底色给出的品质：0 白、1 蓝、2 紫、3 金；null 表示这个位置漏检了，连品质也不知道 */
  rank: 0 | 1 | 2 | 3 | null;
  /** 格子上的星级，0 表示没看到星级 */
  stars: number;
  /** 格子上的数量，null 表示没读清 */
  count: number | null;
  /** 认出了是哪种食材、只是数量没读清时的材料编号 */
  material?: string;
  /** 认出了名字、但材料表里没有这个编号时的名字 */
  name?: string;
}

export interface CuisineInventory {
  /** 材料编号 -> 各星级数量；没有星级的材料只有一个数 */
  items: Record<string, number[]>;
  source: RecordSource;
  updated_at: string | null;
  /** 这次扫描没读全的格子；没有这个字段表示没有 */
  unresolved?: UnresolvedStack[];
  /** partial：这次扫描没覆盖整个列表；没有这个字段表示覆盖完整（旧记录都是这样） */
  coverage?: 'full' | 'partial';
  /** 选料只读过部分星级时，记录每种食材尚未盘点的星级。 */
  unread_levels?: Record<string, number[]>;
  /** 覆盖不完整时，这次没看到的星级沿用的旧数量，形状同 items */
  carried?: Record<string, number[]>;
  /** carried 里最早的数量是什么时候读到的 */
  carried_at?: string | null;
}

/** 万象收藏里已收集的食材；categories 是这份名单覆盖的材料分类，没覆盖的分类视为未知 */
export interface CuisineCollected {
  items: string[];
  categories: ('aquatic' | 'coastal' | 'crop' | 'flower')[];
  source: 'album' | 'manual';
  updated_at: string | null;
}

/** 图鉴里已收集的菜（菜谱 id）：工作台手动勾选或「同步万象收藏」写入；旧记录没有这个字段 */
export interface CuisineCollectedRecipes {
  items: string[];
  updated_at: string | null;
}

export interface CuisineRecord {
  schema_version: 1;
  cooking_level: number | null;
  recipes: Record<string, RecipeRecordEntry>;
  inventory: CuisineInventory | null;
  collected?: CuisineCollected | null;
  /** null 或没有这个字段表示这个账号还没有记录过图鉴收集 */
  collected_recipes?: CuisineCollectedRecipes | null;
  updated_at: string | null;
}

export interface CuisineAccount {
  key: string;
  uid: string | null;
  is_active: boolean;
}

export interface CuisineRecordView {
  selected_key: string;
  active_key: string | null;
  accounts: CuisineAccount[];
  record: CuisineRecord;
}

export interface RecipeStateChange {
  state: RecipeState;
  proficiency?: ProficiencyLevel | null;
}

export interface CuisineRecordPatch {
  cooking_level?: number | null;
  /** null 表示删掉这道菜的手动记录，回到按等级推算 */
  recipes?: Record<string, RecipeStateChange | null>;
  /** 整份替换已收集食材名单 */
  collected?: Pick<CuisineCollected, 'items' | 'categories' | 'source'> | null;
  /** 手动改单种材料的库存：材料编号 -> 各星级数量，null 表示删掉这种材料；库存来源记为手动 */
  inventory_items?: Record<string, number[] | null>;
  /** 勾选或取消图鉴收集：菜谱 id -> 是否已收集 */
  collected_recipes?: Record<string, boolean>;
}

export function fetchCuisineRecord(accountKey: string | null): Promise<CuisineRecordView> {
  const search = accountKey ? `?accountKey=${encodeURIComponent(accountKey)}` : '';
  return query<CuisineRecordView>('get_cuisine_record', `/cuisine-record${search}`, { accountKey });
}

export function updateCuisineRecord(
  accountKey: string | null,
  patch: CuisineRecordPatch,
): Promise<CuisineRecordView> {
  return command<CuisineRecordView>('update_cuisine_record', '/cuisine-record', { accountKey, patch });
}
