import { categoryMetadata, categoryPage } from '@/app/components/CategoryCatalog';

export const generateMetadata = categoryMetadata('accesorios');
export default categoryPage('accesorios', {
  eyebrow: 'Accesorios',
  subtitle: 'Accesorios para proteger y organizar tu colección de cartas.',
  showLanguageFlag: false,
});
