/**
 * 「自动做菜」「自动探索」页签上方的「食材组」：点开管理自定义食材组（新建、改名、挑食材、每种食材的星级上限、删除），
 * 预设组只能看有几种，可以复制一份再改。组只存一份，不同的菜和格子都能选，改了以后用到它的地方都跟着变。
 */
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Copy, Layers, Pencil, Plus, Trash2, X } from 'lucide-react';
import type { IngredientGroupItem } from '@/services/ingredientGroupService';
import { useAutoCookPlanStore, useExplorePlanStore } from '@/stores/cookingAutoCookPlanStore';
import { useIngredientGroupStore } from '@/stores/ingredientGroupStore';
import { AUTO_COOK_STARS, NO_STAR_LEVEL, dishesUsingGroup, reserveLevels, type AutoCookStars } from '@/utils/cookingAutoCookPlan';
import { localizedItemName, matchesHandbookQuery } from '@/utils/handbook';
import { cookingItems } from '@/utils/handbookCooking';
import { GROUPS_MAX, GROUP_NAME_MAX, groupRef, listGroups, newGroupId, type GroupInfo } from '@/utils/ingredientGroups';
import { ConfirmDialog } from './ConfirmDialog';
import { DialogFrame } from './ui/DialogFrame';
import { SearchInput } from './ui/SearchInput';
import { SelectDropdown } from './ui/SelectDropdown';

interface Draft {
  /** 正在改的组；null 是新建 */
  id: string | null;
  name: string;
  items: IngredientGroupItem[];
}

const FOUND_MAX = 60;
const hasStars = (id: string) => reserveLevels(id)[0] !== NO_STAR_LEVEL;

/** mixed：几种食材的上限不一样，哪一项都不算选中，选哪一项都会生效 */
function StarLimit({ value, mixed = false, onChange, label }: {
  value: AutoCookStars | undefined;
  mixed?: boolean;
  onChange: (value: AutoCookStars | undefined) => void;
  label: string;
}) {
  const { t } = useTranslation();
  return (
    <SelectDropdown
      value={mixed ? 'mixed' : value === undefined ? '' : String(value)}
      placeholder={t('cookingWorkbench.groupStarsMixed')}
      options={[
        { value: '', label: t('cookingWorkbench.groupStarsPlan') },
        ...AUTO_COOK_STARS.map((stars) => ({ value: String(stars), label: t(`cookingWorkbench.groupStars_${stars}`) })),
      ]}
      onChange={(next) => onChange(next ? (Number(next) as AutoCookStars) : undefined)}
      ariaLabel={label}
      minMenuWidth={130}
      triggerClassName="mp-control-sm"
    />
  );
}

function GroupEditor({ draft, onChange }: { draft: Draft; onChange: (draft: Draft) => void }) {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? i18n.language;
  const [query, setQuery] = useState('');
  const names = useMemo(
    () => new Map(Object.entries(cookingItems).map(([id, item]) => [id, localizedItemName(item.name, item.enName, language)])),
    [language],
  );
  const chosen = new Set(draft.items.map(({ id }) => id));
  const limits = new Set(draft.items.filter(({ id }) => hasStars(id)).map((item) => item.max_stars));
  const found = query.trim() ? [...names].filter(([id, name]) => !chosen.has(id) && matchesHandbookQuery(query, name, cookingItems[id].name)) : [];
  const setItems = (items: IngredientGroupItem[]) => onChange({ ...draft, items });
  const limit = (item: IngredientGroupItem, stars: AutoCookStars | undefined): IngredientGroupItem =>
    stars === undefined || !hasStars(item.id) ? { id: item.id } : { id: item.id, max_stars: stars };
  const add = (ids: string[]) => setItems([...draft.items, ...ids.map((id) => ({ id }))]);
  return (
    <div className="space-y-3 text-xs text-text-secondary" data-group-editor>
      <label className="flex items-center gap-2">
        <span className="shrink-0">{t('cookingWorkbench.groupName')}</span>
        <input
          type="text"
          className="mp-control-sm min-w-0 flex-1 rounded-md border border-border bg-bg-elevated px-2.5 text-text-primary"
          value={draft.name}
          maxLength={GROUP_NAME_MAX}
          placeholder={t('cookingWorkbench.groupNamePlaceholder')}
          onChange={(event) => onChange({ ...draft, name: event.currentTarget.value })}
          data-group-name
        />
      </label>
      <div className="space-y-1.5">
        <SearchInput value={query} onChange={setQuery} placeholder={t('cookingWorkbench.groupSearch')} data-group-search />
        {query.trim() && (
          <div className="max-h-40 overflow-y-auto rounded-md border border-border p-1.5" data-group-found>
            {found.length === 0 ? (
              <p className="px-1 py-1.5 text-text-muted">{t('cookingWorkbench.slotPickerEmpty')}</p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                <button type="button" className="mp-dex-chip sm font-semibold" onClick={() => add(found.map(([id]) => id))} data-group-add-all>
                  <Plus className="h-3 w-3" />
                  {t('cookingWorkbench.groupAddAll', { count: found.length })}
                </button>
                {found.slice(0, FOUND_MAX).map(([id, name]) => (
                  <button key={id} type="button" className="mp-dex-chip sm" onClick={() => add([id])} data-group-add={id}>
                    {name}
                  </button>
                ))}
                {found.length > FOUND_MAX && <span className="self-center text-text-muted">…</span>}
              </div>
            )}
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold text-text-primary">{t('cookingWorkbench.groupChosen', { count: draft.items.length })}</span>
        {limits.size > 0 && (
          <span className="ml-auto inline-flex items-center gap-2">
            {t('cookingWorkbench.groupStarsAll')}
            <StarLimit
              value={[...limits][0]}
              mixed={limits.size > 1}
              onChange={(stars) => setItems(draft.items.map((item) => limit(item, stars)))}
              label={t('cookingWorkbench.groupStarsAll')}
            />
          </span>
        )}
      </div>
      {draft.items.length === 0 ? (
        <p className="rounded-md border border-dashed border-border px-3 py-6 text-center text-text-muted">{t('cookingWorkbench.groupEmpty')}</p>
      ) : (
        <ul className="grid grid-cols-1 gap-1 sm:grid-cols-2">
          {draft.items.map((item) => {
            const name = names.get(item.id) ?? item.id;
            return (
              <li key={item.id} className="flex items-center gap-2 rounded-md border border-border/70 px-2 py-1" data-group-item={item.id}>
                <span className="min-w-0 flex-1 truncate text-text-primary">{name}</span>
                {hasStars(item.id) && (
                  <StarLimit
                    value={item.max_stars}
                    onChange={(stars) => setItems(draft.items.map((other) => (other.id === item.id ? limit(other, stars) : other)))}
                    label={t('cookingWorkbench.groupStarsOf', { name })}
                  />
                )}
                <button
                  type="button"
                  className="shrink-0 rounded-xs p-1 text-text-muted hover:bg-bg-hover hover:text-error"
                  aria-label={t('cookingWorkbench.groupRemoveItem', { name })}
                  onClick={() => setItems(draft.items.filter(({ id }) => id !== item.id))}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export function IngredientGroupManager({ disabled = false }: { disabled?: boolean }) {
  const { t } = useTranslation();
  const custom = useIngredientGroupStore((state) => state.groups);
  const loadError = useIngredientGroupStore((state) => state.error);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [deleting, setDeleting] = useState<GroupInfo | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const cookEntries = useAutoCookPlanStore((state) => state.plan.entries);
  const exploreEntries = useExplorePlanStore((state) => state.plan.entries);
  const groups = listGroups(custom);
  const own = groups.filter((group) => !group.preset);
  const full = own.length >= GROUPS_MAX;
  const idOf = (group: GroupInfo) => group.ref.slice(groupRef('').length);
  const using = (ref: string) => dishesUsingGroup(cookEntries, ref) + dishesUsingGroup(exploreEntries, ref);
  const start = (next: Draft) => {
    setError('');
    setDraft(next);
  };

  const run = async (action: () => Promise<void>) => {
    setSaving(true);
    setError('');
    try {
      await action();
    } catch (failure) {
      setError(String(failure));
    } finally {
      setSaving(false);
    }
  };
  const save = () => run(async () => {
    if (!draft) return;
    const id = draft.id ?? newGroupId(new Set((custom ?? []).map((group) => group.id)));
    await useIngredientGroupStore.getState().save(id, { name: draft.name.trim(), items: draft.items });
    setDraft(null);
  });
  const remove = (group: GroupInfo) => run(async () => {
    setDeleting(null);
    await useIngredientGroupStore.getState().save(idOf(group), null);
    useAutoCookPlanStore.getState().dropGroup(group.ref);
    useExplorePlanStore.getState().dropGroup(group.ref);
  });

  const row = (group: GroupInfo) => (
    <li key={group.ref} className="flex items-center gap-2 rounded-md border border-border/70 px-3 py-1.5" data-group-row={group.ref}>
      <span className="min-w-0 flex-1 truncate text-sm text-text-primary">{group.name}</span>
      {using(group.ref) > 0 && <span className="shrink-0 text-accent">{t('cookingWorkbench.groupUsing', { count: using(group.ref) })}</span>}
      <span className="shrink-0 tabular-nums text-text-muted">{t('cookingWorkbench.groupKinds', { count: group.items.length })}</span>
      <button
        type="button"
        className="mp-btn mp-btn-sm mp-btn-ghost shrink-0"
        disabled={full || custom === null}
        onClick={() => start({ id: null, name: t('cookingWorkbench.groupCopyName', { name: group.name }).slice(0, GROUP_NAME_MAX), items: [...group.items] })}
        data-group-copy={group.ref}
      >
        <Copy className="h-3.5 w-3.5" />
        {t(group.preset ? 'cookingWorkbench.groupCopyEdit' : 'cookingWorkbench.groupCopy')}
      </button>
      {!group.preset && (
        <>
          <button
            type="button"
            className="mp-btn mp-btn-sm mp-btn-ghost shrink-0"
            onClick={() => start({ id: idOf(group), name: group.name, items: [...group.items] })}
            data-group-edit={group.ref}
          >
            <Pencil className="h-3.5 w-3.5" />
            {t('cookingWorkbench.groupEdit')}
          </button>
          <button
            type="button"
            className="mp-btn mp-btn-sm mp-btn-ghost mp-btn-destructive shrink-0"
            disabled={saving}
            onClick={() => setDeleting(group)}
            data-group-delete={group.ref}
          >
            <Trash2 className="h-3.5 w-3.5" />
            {t('cookingWorkbench.groupDelete')}
          </button>
        </>
      )}
    </li>
  );

  return (
    <>
      <button type="button" className="mp-btn mp-btn-sm" disabled={disabled} onClick={() => setOpen(true)} data-ingredient-groups>
        <Layers className="h-3.5 w-3.5 text-accent" />
        {t('cookingWorkbench.groupsManage')}
        {own.length > 0 && <span className="tabular-nums text-text-muted">{own.length}</span>}
      </button>
      <DialogFrame
        open={open}
        onClose={() => { setOpen(false); setDraft(null); setError(''); }}
        title={t(draft ? (draft.id ? 'cookingWorkbench.groupEditTitle' : 'cookingWorkbench.groupNew') : 'cookingWorkbench.groups')}
        description={draft ? t('cookingWorkbench.groupStarsHint') : t('cookingWorkbench.groupsHint')}
        closeLabel={t('common.close')}
        // 正在编辑时点到外面不关，免得丢掉挑好的食材
        closeOnBackdrop={!draft}
        busy={saving}
        width={680}
        footer={draft ? (
          <>
            <button type="button" className="mp-btn mp-btn-sm" disabled={saving} onClick={() => { setDraft(null); setError(''); }}>
              {t('common.cancel')}
            </button>
            <button
              type="button"
              className="mp-btn mp-btn-sm mp-btn-primary"
              disabled={saving || !draft.name.trim() || draft.items.length === 0}
              onClick={() => void save()}
              data-group-save
            >
              {t('common.save')}
            </button>
          </>
        ) : undefined}
      >
        {(error || (!draft && loadError)) && <p className="mb-2 text-xs text-error" role="alert">{error || loadError}</p>}
        {draft ? (
          <GroupEditor draft={draft} onChange={setDraft} />
        ) : (
          <div className="space-y-3 text-xs text-text-secondary">
            <div className="flex items-center gap-2">
              <h4 className="font-semibold text-text-primary">{t('cookingWorkbench.groupsOwn')}</h4>
              <button
                type="button"
                className="mp-btn mp-btn-sm ml-auto"
                disabled={full || custom === null}
                onClick={() => start({ id: null, name: '', items: [] })}
                data-group-new
              >
                <Plus className="h-3.5 w-3.5" />
                {t('cookingWorkbench.groupNew')}
              </button>
            </div>
            {own.length ? <ul className="space-y-1.5">{own.map(row)}</ul> : <p className="py-2 text-text-muted">{t('cookingWorkbench.groupsNone')}</p>}
            <h4 className="font-semibold text-text-primary">{t('cookingWorkbench.groupsPreset')}</h4>
            <ul className="space-y-1.5">{groups.filter((group) => group.preset).map(row)}</ul>
          </div>
        )}
      </DialogFrame>
      <ConfirmDialog
        open={deleting !== null}
        title={t('cookingWorkbench.groupDeleteTitle', { name: deleting?.name ?? '' })}
        message={t(deleting && using(deleting.ref) ? 'cookingWorkbench.groupDeleteUsed' : 'cookingWorkbench.groupDeleteBody', {
          count: deleting ? using(deleting.ref) : 0,
        })}
        cancelText={t('common.cancel')}
        confirmText={t('cookingWorkbench.groupDelete')}
        destructive
        onConfirm={() => deleting && void remove(deleting)}
        onCancel={() => setDeleting(null)}
      />
    </>
  );
}
