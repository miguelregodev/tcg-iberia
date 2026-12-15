import { categoryMetadata, categoryPage } from '@/app/components/CategoryCatalog';

export const generateMetadata = categoryMetadata('etbs');
export default categoryPage('etbs', {
  eyebrow: 'Sets de entrenador',
  subtitle: 'Todo lo que necesitas para jugar como un profesional. Incluye sobres, accesorios y cartas promo exclusivas.',
});
