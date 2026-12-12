import { createContext, useContext, useState, type ReactNode } from 'react';
import { TRANSLATIONS, type LangCode } from '../i18n/translations';

interface LanguageContextValue {
  lang: LangCode;
  setLang: (lang: LangCode) => void;
  t: (typeof TRANSLATIONS)[LangCode];
}

const LANG_KEY = 'crowdguard_lang';

const LanguageContext = createContext<LanguageContextValue | null>(null);

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<LangCode>(() => {
    const saved = localStorage.getItem(LANG_KEY);
    if (saved === 'en' || saved === 'hi' || saved === 'mr') return saved;
    return 'en';
  });

  const setLang = (next: LangCode) => {
    setLangState(next);
    localStorage.setItem(LANG_KEY, next);
  };

  return (
    <LanguageContext.Provider value={{ lang, setLang, t: TRANSLATIONS[lang] }}>
      {children}
    </LanguageContext.Provider>
  );
}

export function useLanguage(): LanguageContextValue {
  const ctx = useContext(LanguageContext);
  if (!ctx) {
    throw new Error('useLanguage must be used inside LanguageProvider');
  }
  return ctx;
}

export function LanguageSwitcher() {
  const { lang, setLang } = useLanguage();
  const options: Array<{ code: LangCode; label: string }> = [
    { code: 'en', label: 'EN' },
    { code: 'hi', label: 'हिं' },
    { code: 'mr', label: 'मर' },
  ];

  return (
    <div
      className="inline-flex rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-0.5"
      role="group"
      aria-label="Language"
    >
      {options.map((opt) => (
        <button
          key={opt.code}
          type="button"
          onClick={() => setLang(opt.code)}
          className={`min-h-[34px] rounded-md px-2.5 text-xs font-semibold ${
            lang === opt.code
              ? 'bg-[#1D4ED8] text-white'
              : 'text-[#475569] hover:text-[#0F172A]'
          }`}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}
