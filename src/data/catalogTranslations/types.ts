export interface LocalizedGroupTranslation {
  title: string;
  subtitle: string;
}

export interface LocalizedSubgenreTranslation {
  category: string;
  tagline: string;
  description: string;
  tags: string[];
}

export interface LocalizedNativeCategoryTranslation {
  title?: string;
  description: string;
  tags: string[];
}

export interface CatalogLocaleBundle {
  groups: Record<string, LocalizedGroupTranslation>;
  subgenres: Record<string, LocalizedSubgenreTranslation>;
  nativeCategories: Record<string, LocalizedNativeCategoryTranslation>;
  nativeFallbackDescription: string;
  nativeFallbackTags: [string, string, string];
}
