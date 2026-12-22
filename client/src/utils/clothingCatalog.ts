/** 服饰图鉴的资料。资料里的 16 个部位分成四大类，名字见 handbook.living.groups */
import data from '@/data/handbook/clothing.json';
import { createLivingCatalog, type LivingCatalogData, type LivingGroup } from './livingCatalog';

const GROUPS: readonly LivingGroup[] = [
  { id: 'wear', kinds: ['tops', 'bottoms', 'one-pieces', 'footwear', 'socks'] },
  {
    id: 'accessories',
    kinds: ['headwear', 'face-accessories', 'ear-accessories', 'hand-accessories', 'back-accessories', 'handhelds'],
  },
  { id: 'looks', kinds: ['hairstyle', 'eyes', 'brows', 'skin-tone'] },
  { id: 'tools', kinds: ['tools'] },
];

export const clothingCatalog = createLivingCatalog('clothing', data as unknown as LivingCatalogData, GROUPS);
