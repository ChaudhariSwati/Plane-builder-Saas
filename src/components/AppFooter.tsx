import { useI18n } from '../I18nContext';
import type { AppLanguage } from '../lib/i18n';

interface AppFooterProps {
  companyName?: string;
}

export function AppFooter({ companyName }: AppFooterProps) {
  const { lang, setLang, t, languages } = useI18n();
  const year = new Date().getFullYear();

  return (
    <footer className="app-footer">
      <div className="app-footer-left">
        <span>© {year} {companyName || 'Panel Builder'}</span>
        <span className="app-footer-sep" aria-hidden="true">·</span>
        <span className="muted">{t('footer.tagline')}</span>
      </div>

      <label className="app-lang-picker" htmlFor="app-language-select">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="10" />
          <path d="M2 12h20" />
          <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
        </svg>
        <span className="app-lang-label">{t('footer.language')}</span>
        <select
          id="app-language-select"
          value={lang}
          aria-label={t('footer.language')}
          onChange={(e) => setLang(e.target.value as AppLanguage)}
        >
          {languages.map((opt) => (
            <option key={opt.code} value={opt.code}>
              {opt.code === 'en' ? opt.nativeName : `${opt.nativeName} (${opt.englishName})`}
            </option>
          ))}
        </select>
      </label>
    </footer>
  );
}
