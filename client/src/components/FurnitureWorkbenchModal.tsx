/** 「家具」页面：第一个页签是家具图鉴。家具自己的功能以后作为页签加在这里（extraTabs） */
import { useTranslation } from 'react-i18next';
import { furnitureCatalog } from '@/utils/furnitureCatalog';
import { LivingHandbook, type LivingPageProps } from './living/LivingHandbook';

export function FurnitureWorkbenchModal(props: LivingPageProps) {
  const { t } = useTranslation();
  return (
    <LivingHandbook
      {...props}
      catalog={furnitureCatalog}
      title={t('handbook.living.furniture')}
      browseLabel={t('handbook.living.furnitureTab')}
      pillLabel={t('handbook.living.furniturePill')}
    />
  );
}
