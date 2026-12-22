/** 「服饰」页面：第一个页签是服饰图鉴。服饰自己的功能以后作为页签加在这里（extraTabs） */
import { useTranslation } from 'react-i18next';
import { clothingCatalog } from '@/utils/clothingCatalog';
import { LivingHandbook, type LivingPageProps } from './living/LivingHandbook';

export function ClothingWorkbenchModal(props: LivingPageProps) {
  const { t } = useTranslation();
  return (
    <LivingHandbook
      {...props}
      catalog={clothingCatalog}
      title={t('handbook.living.clothing')}
      browseLabel={t('handbook.living.clothingTab')}
      pillLabel={t('handbook.living.clothingPill')}
    />
  );
}
