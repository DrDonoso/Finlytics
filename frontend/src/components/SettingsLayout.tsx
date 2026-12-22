import { Outlet, useLocation } from 'react-router'
import { useT } from '../i18n'

export default function SettingsLayout() {
  const { t } = useT()
  const { pathname } = useLocation()
  const titles: Record<string, string> = {
    accounts: t.settingsSubAccounts, tags: t.settingsSubTags, categories: t.settingsSubCategories,
    rules: t.navRules, appearance: t.settingsSubAppearance, backup: t.settingsSubBackup,
    connectors: t.settingsSubConnectors, notifications: t.settingsSubNotifications,
    assistant: t.settingsSubAssistant, security: t.settingsSubSecurity, about: t.settingsSubAbout,
  }
  const title = titles[pathname.split('/')[2]]

  return (
    <main className="settings-page">
      <div className="settings-container">
        <h1 className="settings-heading">{t.navSettings}{title && <> <span className="settings-separator">/</span> {title}</>}</h1>
        <Outlet />
      </div>
    </main>
  )
}
