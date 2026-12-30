/**
 * The shell's navigation state follows the route: the drawer closes once a
 * link lands on another page, and a nav group unfolds when one of its routes
 * becomes active yet stays foldable by hand while the visitor is on it. A
 * failing investments connection keeps its link and flags it instead.
 */
import { QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import Layout from './Layout'
import { createQueryClient } from '../api/queryClient'
import { ThemeProvider } from '../contexts/ThemeContext'
import { handlers } from '../demo/handlers'
import { COMPACT_NAV_QUERY } from '../hooks/useMediaQuery'
import { LanguageProvider } from '../i18n'
import AppearancePage from '../pages/AppearancePage'
import { WhatsNewLayout } from '../whatsNew/WhatsNewLayout'

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({
    loading: false, initialized: true, authenticated: true, username: 'demo',
    onSetupSuccess: vi.fn(), onLoginSuccess: vi.fn(), onLogout: vi.fn(),
  }),
  AuthProvider: ({ children }: { children: React.ReactNode }) => children,
}))

const server = setupServer(...handlers)

beforeAll(() => server.listen({ onUnhandledFrame: 'bypass' }))
afterAll(() => server.close())

let realMatchMedia: typeof window.matchMedia
beforeEach(() => { realMatchMedia = window.matchMedia })
afterEach(() => {
  window.matchMedia = realMatchMedia
  localStorage.removeItem('finlytics_lang')
  server.resetHandlers()
})

function emulateCompactViewport() {
  window.matchMedia = ((query: string) => ({
    matches: query === COMPACT_NAV_QUERY,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as typeof window.matchMedia
}

function renderShell(path = '/') {
  const view = render(
    <QueryClientProvider client={createQueryClient()}>
      <ThemeProvider>
        <LanguageProvider>
          <MemoryRouter initialEntries={[path]}>
            <Routes>
              <Route element={<WhatsNewLayout />}>
                <Route path="/" element={<Layout />}>
                  <Route index element={<p>home</p>} />
                  <Route path="settings/appearance" element={<AppearancePage />} />
                  <Route path="*" element={<p>page</p>} />
                </Route>
              </Route>
            </Routes>
          </MemoryRouter>
        </LanguageProvider>
      </ThemeProvider>
    </QueryClientProvider>,
  )
  const sidebar = view.container.querySelector<HTMLElement>('aside#app-sidebar')!
  return { ...view, sidebar }
}

describe('the signed-in footer', () => {
  it('keeps the installed version on the button and opens the history with the available release', async () => {
    let requests = 0
    server.use(http.get('/api/version', () => {
      requests++
      return HttpResponse.json({
        version: '0.1.0', image_tag: '20260716', built_at: null, latest_version: '20260716.02', update_status: 'available',
      })
    }))
    const { sidebar } = renderShell()
    const button = await within(sidebar).findByRole('button', {
      name: "Version 20260716 · Available: 20260716.02 · See what's new",
    })
    expect(button).toHaveTextContent(/^Version 20260716$/)
    expect(button).toHaveAttribute('aria-haspopup', 'dialog')
    expect(button.querySelector('.wn-version-dot')).toHaveAttribute('data-state', 'available')
    await userEvent.click(button)
    const dialog = await screen.findByRole('dialog', { name: "What's new" })
    expect(dialog).toHaveTextContent('Version 20260716 · Available: 20260716.02')
    expect(dialog).toHaveTextContent('Everything that has come to Finlytics')
    expect(requests).toBe(1)
  })

  it.each([
    [null, 'local', '0.1.0 (local) · Local build, not checked for updates'],
    ['20260716', 'unknown', '20260716 · Could not check the latest version'],
  ] as const)('keeps the history available for a %s image without a comparison', async (tag, status, text) => {
    server.use(http.get('/api/version', () => HttpResponse.json({
      version: '0.1.0', image_tag: tag, built_at: null, latest_version: null, update_status: status,
    })))
    renderShell()
    const button = await screen.findByRole('button', { name: `Version ${text} · See what's new` })
    expect(button.querySelector('.wn-version-dot')).toHaveAttribute('data-state', status)
    await userEvent.click(button)
    expect(await screen.findByRole('dialog')).toHaveTextContent(text)
  })

  it('changes and remembers the language from Appearance instead of the sidebar', async () => {
    const { sidebar } = renderShell('/settings/appearance')
    expect(within(sidebar).queryByRole('button', { name: /Language:/ })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Language: English' }))
    await userEvent.click(screen.getByRole('option', { name: 'Español' }))
    expect(screen.getByRole('button', { name: 'Idioma: Español' })).toHaveFocus()
    expect(within(sidebar).getByRole('link', { name: 'Apariencia e idioma' })).toHaveAttribute('aria-current', 'page')
    expect(localStorage.getItem('finlytics_lang')).toBe('es')
  })
})

describe('the mobile drawer', () => {
  it('closes once a link lands on another page', async () => {
    emulateCompactViewport()
    const { container, sidebar } = renderShell()

    fireEvent.click(container.querySelector('.hamburger-btn')!)
    expect(sidebar).toHaveClass('mobile-open')

    fireEvent.click(sidebar.querySelector('a[href="/mortgage"]')!)

    await screen.findByText('page')
    expect(sidebar).not.toHaveClass('mobile-open')
  })

  it('closes on Escape', () => {
    emulateCompactViewport()
    const { container, sidebar } = renderShell()

    fireEvent.click(container.querySelector('.hamburger-btn')!)
    expect(sidebar).toHaveClass('mobile-open')

    fireEvent.keyDown(window, { key: 'Escape' })
    expect(sidebar).not.toHaveClass('mobile-open')
    expect(sidebar).toHaveAttribute('inert')
    expect(container.querySelector('.bottom-nav button')).toHaveFocus()
  })
})

describe('a nav group', () => {
  it('unfolds when its route becomes active and can be folded while on it', async () => {
    emulateCompactViewport()
    const { sidebar } = renderShell()
    const section = sidebar.querySelector<HTMLElement>('[data-prefetch="/finances"]')!
    const arrow = section.closest('.sidebar-section-header')!
      .querySelector<HTMLElement>('.sidebar-section-arrow-btn')!
    const transactionsLink = () => sidebar.querySelector('a[href="/transactions"]')

    expect(arrow).toHaveAttribute('aria-expanded', 'false')
    expect(transactionsLink()).toBeNull()

    fireEvent.click(section)
    await screen.findByText('page')
    expect(arrow).toHaveAttribute('aria-expanded', 'true')
    expect(transactionsLink()).not.toBeNull()

    fireEvent.click(arrow)
    expect(arrow).toHaveAttribute('aria-expanded', 'false')
    expect(transactionsLink()).toBeNull()

    // Opening the section it is already on does not undo the visitor's choice
    await act(async () => { fireEvent.click(section) })
    expect(arrow).toHaveAttribute('aria-expanded', 'false')

    // Leaving and coming back unfolds it again
    fireEvent.click(sidebar.querySelector('.sidebar-nav a[href="/"]')!)
    await screen.findByText('home')
    fireEvent.click(section)
    await screen.findByText('page')
    expect(arrow).toHaveAttribute('aria-expanded', 'true')
  })

  it('exposes the active settings page and does not nest Rules inside Rules', () => {
    const { sidebar } = renderShell('/settings/appearance')
    expect(sidebar.querySelector('a[href="/settings/appearance"]')).toHaveAttribute('aria-current', 'page')
    expect(sidebar.querySelector('a[href="/settings/rules"]')).not.toBeNull()
  })
})

describe('an investments connection', () => {
  const indexaLink = (sidebar: HTMLElement) =>
    sidebar.querySelector<HTMLElement>('a[href="/investments/indexa-capital"]')

  it('stays in the sidebar with a warning when its provider is failing', async () => {
    server.use(http.get('/api/investments/connections', () => HttpResponse.json([{
      id: 1,
      plugin_id: 'indexa-capital',
      status: 'error',
      account_label_masked: null,
      created_at: '2024-01-01T00:00:00Z',
      last_synced_at: null,
    }])))
    const { sidebar } = renderShell('/investments')

    await waitFor(() => expect(indexaLink(sidebar)).not.toBeNull())
    const link = indexaLink(sidebar)!
    expect(link.querySelector('.nav-alert')).not.toBeNull()
    expect(link.querySelector('.sr-only')?.textContent).toMatch(/Connection error|Conexión con errores/)
  })

  it('shows no warning while the connection is healthy', async () => {
    const { sidebar } = renderShell('/investments')

    await waitFor(() => expect(indexaLink(sidebar)).not.toBeNull())
    expect(indexaLink(sidebar)!.querySelector('.nav-alert')).toBeNull()
  })
})
