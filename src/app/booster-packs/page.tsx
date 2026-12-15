import { categoryMetadata, categoryPage } from '@/app/components/CategoryCatalog';

export const generateMetadata = categoryMetadata('booster-packs');
export default categoryPage('booster-packs', {
  eyebrow: 'Sobres individuales',
  subtitle: 'Sobres sueltos para coleccionistas. Cartas oficiales, listos para abrir.',
});
