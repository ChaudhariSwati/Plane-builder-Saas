import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  INDIAN_LANGUAGES,
  loadSavedLang,
  saveLang,
  translate,
  type AppLanguage,
  type LanguageOption,
  type TranslationKey,
} from './lib/i18n';

interface I18nContextValue {
  lang: AppLanguage;
  setLang: (next: AppLanguage) => void;
  t: (key: TranslationKey, fallback?: string) => string;
  languages: LanguageOption[];
}

const I18nContext = createContext<I18nContextValue | null>(null);

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const [lang, setLangState] = useState<AppLanguage>(() => loadSavedLang());

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const setLang = useCallback((next: AppLanguage) => {
    setLangState(next);
    saveLang(next);
  }, []);

  const t = useCallback((key: TranslationKey, fallback?: string) => translate(lang, key, fallback), [lang]);

  const value = useMemo<I18nContextValue>(
    () => ({ lang, setLang, t, languages: INDIAN_LANGUAGES }),
    [lang, setLang, t],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error('useI18n must be used within I18nProvider');
  return ctx;
}

export function useOptionalI18n(): I18nContextValue | null {
  return useContext(I18nContext);
}
