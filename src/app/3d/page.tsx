import { categoryMetadata, categoryPage } from '@/app/components/CategoryCatalog';

export const generateMetadata = categoryMetadata('3d');
export default categoryPage('3d', {
  eyebrow: '3D - Figuras',
  subtitle: 'Descubre nuestro catálogo de productos impresos por nosotros en 3D.',
  showLanguageFlag: false,
});
