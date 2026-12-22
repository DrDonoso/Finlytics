import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import * as api from '../api/client'
import * as demo from '../demo/store'
import es from '../i18n/es'
import MortgagePrepaymentSimulator from './MortgagePrepaymentSimulator'

it('can only record the last reviewed scenario, not a later edit or a failed recalculation', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} })
  const simulate = vi.spyOn(api, 'simulateMortgagePrepayment').mockImplementation(async (_, req) =>
    demo.simulateMortgagePrepayment(req))
  const save = vi.spyOn(api, 'createMortgagePrepayment').mockResolvedValue({
    id: 1, amount: 10000, payment_date: '2026-12-22', mode: 'reduce_term', fee: 0,
  })
  try {
    render(<MortgagePrepaymentSimulator mortgageId={8} onClose={vi.fn()} onApplied={vi.fn()} />)
    const input = screen.getByLabelText(es.mortgageSimAmount)
    const apply = screen.getByRole('button', { name: es.mortgageSimApply })
    fireEvent.change(input, { target: { value: '5000' } })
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
  } finally {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  }
})
