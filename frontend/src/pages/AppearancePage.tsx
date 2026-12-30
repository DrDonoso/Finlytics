import { useTheme } from '../contexts/ThemeContext'
import type { AccentPalette, ThemeMode } from '../contexts/ThemeContext'
import type { ReactNode } from 'react'
import { useT } from '../i18n'
import { usePrivacy } from '../contexts/PrivacyContext'
import { IconSun, IconMoon, IconMonitor, IconEye, IconEyeOff } from '../components/icons'
import LanguageSelect from '../components/LanguageSelect'
import Money from '../components/Money'

export default function AppearancePage() {
  const { t } = useT()
  const { mode, setMode, palette, setPalette } = useTheme()
  const { hidden, toggle } = usePrivacy()

  const options: { value: ThemeMode; label: string; icon: ReactNode }[] = [
    { value: 'light', label: t.themeLight, icon: <IconSun size={16} /> },
    { value: 'dark',  label: t.themeDark,  icon: <IconMoon size={16} /> },
    { value: 'system', label: t.themeSystem, icon: <IconMonitor size={16} /> },
  ]

  const paletteOptions: { value: AccentPalette; label: string }[] = [
    { value: 'classic', label: t.paletteClassicBlue },
    { value: 'emerald', label: t.paletteEmerald },
    { value: 'violet', label: t.paletteViolet },
    { value: 'amber', label: t.paletteAmber },
    { value: 'contrast', label: t.paletteHighContrast },
  ]

  return (
    <div className="card settings-card">
      <h2 className="settings-section-title">{t.settingsAppearanceTitle}</h2>
      <div className="appearance-section">
        <p className="appearance-label">{t.langSelectLabel}</p>
        <LanguageSelect />
      </div>

      <div className="appearance-section">
        <p className="appearance-label">{t.settingsThemeLabel}</p>
        <div className="theme-segmented">
          {options.map(opt => (
            <button
              key={opt.value}
              type="button"
              className={`theme-seg-btn${mode === opt.value ? ' active' : ''}`}
              onClick={() => setMode(opt.value)}
              aria-pressed={mode === opt.value}
            >
              <span className="theme-seg-icon">{opt.icon}</span>
              <span>{opt.label}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="appearance-section">
        <div>
          <p className="appearance-label">{t.settingsAccentLabel}</p>
          <p className="appearance-hint">{t.settingsAccentHint}</p>
        </div>
        <div className="palette-grid">
          {paletteOptions.map(opt => (
            <button
              key={opt.value}
              type="button"
              className={`palette-option${palette === opt.value ? ' active' : ''}`}
              onClick={() => setPalette(opt.value)}
              aria-pressed={palette === opt.value}
            >
              <span>{opt.label}</span>
              <span className="palette-sample" data-palette={opt.value} aria-hidden="true">
                <span>{t.paletteExample} <Money value={125.50} signed /></span>
                <svg viewBox="0 0 120 28" fill="none">
                  <path d="M2 24 24 12 47 18 69 7 91 12 118 3" stroke="currentColor" strokeWidth="3" strokeLinejoin="round" />
                </svg>
              </span>
            </button>
          ))}
        </div>
      </div>

      <div className="appearance-section">
        <div className="privacy-toggle-row">
          <div>
            <p className="appearance-label">
              {t.settingsPrivacyLabel}
              <span className="privacy-shortcut">Alt+Shift+H</span>
            </p>
            <p className="appearance-hint">{t.settingsPrivacyHint}</p>
          </div>
          <button
            type="button"
            className={`privacy-switch${hidden ? ' active' : ''}`}
            onClick={toggle}
            aria-pressed={hidden}
          >
            {hidden ? <IconEyeOff size={16} /> : <IconEye size={16} />}
            <span>{hidden ? t.privacyStateHidden : t.privacyStateVisible}</span>
          </button>
        </div>
      </div>
    </div>
  )
}
