/** Guarantees of the react-query data layer that a component test would not
 *  notice by itself: a badge that disagrees with its dropdown, a count left over
 *  from an earlier keystroke, or one user's cached figures surviving into the
 *  next session. None of these throw — they just show the wrong number.
 */
import { focusManager, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createQueryClient } from '../api/queryClient'
import type { NotificationOut } from '../api/types'
import RuleFormModal from '../components/RuleFormModal'
import { AuthProvider, useAuth } from '../contexts/AuthContext'
import App from '../App'
import { NotificationsProvider, useNotifications } from '../contexts/NotificationsContext'
import { LanguageProvider } from '../i18n'
import en from '../i18n/en'
import { VersionLabel } from '../whatsNew/VersionLabel'

const client = vi.hoisted(() => ({
  createRule: vi.fn(),
  applyRule: vi.fn(),
  previewRule: vi.fn(),
  getNotifications: vi.fn(),
  getUnreadCount: vi.fn(),
  getAuthStatus: vi.fn(),
  getAppVersion: vi.fn(),
  getMe: vi.fn(),
  logout: vi.fn(),
  registerOn401Handler: vi.fn(),
}))

vi.mock('../api/client', async importOriginal => ({
  ...(await importOriginal<object>()),
  ...client,
}))

beforeEach(() => {
  vi.resetAllMocks()
  localStorage.setItem('finlytics_lang', 'en')
})

afterEach(() => localStorage.clear())

function renderWithClient(ui: ReactNode, queryClient = createQueryClient()) {
  render(
    <QueryClientProvider client={queryClient}>
      <LanguageProvider>{ui}</LanguageProvider>
    </QueryClientProvider>,
  )
  return queryClient
}

it('checks hourly while visible, drops a stale success on failure and catches up on focus', async () => {
  const hour = 60 * 60_000
  const build = { version: '0.1.0', image_tag: '20260716', built_at: null }
  client.getAppVersion
    .mockResolvedValueOnce({ ...build, latest_version: '20260716', update_status: 'current' })
    .mockRejectedValueOnce(new TypeError('offline'))
    .mockResolvedValueOnce({ ...build, latest_version: '20260717', update_status: 'available' })
  vi.useFakeTimers()
  const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
  try {
    focusManager.setFocused(true)
    renderWithClient(<VersionLabel onOpen={vi.fn()} />)
    const button = screen.getByRole('button')
    expect(button).toHaveAccessibleName(/Checking for updates/)
    await advance(hour - 1)
    expect(button).toHaveAccessibleName(/Version 20260716 · Up to date/)
    expect(client.getAppVersion).toHaveBeenCalledOnce()
    await advance(2)
    expect(button).toHaveAccessibleName(/Version 20260716 · Could not check/)
    focusManager.setFocused(false)
    await advance(hour)
    expect(client.getAppVersion).toHaveBeenCalledTimes(2)
    focusManager.setFocused(true)
    await advance(2)
    expect(button).toHaveAccessibleName(/Available: 20260717/)
  } finally {
    focusManager.setFocused(undefined)
    vi.useRealTimers()
  }
})

it.each(['offline', 'malformed', 'profile'])('does not offer first-time setup after a failed startup (%s)', async failure => {
  if (failure === 'offline') client.getAuthStatus.mockRejectedValueOnce(new TypeError())
  if (failure === 'malformed') client.getAuthStatus.mockResolvedValueOnce({ authenticated: false })
  if (failure === 'profile') {
    client.getAuthStatus.mockResolvedValueOnce({ initialized: true, authenticated: true })
    client.getMe.mockRejectedValueOnce(new TypeError())
  }
  client.getAuthStatus.mockResolvedValueOnce({ initialized: true, authenticated: false })
  const user = userEvent.setup()
  renderWithClient(<App />)
  expect(await screen.findByRole('alert')).toHaveTextContent(en.startupUnavailable)
  expect(screen.queryByText(en.authSetupTitle)).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: en.wizardRetry }))
  expect(await screen.findByRole('heading', { name: en.authLoginTitle })).toBeInTheDocument()
})

it('rechecks matches and retries application without creating a second rule', async () => {
  const user = userEvent.setup()
  client.previewRule.mockResolvedValueOnce({ count: 3 }).mockResolvedValueOnce({ count: 2 })
  client.createRule.mockResolvedValue({ id: 12, name: 'Market' })
  client.applyRule.mockRejectedValueOnce(new TypeError()).mockResolvedValueOnce({ applied: 2 })
  const onSave = vi.fn()
  renderWithClient(<RuleFormModal initialValues={{ name: 'Market', description_value: 'market' }}
    categories={[]} availableTags={[]} onSave={onSave} onClose={vi.fn()} />)
  await user.click(await screen.findByRole('checkbox', { name: en.rulesApplyCheckbox(3) }))
  await user.click(screen.getByRole('button', { name: en.rulesBtnSaveAndApply }))
  expect(await screen.findByRole('alert')).toHaveTextContent(en.ruleSavedNotApplied)
  expect(onSave).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: en.ruleReview }))
  await user.click(await screen.findByRole('button', { name: en.ruleRetry(2) }))
  expect(client.createRule).toHaveBeenCalledOnce()
  expect(client.applyRule).toHaveBeenCalledTimes(2)
  expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ id: 12 }), 2)
})

describe('the notifications badge', () => {
  function notification(id: number, read = false): NotificationOut {
    return {
      id, source: 'test', type: 'test', severity: 'info',
      title_key: 'x', title_args: {}, body_key: null, body_args: null,
      action_link: null, created_at: '2026-01-01T00:00:00Z',
      read_at: read ? '2026-01-02T00:00:00Z' : null, dismissed_at: null,
    }
  }

  function Badge() {
    const { unreadCount, notifications } = useNotifications()
    return <span data-testid="badge">{unreadCount}/{notifications.length}</span>
  }

  it('refetches the list when the polled count disagrees with it', async () => {
    client.getNotifications
      .mockResolvedValueOnce([notification(1)])
      .mockResolvedValue([notification(1), notification(2)])
    client.getUnreadCount.mockResolvedValue({ count: 2 })

    renderWithClient(<NotificationsProvider><Badge /></NotificationsProvider>)

    // The badge follows the list, so it only moves once the dropdown has the new item too.
    await waitFor(() => expect(screen.getByTestId('badge')).toHaveTextContent('2/2'))
    expect(client.getNotifications).toHaveBeenCalledTimes(2)
  })

  it('does not refetch the list while the count agrees with it', async () => {
    client.getNotifications.mockResolvedValue([notification(1), notification(2, true)])
    client.getUnreadCount.mockResolvedValue({ count: 1 })

    renderWithClient(<NotificationsProvider><Badge /></NotificationsProvider>)

    await waitFor(() => expect(client.getUnreadCount).toHaveBeenCalled())
    await new Promise(r => setTimeout(r, 50))
    expect(screen.getByTestId('badge')).toHaveTextContent('1/2')
    // Listing runs every detector and writes to the database, so it is not what gets polled.
    expect(client.getNotifications).toHaveBeenCalledTimes(1)
  })
})

describe('the rule preview', () => {
  it('drops the previous count as soon as the conditions change', async () => {
    const pending = new Map<string, (value: { count: number }) => void>()
    client.previewRule.mockImplementation((rule: { description_value: string }) =>
      rule.description_value === 'amazon'
        ? Promise.resolve({ count: 5 })
        : new Promise(resolve => { pending.set(rule.description_value, resolve) }),
    )
    const user = userEvent.setup()
    renderWithClient(
      <RuleFormModal categories={[]} availableTags={[]} onSave={vi.fn()} onClose={vi.fn()} />,
    )

    const pattern = screen.getByPlaceholderText(en.rulesFieldDescValuePlaceholder)
    await user.type(pattern, 'amazon')
    expect(
      await screen.findByRole('checkbox', { name: en.rulesApplyCheckbox(5) }, { timeout: 3000 }),
    ).toBeInTheDocument()

    await user.type(pattern, 'x')
    // Offering to apply the rule to 5 transactions would now be a claim about a different rule.
    expect(screen.queryByRole('checkbox', { name: en.rulesApplyCheckbox(5) })).toBeNull()
    expect(screen.getByText(en.rulesPreviewLoading)).toBeInTheDocument()

    await waitFor(() => expect(pending.has('amazonx')).toBe(true), { timeout: 3000 })
    act(() => pending.get('amazonx')?.({ count: 2 }))
    expect(await screen.findByRole('checkbox', { name: en.rulesApplyCheckbox(2) })).toBeInTheDocument()
  })
})

describe('ending a session', () => {
  function Session() {
    const { authenticated, onLogout } = useAuth()
    return (
      <>
        <span data-testid="session">{authenticated ? 'in' : 'out'}</span>
        <button type="button" onClick={() => void onLogout()}>logout</button>
      </>
    )
  }

  async function renderSignedIn() {
    client.getAuthStatus.mockResolvedValue({ initialized: true, authenticated: true })
    client.getMe.mockResolvedValue({ username: 'owner' })
    client.logout.mockResolvedValue(undefined)

    const queryClient = renderWithClient(<AuthProvider><Session /></AuthProvider>)
    await waitFor(() => expect(screen.getByTestId('session')).toHaveTextContent('in'))
    queryClient.setQueryData(['summary', 'overview'], { total_expense: 1234 })
    return queryClient
  }

  it('drops every cached response on logout', async () => {
    const user = userEvent.setup()
    const queryClient = await renderSignedIn()

    await user.click(screen.getByRole('button', { name: 'logout' }))

    await waitFor(() => expect(screen.getByTestId('session')).toHaveTextContent('out'))
    expect(queryClient.getQueryData(['summary', 'overview'])).toBeUndefined()
  })

  it('drops every cached response when the session expires', async () => {
    const queryClient = await renderSignedIn()
    const on401 = client.registerOn401Handler.mock.lastCall?.[0] as () => void

    act(() => on401())

    await waitFor(() => expect(screen.getByTestId('session')).toHaveTextContent('out'))
    expect(queryClient.getQueryData(['summary', 'overview'])).toBeUndefined()
  })
})
