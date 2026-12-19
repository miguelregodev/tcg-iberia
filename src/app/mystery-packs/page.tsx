import { categoryMetadata, categoryPage } from '@/app/components/CategoryCatalog';

export const generateMetadata = categoryMetadata('mystery-packs');
export default categoryPage('mystery-packs', {
  eyebrow: 'Paquetes sorpresa',
  subtitle: 'Descubre lo inesperado con nuestros paquetes misteriosos. Llenos de sorpresas para coleccionistas aventureros.',
});
