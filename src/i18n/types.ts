import type { SupportedLocale } from '../domain/settings';

export type { SupportedLocale };

export interface I18nContextValue {
  locale: SupportedLocale;
  setLocale: (locale: SupportedLocale) => Promise<void>;
  t: (key: string, params?: Record<string, string | number>) => string;
}
