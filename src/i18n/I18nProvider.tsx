import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { AppLanguage } from '../types/inspection';
import { formatTranslation, type TranslationKey } from './translations';

export const LANG_STORAGE_KEY = '@inspectai:v2:lang';

export interface I18nContextValue {
  lang: AppLanguage;
  hydrated: boolean;
  setLang: (next: AppLanguage) => void;
  toggleLang: () => void;
  t: (
    key: TranslationKey | string,
    vars?: Record<string, string | number>
  ) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

function isValidLang(value: unknown): value is AppLanguage {
  return value === 'en' || value === 'vi';
}

async function readStoredLanguage(): Promise<AppLanguage | null> {
  if (Platform.OS === 'web') {
    if (typeof window === 'undefined') {
      return null;
    }
    try {
      const value = window.localStorage?.getItem(LANG_STORAGE_KEY);
      if (isValidLang(value)) {
        return value;
      }
    } catch {
      // Fallback to AsyncStorage below
    }
  }

  try {
    const stored = await AsyncStorage.getItem(LANG_STORAGE_KEY);
    if (isValidLang(stored)) {
      return stored;
    }
  } catch {
    // Storage unavailable (private mode / SSR)
  }

  return null;
}

async function writeStoredLanguage(lang: AppLanguage): Promise<void> {
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    try {
      window.localStorage?.setItem(LANG_STORAGE_KEY, lang);
    } catch {
      // Ignore storage quota or sandbox restrictions
    }
  }

  try {
    await AsyncStorage.setItem(LANG_STORAGE_KEY, lang);
  } catch {
    // Ignore AsyncStorage write failures
  }
}

export interface I18nProviderProps {
  children: React.ReactNode;
  initialLang?: AppLanguage;
}

function readStoredLanguageSync(): AppLanguage | null {
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    try {
      const value = window.localStorage?.getItem(LANG_STORAGE_KEY);
      if (isValidLang(value)) {
        return value;
      }
    } catch {
      return null;
    }
  }
  return null;
}

export function I18nProvider({
  children,
  initialLang = 'vi',
}: I18nProviderProps): React.JSX.Element {
  const [lang, setLangState] = useState<AppLanguage>(
    () => readStoredLanguageSync() ?? initialLang
  );
  const [hydrated, setHydrated] = useState<boolean>(false);

  useEffect(() => {
    let active = true;
    void readStoredLanguage().then((saved) => {
      if (!active) return;
      if (saved) {
        setLangState(saved);
      }
      setHydrated(true);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') {
      return;
    }
    document.documentElement.lang = lang;
  }, [lang]);

  const setLang = useCallback((next: AppLanguage) => {
    if (!isValidLang(next)) return;
    setLangState(next);
    void writeStoredLanguage(next);
  }, []);

  const toggleLang = useCallback(() => {
    setLangState((prev) => {
      const next: AppLanguage = prev === 'en' ? 'vi' : 'en';
      void writeStoredLanguage(next);
      return next;
    });
  }, []);

  const t = useCallback(
    (key: TranslationKey | string, vars?: Record<string, string | number>) =>
      formatTranslation(lang, key, vars),
    [lang]
  );

  const value = useMemo<I18nContextValue>(
    () => ({
      lang,
      hydrated,
      setLang,
      toggleLang,
      t,
    }),
    [lang, hydrated, setLang, toggleLang, t]
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

/**
 * Access InspectAI v2.0 bilingual (EN / VI) translations and language controls.
 * Safe outside a provider (defaults to English during isolated unit tests / SSR).
 */
export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (ctx) {
    return ctx;
  }
  return {
    lang: 'vi',
    hydrated: false,
    setLang: () => undefined,
    toggleLang: () => undefined,
    t: (key, vars) => formatTranslation('vi', key, vars),
  };
}
