import type { SupportedLanguage } from '../../store/settingsStore';
import type { CatalogLocaleBundle } from './types';
import { ruCatalog } from './ru';
import { esCatalog } from './es';
import { zhCatalog } from './zh';
import { frCatalog } from './fr';
import { jaCatalog } from './ja';
import { deCatalog } from './de';
import { ptCatalog } from './pt';

export type {
  LocalizedGroupTranslation,
  LocalizedSubgenreTranslation,
  LocalizedNativeCategoryTranslation,
  CatalogLocaleBundle,
} from './types';

export const CATALOG_LOCALES: Partial<Record<SupportedLanguage, CatalogLocaleBundle>> = {
  ru: ruCatalog,
  es: esCatalog,
  zh: zhCatalog,
  fr: frCatalog,
  ja: jaCatalog,
  de: deCatalog,
  pt: ptCatalog,
};

export function getCatalogLocaleBundle(language: SupportedLanguage): CatalogLocaleBundle | undefined {
  if (language === 'en') return undefined;
  return CATALOG_LOCALES[language];
}
