import { categoryMetadata, categoryPage } from '@/app/components/CategoryCatalog';

export const generateMetadata = categoryMetadata('raw');
export default categoryPage('raw', {
  eyebrow: 'Cartas sin clasificar',
  subtitle: 'Cartas individuales Raw (sin clasificar). Cartas auténticas en perfecto estado.',
});
