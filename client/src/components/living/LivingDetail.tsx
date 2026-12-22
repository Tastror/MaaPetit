import { Fragment } from 'react';
import { Store } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  CRAFT_WAY,
  GLENN_WAY,
  livingGiftReactions,
  livingItemName,
  livingLabel,
  livingMaterialName,
  livingWays,
  type LivingCatalog,
  type LivingItem,
} from '@/utils/livingCatalog';
import { handbookName } from '@/utils/handbook';
import { neighbors } from '@/utils/handbookNeighbors';
import { GIFT_REACTIONS } from '@/utils/neighborGifts';
import { HandbookHero, HandbookLink, HandbookSection } from '../handbook/HandbookUI';
import { livingWayLabel } from './livingCardInfo';

/** 一件家具或服饰的详情：基本信息、怎么获得、同套组的物品、友邻的反应 */
export function LivingDetail({ catalog, item, owned, onToggle, onOpen, onSearchAggregator, onJumpToNeighbor }: {
  catalog: LivingCatalog;
  item: LivingItem;
  owned: ReadonlySet<string>;
  onToggle: (id: string) => void;
  onOpen: (id: string) => void;
  onSearchAggregator?: (query: string) => void;
  onJumpToNeighbor?: (id: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? i18n.language;
  const text = (value: string) => livingLabel(value, language);
  const id = String(item.id);
  const isOwned = owned.has(id);
  const members = item.set ? catalog.sets.get(item.set) ?? [] : [];
  const facts: [string, string][] = [
    [t('handbook.living.kind'), [text(catalog.kindName(item.kind)), ...(item.sub ? [text(item.sub)] : [])].join(' · ')],
    ...(item.size ? [[t('handbook.living.size'), t('handbook.living.sizeValue', { width: item.size[0], depth: item.size[1] })] as [string, string]] : []),
    ...(item.colors ? [[t('handbook.living.color'), item.colors.map(text).join(' · ')] as [string, string]] : []),
    ...(item.materials ? [[t('handbook.living.material'), item.materials.map(text).join(' · ')] as [string, string]] : []),
    ...(item.styles ? [[t('handbook.living.style'), item.styles.map(text).join(' · ')] as [string, string]] : []),
    ...(item.sell !== undefined ? [[t('handbook.living.sell'), t('handbook.coinsAmount', { price: item.sell })] as [string, string]] : []),
  ];
  const reactions = GIFT_REACTIONS
    .map((reaction) => ({
      reaction,
      neighbors: neighbors.filter((neighbor) => livingGiftReactions(catalog, item, neighbor.id).includes(reaction)),
    }))
    .filter((group) => group.neighbors.length > 0);

  return (
    <div key={id} className="space-y-4" data-living-detail={id}>
      <HandbookHero name={livingItemName(item, language)} icon={item.name}>
        <p className="text-sm text-text-secondary">
          {[t(`handbook.living.qualities.${item.quality}`), ...(item.dye ? [t('handbook.living.dye')] : [])].join(' · ')}
        </p>
        <button type="button" onClick={() => onToggle(id)} aria-pressed={isOwned} className="mp-btn mp-btn-sm">
          {t(isOwned ? 'handbook.labels.owned' : 'handbook.markOwned')}
        </button>
      </HandbookHero>

      <HandbookSection title={t('handbook.living.howToGet')}>
        <ul className="space-y-2">
          {livingWays(item).map((way) => (
            <li key={way} className="flex flex-wrap items-center gap-2 text-sm" data-living-way={way}>
              <span className="font-semibold text-text-primary">{livingWayLabel(way, language, t)}</span>
              {way === CRAFT_WAY && Object.entries(item.craft ?? {}).map(([material, count]) => {
                const name = catalog.materialName(material);
                return (
                  <HandbookLink key={material} icon={name}>
                    {livingMaterialName(name, language)} ×{count}
                  </HandbookLink>
                );
              })}
              {way === GLENN_WAY && (
                <>
                  <span className="tabular-nums text-text-secondary">{t('handbook.coinsAmount', { price: item.glenn })}</span>
                  {onSearchAggregator && (
                    <button
                      type="button"
                      className="mp-btn mp-btn-sm"
                      onClick={() => onSearchAggregator(item.name)}
                    >
                      <Store size={14} />
                      <span>{t('handbook.living.findSeller')}</span>
                    </button>
                  )}
                </>
              )}
              {way !== GLENN_WAY && way !== CRAFT_WAY && item.price !== undefined && item.currency && (
                <span className="tabular-nums text-text-secondary">{item.price} {text(item.currency)}</span>
              )}
            </li>
          ))}
        </ul>
      </HandbookSection>

      <HandbookSection title={t('handbook.living.facts')}>
        <dl className="grid grid-cols-2 gap-2 md:grid-cols-3">
          {facts.map(([label, value]) => (
            <div key={label} className="rounded-md border border-border bg-bg-canvas p-2.5">
              <dt className="text-xs text-text-secondary">{label}</dt>
              <dd className="mt-0.5 text-sm font-semibold text-text-primary">{value}</dd>
            </div>
          ))}
        </dl>
      </HandbookSection>

      {item.set && members.length > 1 && (
        <HandbookSection title={`${t('handbook.living.set')} · ${text(item.set)}`}>
          <p className="text-sm">
            {t('handbook.collectedCount', { count: members.filter((member) => owned.has(String(member.id))).length, total: members.length })}
          </p>
          <div className="flex flex-wrap gap-2">
            {members.map((member) => (
              <HandbookLink key={member.id} icon={member.name} active={member.id === item.id} onClick={() => onOpen(String(member.id))}>
                {livingItemName(member, language)} {owned.has(String(member.id)) && '✓'}
              </HandbookLink>
            ))}
          </div>
        </HandbookSection>
      )}

      {reactions.length > 0 && (
        <HandbookSection title={t('handbook.living.neighbors')}>
          <dl className="space-y-2 text-sm">
            {reactions.map((group) => (
              <Fragment key={group.reaction}>
                <dt className="text-xs text-text-secondary">{t(`handbook.${group.reaction}`)}</dt>
                <dd className="flex flex-wrap gap-2">
                  {group.neighbors.map((neighbor) => (
                    <HandbookLink key={neighbor.id} onClick={onJumpToNeighbor && (() => onJumpToNeighbor(neighbor.id))}>
                      {handbookName(neighbor.names, language)}
                    </HandbookLink>
                  ))}
                </dd>
              </Fragment>
            ))}
          </dl>
          <p className="text-xs text-text-secondary">{t('handbook.living.neighborsHint')}</p>
        </HandbookSection>
      )}
    </div>
  );
}
