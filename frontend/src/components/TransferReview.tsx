import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { useQueryClient } from '@tanstack/react-query'
import { reviewTransfer } from '../api/client'
import { errorMessage } from '../api/errors'
import { queryKeys, refreshLedgerSummaries, useTransfers } from '../api/queries'
import type { TransferLeg, TransferPair, TransferScope, TransferStatus } from '../api/types'
import { useToast } from '../contexts/ToastContext'
import { IS_DEMO } from '../demo/config'
import { formatDate, useT } from '../i18n'
import { monthRange } from '../utils'
import CardHeader from './CardHeader'
import { financeLink, transferLink } from './FinanceNav'
import { IconArrowDownRight, IconArrowLeft, IconArrowRight, IconArrowUpRight, IconCheck, IconLink } from './icons'
import Money from './Money'
import { PeriodLabel } from './PeriodFields'
import QueryFailure from './QueryFailure'

const PAGE_SIZE = 12
const TABS: TransferStatus[] = ['pending', 'confirmed', 'rejected']

function Leg({ entry }: { entry: TransferLeg }) {
  const { t, lang } = useT()
  const debit = entry.amount < 0
  const Icon = debit ? IconArrowUpRight : IconArrowDownRight
  return (
    <div className={`transfer-leg ${debit ? 'outgoing' : 'incoming'}`}>
      <span className="transfer-direction"><Icon size={20} /></span>
      <div>
        <strong>{entry.account}</strong>
        <p>{formatDate(entry.transaction_date, lang)} · {debit ? t.transfers.debit : t.transfers.credit}</p>
        <p>{entry.description}</p>
      </div>
      <Money signed value={entry.amount} currency={entry.currency} />
    </div>
  )
}

function financesFor(pair: TransferPair) {
  const [start, end] = [pair.debit.transaction_date, pair.credit.transaction_date].sort()
  return financeLink('/finances', {
    from: monthRange(start.slice(0, 7)).from, to: monthRange(end.slice(0, 7)).to,
    tags: [], view: 'spending',
  })
}

export default function TransferReview({ status, transactionId, scope }: {
  status: TransferStatus
  transactionId?: number
  scope: TransferScope
}) {
  const { t } = useT()
  const copy = t.transfers
  const client = useQueryClient()
  const toast = useToast()
  const navigate = useNavigate()
  const [offset, setOffset] = useState(0)
  const [saving, setSaving] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const { data, error, refetch, isPending } = useTransfers({
    ...scope, status, transaction_id: transactionId, offset, limit: PAGE_SIZE,
  })
  const scoped = transactionId || scope.from || scope.to || scope.account_id || scope.category_id
    || scope.merchant || scope.flow || scope.tags?.length

  async function decide(pair: TransferPair, next: TransferStatus) {
    setSaving(true)
    setFailure(null)
    try {
      await reviewTransfer(pair.id, { expected_status: pair.status, status: next })
      toast(copy.saved[next])
      if (data?.total === 1 && !pair.competing) {
        navigate(transferLink(next, transactionId ?? pair.debit.transaction_id), { replace: true })
      } else if (data?.items.length === 1 && offset) {
        setOffset(offset - PAGE_SIZE)
      }
    } catch (err) {
      const stale = err instanceof Error && 'status' in err && (err.status === 404 || err.status === 409)
      setFailure(stale ? copy.changed : errorMessage(err, t))
    } finally {
      refreshLedgerSummaries(client)
      void client.invalidateQueries({ queryKey: queryKeys.transactionsAll })
      setSaving(false)
    }
  }

  return (
    <main className="tx-page transfer-review">
      <div className="page-heading">
        <div>
          <Link className="card-link" to="/transactions"><IconArrowLeft size={16} />{t.navTransactions}</Link>
          <h1>{copy.review}</h1>
          <p>{copy.rule}</p>
        </div>
      </div>
      <div className="transfer-toolbar">
        <div className="ledger-view-switch" role="group" aria-label={copy.review}>
          {TABS.map(tab => (
            <button type="button" key={tab} aria-pressed={tab === status} disabled={saving}
              onClick={() => navigate(transferLink(tab), { replace: true })}>
              {copy.tabs[tab]}
            </button>
          ))}
        </div>
        {(scope.from || scope.to) && <PeriodLabel from={scope.from ?? ''} to={scope.to ?? ''} />}
        {!!scoped && <Link className="card-link" to={transferLink(status)}>{copy.all}</Link>}
      </div>
      {failure && <p role="alert" className="save-error">{failure}</p>}
      {isPending ? <p role="status">{t.loading}</p> : error ? (
        <QueryFailure message={errorMessage(error, t)} retry={refetch} />
      ) : (
        <>
          {!data.items.length && <p className="card state-box">{copy.empty[status]}</p>}
          <div className="transfer-list">
            {data.items.map(pair => (
              <article key={pair.id} className="card transfer-card">
                <CardHeader title={copy.badges[status]} action={
                  <span className={`transfer-status ${status}`}><IconLink size={15} />{copy.timing(pair.days_apart)}</span>
                } />
                <div className="transfer-legs">
                  <Leg entry={pair.debit} />
                  <Leg entry={pair.credit} />
                </div>
                {status === 'pending' && (
                  <p className="transfer-evidence">
                    {pair.account_reference ? copy.reference : copy.uncertain}
                    {pair.competing && <strong>{copy.competing}</strong>}
                  </p>
                )}
                <p className="transfer-effect">{copy.effects[status]}</p>
                <div className="transfer-actions">
                  {!IS_DEMO && (status === 'pending' ? (
                    <>
                      <button className="btn-primary" type="button" disabled={saving} onClick={() => decide(pair, 'confirmed')}>
                        <IconCheck size={17} />{copy.confirm}
                      </button>
                      <button className="btn-secondary" type="button" disabled={saving}
                        onClick={() => decide(pair, 'rejected')}>{copy.reject}</button>
                    </>
                  ) : (
                    <button className="btn-secondary" type="button" disabled={saving}
                      onClick={() => decide(pair, 'pending')}>{copy.undo}</button>
                  ))}
                  <Link className="card-link" to={financesFor(pair)}>{t.viewFinances} <IconArrowRight size={15} /></Link>
                </div>
              </article>
            ))}
          </div>
          {(data.total > PAGE_SIZE || offset > 0) && (
            <div className="pagination">
              {data.items.length > 0 && <span>{t.tablePaginationInfo(offset + 1, offset + data.items.length, data.total)}</span>}
              <button type="button" disabled={saving || !offset} onClick={() => setOffset(offset - PAGE_SIZE)}>{t.tablePrev}</button>
              <button type="button" disabled={saving || offset + PAGE_SIZE >= data.total}
                onClick={() => setOffset(offset + PAGE_SIZE)}>{t.tableNext}</button>
            </div>
          )}
        </>
      )}
    </main>
  )
}
