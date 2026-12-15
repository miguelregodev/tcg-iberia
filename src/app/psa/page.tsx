import { categoryMetadata, categoryPage } from '@/app/components/CategoryCatalog';

export const generateMetadata = categoryMetadata('psa');
export default categoryPage('psa', {
  eyebrow: 'Cartas clasificadas',
  subtitle: 'Colecciones de cartas clasificadas por PSA. Cartas auténticas y certificadas.',
});
