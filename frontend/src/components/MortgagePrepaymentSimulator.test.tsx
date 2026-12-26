import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import * as api from '../api/client'
import * as demo from '../demo/store'
import { formatCurrency, formatDate } from '../i18n'
import es from '../i18n/es'
import MortgagePrepaymentSimulator from './MortgagePrepaymentSimulator'

function renderSimulator() {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} })
  const simulate = vi.spyOn(api, 'simulateMortgagePrepayment').mockImplementation(async (_, req) =>
    demo.simulateMortgagePrepayment(req))
  render(<MortgagePrepaymentSimulator mortgageId={8} onClose={vi.fn()} onApplied={vi.fn()} />)
  return {
    simulate,
    input: screen.getByLabelText(es.mortgageSimAmount),
    rate: screen.getByLabelText(`${es.mortgageSimAltReturn} (%)`),
    apply: screen.getByRole('button', { name: es.mortgageSimApply }),
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('compares an explicit investment return without changing the repriced instalment', async () => {
  const { simulate, input, rate } = renderSimulator()
  fireEvent.change(input, { target: { value: '5000' } })
  fireEvent.change(screen.getByLabelText(`${es.mortgageSimFee} (€)`), { target: { value: '50' } })
  fireEvent.click(screen.getByText(es.mortgageModeReducePayment))
  fireEvent.click(screen.getByText(es.mortgageSimRun))
  await screen.findByText(es.mortgageSimNewPayment)
  const { after, net_saving } = await simulate.mock.results[0].value
  const payment = es.mortgageSimPaymentOn(formatDate(after.next_payment_date!, 'es'))
  expect(screen.getByText(payment)).toBeVisible()
  expect(screen.getByRole('cell', { name: formatCurrency(after.monthly_payment, 'es') })).toBeVisible()
  expect(screen.queryByText(es.mortgageSimAlternative)).toBeNull()
  expect(screen.getByText(es.mortgageSimEnterRate)).toBeVisible()

  fireEvent.change(rate, { target: { value: '0' } })
  fireEvent.click(screen.getByText(es.mortgageSimRecalculate))
  await screen.findByText(es.mortgageSimPrepayAhead)
  expect(screen.getAllByRole('definition').map(node => node.textContent)).toEqual(
    [net_saving, 0, net_saving].map(value => formatCurrency(value, 'es')),
  )

  fireEvent.change(rate, { target: { value: '4,5' } })
  expect(screen.queryByText(es.mortgageSimAlternative)).toBeNull()
  fireEvent.click(screen.getByText(es.mortgageSimRecalculate))
  await screen.findByText(es.mortgageSimInvestAhead)
  expect(simulate.mock.calls[2][1].alt_return_pct).toBe(4.5)
  const { alternative_gain } = await simulate.mock.results[2].value
  expect(screen.getAllByRole('definition')[2].textContent).toBe(formatCurrency(alternative_gain! - net_saving, 'es'))
  expect(screen.getByRole('cell', { name: formatCurrency(after.monthly_payment, 'es') })).toBeVisible()
})

it('reports a tie when the fee cancels the saving and the investment earns nothing', async () => {
  const { simulate, input, rate } = renderSimulator()
  fireEvent.change(input, { target: { value: '5000' } })
  fireEvent.change(rate, { target: { value: '-101' } })
  fireEvent.blur(rate)
  expect(screen.getByText(es.mortgageSimReturnTooLow)).toBeVisible()
  expect(screen.getByText(es.mortgageSimRun)).toBeDisabled()

  fireEvent.change(rate, { target: { value: '0' } })
  fireEvent.click(screen.getByText(es.mortgageSimRun))
  await screen.findByText(es.mortgageSimPrepayAhead)
  const { interest_saved } = await simulate.mock.results[0].value
  fireEvent.change(screen.getByLabelText(`${es.mortgageSimFee} (€)`), { target: { value: String(interest_saved) } })
  fireEvent.click(screen.getByText(es.mortgageSimRecalculate))
  expect(await screen.findByText(es.mortgageSimTie)).toBeVisible()
  expect(screen.queryByText(es.mortgageSimPrepayAhead)).toBeNull()
})

it('can only record the last reviewed scenario, not a later edit or a failed recalculation', async () => {
  const save = vi.spyOn(api, 'createMortgagePrepayment').mockResolvedValue({
    id: 1, amount: 10000, payment_date: '2026-12-22', mode: 'reduce_term', fee: 0,
  })
  const { simulate, input, rate, apply } = renderSimulator()
  fireEvent.change(input, { target: { value: '5000' } })
  fireEvent.change(rate, { target: { value: '4' } })
  fireEvent.click(screen.getByText(es.mortgageSimRun))
  await waitFor(() => expect(apply).toBeEnabled())
  fireEvent.change(input, { target: { value: '10.000,00' } })
  expect(screen.queryByText(es.mortgageSimInterestSaved)).toBeNull()
  expect(apply).toBeDisabled()
  simulate.mockRejectedValueOnce(new TypeError())
  fireEvent.click(screen.getByText(es.mortgageSimRecalculate))
  expect(await screen.findByText(es.errorNetwork)).toBeInTheDocument()
  expect(apply).toBeDisabled()
  expect(save).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText(es.mortgageSimRecalculate))
  await waitFor(() => expect(apply).toBeEnabled())
  fireEvent.click(apply)
  expect(save).toHaveBeenCalledExactlyOnceWith(8, {
    amount: 10000, mode: 'reduce_term', fee: 0, payment_date: simulate.mock.calls[2][1].payment_date,
  })
})
