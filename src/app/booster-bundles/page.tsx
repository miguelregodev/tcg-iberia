import { categoryMetadata, categoryPage } from '@/app/components/CategoryCatalog';

export const generateMetadata = categoryMetadata('booster-bundles');
export default categoryPage('booster-bundles', {
  eyebrow: 'Packs de varios sobres',
  subtitle: 'Bundles que combinan varios sobres en un solo pack — la forma más cómoda de empezar tu colección.',
});
