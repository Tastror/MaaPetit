import { Fragment, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CheckCheck, ChevronRight, Coins, Info, RefreshCw, RotateCcw, ScanLine, Square, Utensils, Zap } from 'lucide-react';
import { dishScanAvailable, scanDishes, selectDishes, stopCuisineScan, useCuisineScan } from '@/services/cuisineScanService';
import { planDishes, type DishScan } from '@/utils/dishPlan';
import { cuisineById } from '@/utils/handbookCooking';
import { getRecipeName } from '@/utils/cuisineRecipes';
import { HandbookItemIcon } from './handbook/HandbookItemIcon';
import { SwitchTrack } from './ui/SwitchTrack';
import { Segmented } from './ui/Segmented';

export function DishShopPanel() {
  const { t } = useTranslation();
  const { food, kind, messageKind, message, stopping } = useCuisineScan();
  const available = dishScanAvailable();
  const active = kind === 'foodScan' || kind === 'foodSelect';
  const scan = active ? (
    <button className="mp-btn mp-btn-sm mp-btn-danger" disabled={stopping} onClick={stopCuisineScan}>
      <Square size={14} /> {t('cookingWorkbench.inventoryScanStop')}
    </button>
  ) : (
    <button className="mp-btn mp-btn-sm" disabled={!available || !!kind}
      data-mp-tooltip={t('dishShop.hint')} onClick={() => void scanDishes()}>
      {food ? <RefreshCw size={15} /> : <ScanLine size={16} />} {t('dishShop.scan')}
    </button>
  );
  const status = !available ? t('dishShop.windows')
    : messageKind === 'foodSelect' || messageKind === 'foodScan' ? message : '';
  return (
    <section className="shrink-0 space-y-4 text-sm text-text-primary">
      {status && <p role="status" className="text-text-secondary">{status}</p>}
      {food?.dishes.length ? (
        <Planner key={food.scan} food={food} disabled={!available || !!kind} scan={scan} />
      ) : <div className="flex flex-col items-center gap-4 py-16 text-center">
        <ScanLine size={36} className="text-accent" />
        <p className="max-w-md leading-relaxed text-text-secondary">
          {food ? t('dishShop.empty') : stopping ? t('dishShop.stopped') : t('dishShop.hint')}
        </p>
        {scan}
      </div>}
    </section>
  );
}

function range(low: number, high: number, digits = 0) {
  const start = low.toFixed(digits);
  const end = high.toFixed(digits);
  return start === end ? start : start + ' – ' + end;
}

function Planner({ food, disabled, scan }: { food: DishScan; disabled: boolean; scan: React.ReactNode }) {
  const [emptyKey, setEmptyKey] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<number | null>(null);
  const { t } = useTranslation();
  const { draft: { mode, values, buff, perfect, edits }, editPlan } = useCuisineScan();
  const protectedSlots = useMemo(() => new Set(food.dishes.filter(
    d => (d.buff && buff) || (d.perfect && perfect),
  ).map(d => d.slot)), [food, buff, perfect]);
  const value = Number(values[mode]);
  const valid = values[mode] !== '' && Number.isFinite(value) && value >= 0;
  const plan = useMemo(() => planDishes(food.dishes, { mode, value }, protectedSlots, edits),
    [food, mode, value, protectedSlots, edits]);
  const short = mode === 'reserve' && plan.stamina < value;
  const rows = useMemo(() => {
    const stacks = new Map<number, typeof plan.groups>();
    for (const group of plan.groups) {
      const slot = group.dish.slot;
      const levels = stacks.get(slot) ?? [];
      levels.push(group);
      stacks.set(slot, levels);
    }
    return Array.from(stacks.values(), levels => {
      const dish = levels[0].dish;
      const recipe = cuisineById.get(dish.name);
      return {
        levels, dish, name: recipe ? getRecipeName(recipe) : dish.name,
        sell: levels.reduce((n, g) => n + g.sell, 0),
        coins: levels.reduce((n, g) => n + g.sell * g.price, 0),
      };
    }).sort((a, b) => b.dish.prices.length - a.dish.prices.length || a.dish.slot - b.dish.slot);
  }, [plan, t]);
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="inline-flex items-center gap-2">
          <Segmented size="sm" value={mode} onChange={mode => editPlan({ mode })} options={[
            { value: 'ratio', label: t('dishShop.ratio'), disabled }, { value: 'reserve', label: t('dishShop.reserve'), disabled },
          ]} />
          <input className="mp-input mp-control-sm w-24 text-right tabular-nums" type="number" min="0"
            step={mode === 'ratio' ? .1 : 1} aria-label={t('dishShop.' + mode)} value={values[mode]}
            disabled={disabled} onChange={event => editPlan({ values: { ...values, [mode]: event.target.value } })} />
          <span tabIndex={0} data-mp-tooltip={t(mode === 'ratio' ? 'dishShop.ratioHint' : 'dishShop.reserveHint')}>
            <Info size={15} className="text-text-muted" />
          </span>
        </div>
        {([['buffKeep', 'buff', buff], ['perfectKeep', 'perfect', perfect]] as const).map(([key, field, on]) =>
          <button key={key} type="button" role="switch" aria-checked={on}
            className="inline-flex items-center gap-2" disabled={disabled} onClick={() => editPlan({ [field]: !on })}>
            <SwitchTrack compact checked={on} /> {t('dishShop.' + key)}
          </button>)}
        <div className="ml-auto flex items-center gap-3">
          {food.skipped > 0 && <span className="text-xs text-text-secondary">
            {t('dishShop.skipped', { count: food.skipped })}
          </span>}
          <span className="text-xs tabular-nums text-text-muted">
            {new Date(food.time).toLocaleTimeString()}
          </span>
          {scan}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-x-7 gap-y-2 tabular-nums">
        {([[Zap, 'stamina', plan.stamina], [Utensils, 'count', plan.count], [Coins, 'coins', plan.coins]] as const)
          .map(([Icon, key, number]) => <div key={key} className="flex items-center gap-2">
            <Icon size={17} className={key === 'stamina' ? 'text-success' : key === 'coins' ? 'text-warning' : 'text-accent'} />
            <span className="text-text-secondary">{t('dishShop.' + key)}</span>
            <strong className="text-lg">{valid ? number.toLocaleString() : '—'}</strong>
          </div>)}
        {short && <span role="alert">{t('dishShop.shortage')}</span>}
        <div className="ml-auto flex items-center gap-2">
          {edits.size > 0 && <button className="mp-btn mp-btn-sm mp-btn-ghost" disabled={disabled} onClick={() => editPlan({ edits: new Map() })}>
            <RotateCcw size={14} /> {t('dishShop.reset')}
          </button>}
          <button className="mp-btn mp-btn-primary" disabled={disabled || !valid || !plan.count || short}
            onClick={() => void selectDishes(food.scan, plan.sell, mode === 'reserve' ? Math.ceil(value) : 0)}>
            <CheckCheck size={16} /> {t('dishShop.select')}
          </button>
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="mp-table mp-table-compact whitespace-nowrap tabular-nums">
          <thead><tr>
            {['name', 'energy', 'price', 'ratio', 'owned', 'sale', 'coins'].map(key => (
              <th key={key} className={key === 'name' ? '' : 'r'}>{t('dishShop.' + key)}</th>
            ))}
          </tr></thead>
          <tbody>
            {rows.map(({ levels, dish, name, sell, coins }) => {
              const open = expanded === dish.slot;
              const cheapest = levels[0];
              const priciest = levels[levels.length - 1];
              const locked = protectedSlots.has(dish.slot);
              const toggle = () => setExpanded(open ? null : dish.slot);
              return (
                <Fragment key={dish.slot}>
                  <tr className={open ? 'mp-tr-selected cursor-pointer' : 'cursor-pointer'} onClick={toggle}>
                    <td>
                      <button type="button" aria-expanded={open} className="flex items-center gap-2 font-medium">
                        <ChevronRight size={14} className={'text-text-muted transition-transform ' + (open ? 'rotate-90' : '')} />
                        <HandbookItemIcon name={dish.name} size={32} className="!bg-transparent !p-0" />
                        {name}
                        {dish.perfect && <span className="mp-pill mp-pill-neutral">{t('dishShop.perfect')}</span>}
                        {dish.buff && <span className="mp-pill mp-accent-tint">{t('dishShop.buff')}</span>}
                      </button>
                    </td>
                    <td className="r">{dish.stamina}</td>
                    <td className="r">{range(cheapest.price, priciest.price)}</td>
                    <td className="r">{range(priciest.ratio, cheapest.ratio, 2)}</td>
                    <td className="r">{dish.prices.length}</td>
                    <td className="r">
                      <div className="flex items-center justify-end gap-2">
                        <span className="h-1.5 w-14 overflow-hidden rounded-full bg-bg-tertiary" aria-hidden>
                          <span className="block h-full rounded-full bg-accent" style={{ width: (100 * sell / dish.prices.length) + '%' }} />
                        </span>
                        <span className={'w-6 font-semibold ' + (sell ? 'text-accent' : 'text-text-muted')}>{sell}</span>
                      </div>
                    </td>
                    <td className="r font-semibold">{coins ? coins.toLocaleString() : '—'}</td>
                  </tr>
                  {open && levels.map(level => (
                    <tr key={level.key} className="bg-bg-secondary/50">
                      <td colSpan={2} />
                      <td className="r">{level.price}</td>
                      <td className="r">{level.ratio.toFixed(3)}</td>
                      <td className="r">{level.indices.length}</td>
                      <td className="r">
                        <input type="number" min="0" max={level.indices.length} step="1"
                          value={emptyKey === level.key ? '' : level.sell} onBlur={() => setEmptyKey(null)}
                          disabled={locked || disabled} aria-label={[name, level.price, t('dishShop.sale')].join(' ')}
                          className="mp-input mp-control-sm w-20 text-right"
                          onChange={e => {
                            setEmptyKey(e.target.value === '' ? level.key : null);
                            const next = new Map(edits);
                            if (e.target.value === '') next.delete(level.key);
                            else next.set(level.key, Number(e.target.value));
                            editPlan({ edits: next });
                          }} />
                      </td>
                      <td className="r">{(level.sell * level.price).toLocaleString()}</td>
                    </tr>
                  ))}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
