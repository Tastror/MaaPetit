/** 自动放、指定一种，或从选中的多种鱼里按库存分配。 */
export type SlotMaterial = null | string | string[];

/** 仅在选择器里使用，不能写入食材 id 列表。 */
export const FOLLOW_PREVIOUS = '@previous';

export function slotIds(value: SlotMaterial | undefined): string[] {
  return Array.isArray(value) ? value : value ? [value] : [];
}
