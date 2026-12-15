import { categoryMetadata, categoryPage } from '@/app/components/CategoryCatalog';

export const generateMetadata = categoryMetadata('booster-boxes');
export default categoryPage('booster-boxes', {
  eyebrow: 'Cajas selladas',
  subtitle: 'Cajas selladas con todos los sobres de la expansión. La opción preferida por coleccionistas serios.',
});
