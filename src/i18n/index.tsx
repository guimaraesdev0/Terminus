import React, { createContext, useContext, useEffect, useState, useCallback, useMemo } from 'react';
import type { SupportedLocale, I18nContextValue } from './types';
import { en, type Translations } from './locales/en';
import { ptBR } from './locales/ptBR';
import { getBehaviorSettings, setBehaviorSettings } from '../utils/behaviorService';

export * from './types';
export * from './flags';

const DICTIONARIES: Record<SupportedLocale, Translations> = {
  en,
  'pt-BR': ptBR
};

let currentAppLocale: SupportedLocale = 'en';
const localeSubscribers = new Set<(locale: SupportedLocale) => void>();

export function getCurrentLocale(): SupportedLocale {
  return currentAppLocale;
}

export function subscribeToLocale(fn: (locale: SupportedLocale) => void): () => void {
  localeSubscribers.add(fn);
  fn(currentAppLocale);
  return () => {
    localeSubscribers.delete(fn);
  };
}

function notifyLocaleSubscribers(locale: SupportedLocale) {
  currentAppLocale = locale;
  localeSubscribers.forEach((fn) => {
    try {
      fn(locale);
    } catch (err) {
      console.error('Error in locale listener:', err);
    }
  });
}

/**
 * Global translation resolver
 */
export function translate(
  key: string,
  params?: Record<string, string | number>,
  locale: SupportedLocale = currentAppLocale
): string {
  const dict = DICTIONARIES[locale] || DICTIONARIES['en'];
  const fallbackDict = DICTIONARIES['en'];

  const segments = key.split('.');
  let current: any = dict;
  let fallback: any = fallbackDict;

  for (const segment of segments) {
    current = current ? current[segment] : undefined;
    fallback = fallback ? fallback[segment] : undefined;
  }

  let text = typeof current === 'string' ? current : typeof fallback === 'string' ? fallback : key;

  if (params && typeof text === 'string') {
    Object.entries(params).forEach(([paramKey, paramVal]) => {
      text = text.replace(new RegExp(`\\{${paramKey}\\}`, 'g'), String(paramVal));
    });
  }

  return text;
}

const I18nContext = createContext<I18nContextValue>({
  locale: 'en',
  setLocale: async () => {},
  t: (key, params) => translate(key, params, 'en')
});

export const I18nProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [locale, setLocaleState] = useState<SupportedLocale>(currentAppLocale);

  // Initialize from persisted settings
  useEffect(() => {
    let mounted = true;
    getBehaviorSettings()
      .then((settings) => {
        if (!mounted) return;
        const savedLocale = (settings as any)?.language;
        if (savedLocale === 'pt-BR' || savedLocale === 'en') {
          notifyLocaleSubscribers(savedLocale);
          setLocaleState(savedLocale);
        }
      })
      .catch((err) => {
        console.warn('Could not read saved language from settings, using default en:', err);
      });

    return () => {
      mounted = false;
    };
  }, []);

  const setLocale = useCallback(async (newLocale: SupportedLocale) => {
    notifyLocaleSubscribers(newLocale);
    setLocaleState(newLocale);
    try {
      await setBehaviorSettings({ language: newLocale });
    } catch (err) {
      console.error('Failed to save language setting:', err);
    }
  }, []);

  const t = useCallback(
    (key: string, params?: Record<string, string | number>) => {
      return translate(key, params, locale);
    },
    [locale]
  );

  const contextValue = useMemo<I18nContextValue>(
    () => ({
      locale,
      setLocale,
      t
    }),
    [locale, setLocale, t]
  );

  return <I18nContext.Provider value={contextValue}>{children}</I18nContext.Provider>;
};

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}

export const useTranslation = useI18n;
