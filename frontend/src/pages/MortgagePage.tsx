import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'

import { deleteMortgage, deleteMortgagePrepayment } from '../api/client'
import { errorMessage } from '../api/errors'
import {
  queryKeys, useAccounts, useCategories, useMortgage, useMortgageCharts,
  useMortgageOverview, useMortgageReconciliation, useMortgageSchedule, useMortgages,
} from '../api/queries'
import { MortgageBalanceChart, MortgageCompositionChart } from '../components/MortgageCharts'
import MortgageFormModal from '../components/MortgageFormModal'
import MortgagePrepaymentSimulator from '../components/MortgagePrepaymentSimulator'
import MortgageScheduleTable from '../components/MortgageScheduleTable'
import QueryFailure from '../components/QueryFailure'
import InfoTip from '../components/InfoTip'
import ConfirmDialog from '../components/ConfirmDialog'
import { Private } from '../components/Money'
import { IconBuilding, IconInfo, IconLoading, IconTrash } from '../components/icons'
import { IS_DEMO } from '../demo/config'
import { formatDate, useT } from '../i18n'
import type { Dict } from '../i18n'

const RATE_LABEL: Record<string, keyof Dict> = {
  fixed: 'mortgageRateFixed',
  variable: 'mortgageRateVariable',
  mixed: 'mortgageRateMixed',
}

/** Deviation above this share of the instalment is worth flagging. */
const DEVIATION_TOLERANCE_PCT = 1

export default function MortgagePage() {
  const { t, lang, formatCurrency, formatPercent } = useT()
  const queryClient = useQueryClient()

  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [showForm, setShowForm] = useState(false)
  const [showSimulator, setShowSimulator] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<{ mortgageId: number; name: string; paymentId?: number; date?: string } | null>(null)
  const [deleting, setDeleting] = useState(false)

  const accounts = useAccounts()
  const categories = useCategories()
  const list = useMortgages()

  // Fall back to the first mortgage until the user picks one explicitly.
  const activeId = selectedId ?? list.data?.[0]?.id ?? null

  const mortgage = useMortgage(activeId)
  const overview = useMortgageOverview(activeId)
  const schedule = useMortgageSchedule(activeId, 'year')
  const charts = useMortgageCharts(activeId)
  const reconciliation = useMortgageReconciliation(activeId)

  /** Every mortgage key is prefixed with 'mortgages', so one invalidation covers all. */
  function refresh() {
    void queryClient.invalidateQueries({ queryKey: queryKeys.mortgages })
  }

  async function handleDelete() {
    if (!deleteTarget || deleting) return
    setDeleting(true)
    setActionError(null)
    try {
      if (deleteTarget.paymentId == null) {
        await deleteMortgage(deleteTarget.mortgageId)
        setSelectedId(null)
      } else {
        await deleteMortgagePrepayment(deleteTarget.mortgageId, deleteTarget.paymentId)
      }
      setDeleteTarget(null)
      refresh()
    } catch (err) {
      setActionError(errorMessage(err, t))
    } finally {
      setDeleting(false)
    }
  }

  function closeForm(nextId: number) {
    setShowForm(false)
    setSelectedId(nextId)
    refresh()
  }

  // ── Empty state ─────────────────────────────────────────────────────────
  if (list.isSuccess && list.data.length === 0) {
    return (
      <main className="dashboard">
        <div className="investments-header">
          <h1 className="investments-page-title">{t.mortgageTitle}</h1>
        </div>
        <div className="card">
          <div className="investments-empty">
            <IconBuilding size={40} className="investments-empty__icon" />
            <p className="investments-empty__text">{t.mortgageEmptyText}</p>
            <button className="btn-primary" onClick={() => setShowForm(true)}>
              {t.mortgageAddBtn}
            </button>
          </div>
        </div>
        {showForm && (
          <MortgageFormModal
            accounts={accounts.data ?? []}
            categories={categories.data ?? []}
            onClose={() => setShowForm(false)}
            onSaved={m => closeForm(m.id)}
          />
        )}
      </main>
    )
  }

  const data = overview.data
  const loadError = list.error ?? overview.error
  const loading = !loadError && (list.isPending || overview.isPending)

  return (
    <main className="dashboard mortgage-page">
      <div className="investments-header mortgage-header">
        <div>
          <h1 className="investments-page-title">{data?.name ?? t.mortgageTitle}</h1>
          {data && (
            <span className="mortgage-header__meta">
              {data.lender ? `${data.lender} · ` : ''}
              {t[RATE_LABEL[data.rate_type]] as string}
              {data.current_rate > 0 && ` · ${formatPercent(data.current_rate, { decimals: 3 })}`}
            </span>
          )}
        </div>
        <div className="dashboard-header-actions">
          {(list.data?.length ?? 0) > 1 && (
            <select
              className="form-input"
              value={activeId ?? ''}
              onChange={e => setSelectedId(Number(e.target.value))}
              aria-label={t.mortgageTitle}
            >
              {list.data?.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          )}
          {/* The demo serves the mortgage read-only: the simulator works (it
              computes without persisting), but editing and deleting do not. */}
          {!IS_DEMO && (
            <button className="btn-secondary" onClick={() => setShowForm(true)} disabled={!mortgage.data}>
              {t.mortgageEditBtn}
            </button>
          )}
          <button className="btn-primary" onClick={() => setShowSimulator(true)} disabled={!mortgage.data}>
            {t.mortgagePrepaymentAdd}
          </button>
        </div>
      </div>

      {loadError && <QueryFailure message={errorMessage(loadError, t)} retry={refresh} />}
      {loading && (
        <div className="state-box">
          <IconLoading size={26} />
          <span>{t.loading}</span>
        </div>
      )}

      {data && (
        <>
          {/* ── KPI strip ─────────────────────────────────────────────── */}
          <div className="inv-kpi-strip mortgage-kpis">
            <div className="inv-kpi-card">
              <div className="inv-kpi-card__label">
                {t.mortgageKpiOutstanding} <InfoTip text={t.mortgageKpiOutstandingInfo} />
              </div>
              <div className="inv-kpi-card__value private">{formatCurrency(data.outstanding_balance)}</div>
              <div className="inv-kpi-card__sub">
                {data.months_remaining} {t.mortgageMonthsShort} {t.mortgageRemainingSuffix}
              </div>
            </div>

            <div className="inv-kpi-card">
              <div className="inv-kpi-card__label">{t.mortgageKpiAmortized}</div>
              <div className="inv-kpi-card__value private">{formatCurrency(data.amortized_principal)}</div>
              <div
                className="mortgage-progress"
                role="progressbar"
                aria-label={t.mortgageKpiAmortized}
                aria-valuenow={data.progress_pct}
                aria-valuetext={formatPercent(data.progress_pct)}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                <div
                  className="mortgage-progress__fill"
                  style={{ width: `${Math.min(data.progress_pct, 100)}%` }}
                />
              </div>
              <div className="inv-kpi-card__sub">{formatPercent(data.progress_pct)}</div>
            </div>

            <div className="inv-kpi-card">
              <div className="inv-kpi-card__label">{t.mortgageKpiPayment}</div>
              <div className="inv-kpi-card__value private">{formatCurrency(data.current_payment)}</div>
              <div className="inv-kpi-card__sub">
                {data.next_payment_date ? formatDate(data.next_payment_date, lang) : '—'}
              </div>
            </div>

            <div className="inv-kpi-card">
              <div className="inv-kpi-card__label">{t.mortgageKpiInterestPaid}</div>
              <div className="inv-kpi-card__value inv-kpi-card__value--neg private">
                {formatCurrency(data.interest_paid)}
              </div>
              <div className="inv-kpi-card__sub">
                {t.mortgageKpiInterestRemaining}: <Private>{formatCurrency(data.interest_remaining)}</Private>
              </div>
            </div>

            <div className="inv-kpi-card">
              <div className="inv-kpi-card__label">{t.mortgageKpiEndDate}</div>
              <div className="inv-kpi-card__value">
                {data.end_date ? formatDate(data.end_date, lang) : '—'}
              </div>
              {data.months_saved > 0 && (
                <div className="inv-kpi-card__sub inv-kpi-card__value--pos">
                  −{data.months_saved} {t.mortgageMonthsShort}
                </div>
              )}
            </div>

            {data.ltv_pct != null && (
              <div className="inv-kpi-card">
                <div className="inv-kpi-card__label">
                  {t.mortgageKpiLtv} <InfoTip text={t.mortgageKpiLtvInfo} />
                </div>
                <div className="inv-kpi-card__value">{formatPercent(data.ltv_pct)}</div>
                <div className="inv-kpi-card__sub private">{formatCurrency(data.property_value ?? 0)}</div>
              </div>
            )}
          </div>

          {data.has_projection && (
            <p className="mortgage-projection-note">
              <IconInfo size={13} /> {t.mortgageProjectionNote}
            </p>
          )}

          {/* ── Charts ────────────────────────────────────────────────── */}
          {charts.error ? <QueryFailure message={t.mortgageChartsError} retry={charts.refetch} /> : charts.isPending ? (
            <div className="state-box">{t.loading}</div>
          ) : <div className="inv-donuts-row">
            <div className="card">
              <h2 className="card-title">
                {t.mortgageChartBalance} <InfoTip text={t.mortgageChartBalanceInfo} />
              </h2>
              <MortgageBalanceChart points={charts.data?.balance ?? []} />
            </div>
            <div className="card">
              <h2 className="card-title">
                {t.mortgageChartComposition} <InfoTip text={t.mortgageChartCompositionInfo} />
              </h2>
              <MortgageCompositionChart years={charts.data?.composition ?? []} />
            </div>
          </div>}

          {/* ── Prepayments ───────────────────────────────────────────── */}
          <div className="card">
            <h2 className="card-title">{t.mortgagePrepaymentsTitle}</h2>
            {mortgage.isPending ? t.loading : mortgage.error ? <QueryFailure message={errorMessage(mortgage.error, t)} retry={mortgage.refetch} /> : mortgage.data.prepayments.length > 0 ? (
              <>
                {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- it scrolls, so keyboard users must be able to focus it */}
                <section className="cat-table-wrap" tabIndex={0} aria-label={t.mortgagePrepaymentsTitle}>
                  <table className="cat-table">
                    <thead>
                      <tr>
                        <th className="cat-th-name">{t.mortgageColDate}</th>
                        <th className="cat-th-num">{t.mortgageColPrepayment}</th>
                        <th className="cat-th-name">{t.mortgageColMode}</th>
                        <th className="cat-th-num">{t.mortgageColFee}</th>
                        {!IS_DEMO && <th className="cat-th-num"><span className="sr-only">{t.tableColActions}</span></th>}
                      </tr>
                    </thead>
                    <tbody>
                      {mortgage.data.prepayments.map(p => (
                        <tr key={p.id} className="cat-row">
                          <td className="cat-td-name">{formatDate(p.payment_date, lang)}</td>
                          <td className="cat-td-num private">{formatCurrency(p.amount)}</td>
                          <td className="cat-td-name">
                            {p.mode === 'reduce_term' ? t.mortgageModeReduceTerm : t.mortgageModeReducePayment}
                          </td>
                          <td className="cat-td-num">{p.fee > 0 ? <Private>{formatCurrency(p.fee)}</Private> : '—'}</td>
                          {!IS_DEMO && (
                            <td className="cat-td-num">
                              <button
                                type="button"
                                className="btn-row-delete"
                                onClick={() => setDeleteTarget({ mortgageId: data.id, name: data.name, paymentId: p.id, date: p.payment_date })}
                                aria-label={t.mortgagePrepaymentDelete}
                              >
                                <IconTrash size={14} />
                              </button>
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </section>
                {data.interest_saved > 0 && (
                  <p className="mortgage-saving-note inv-kpi-card__value--pos">
                    {t.mortgageKpiSavedByPrepayments}: <Private>{formatCurrency(data.interest_saved)}</Private>
                  </p>
                )}
              </>
            ) : (
              <div className="state-box"><span>{t.mortgagePrepaymentsEmpty}</span></div>
            )}
          </div>

          {/* ── Schedule ──────────────────────────────────────────────── */}
          <div className="card">
            <h2 className="card-title">{t.mortgageScheduleTitle}</h2>
            <MortgageScheduleTable
              key={activeId}
              years={schedule.data?.years ?? []}
              linked={schedule.data?.linked ?? false}
              chargesFrom={schedule.data?.charges_from ?? null}
              loading={schedule.isPending}
              error={schedule.error ? errorMessage(schedule.error, t) : null}
            />
          </div>

          {/* ── Reconciliation (only when linked) ─────────────────────── */}
          <div className="card mortgage-reconciliation-card">
            <h2 className="card-title">{t.mortgageReconTitle}</h2>
            {reconciliation.isPending ? (
              <div role="status" className="state-box">{t.loading}</div>
            ) : reconciliation.error ? (
              <QueryFailure message={t.mortgageReconError} retry={reconciliation.refetch} />
            ) : !reconciliation.data.linked ? (
              <div className="state-box"><span>{t.mortgageReconNotLinked}</span></div>
            ) : reconciliation.data.rows.length === 0 ? (
              <div className="state-box"><span>{t.noDataPeriod}</span></div>
            ) : (
              <>
                <p className="form-hint">{t.mortgageReconIntro}</p>
                {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- it scrolls, so keyboard users must be able to focus it */}
                <section className="cat-table-wrap" tabIndex={0} aria-label={t.mortgageReconTitle}>
                  <table className="cat-table reconciliation-table">
                    <thead>
                      <tr>
                        <th className="cat-th-name">{t.mortgageReconColPeriod}</th>
                        <th className="cat-th-num">{t.mortgageReconColExpected}</th>
                        <th className="cat-th-num">{t.mortgageReconColActual}</th>
                        <th className="cat-th-num">{t.mortgageReconColDeviation}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[...reconciliation.data.rows].reverse().map(row => {
                        const off = row.deviation_pct != null
                          && Math.abs(row.deviation_pct) > DEVIATION_TOLERANCE_PCT
                        return (
                          <tr key={row.period} className="cat-row">
                            <td className="cat-td-name">{formatDate(row.period, lang)}</td>
                            <td className="cat-td-num" data-label={t.mortgageReconColExpected}><Private>{formatCurrency(row.expected)}</Private></td>
                            <td className="cat-td-num" data-label={t.mortgageReconColActual}>
                              {row.actual != null ? <Private>{formatCurrency(row.actual)}</Private>
                                : schedule.data?.charges_from && row.period < schedule.data.charges_from ? t.mortgageUnknown : t.mortgageReconMissing}
                            </td>
                            <td data-label={t.mortgageReconColDeviation} className={`cat-td-num${off ? ' inv-kpi-card__value--neg' : ''}`}>
                              {row.deviation == null
                                ? '—'
                                : <Private>{`${row.deviation >= 0 ? '+' : ''}${formatCurrency(row.deviation)}`}</Private>}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </section>
              </>
            )}
          </div>

          <div className="mortgage-danger-zone">
            {!IS_DEMO && (
              <button type="button" className="btn-secondary" disabled={!mortgage.data}
                onClick={() => setDeleteTarget({ mortgageId: data.id, name: data.name })}>
                {t.mortgageDeleteBtn}
              </button>
            )}
          </div>
        </>
      )}

      {deleteTarget && (
        <ConfirmDialog title={deleteTarget.name}
          action={deleteTarget.paymentId == null ? t.mortgageDeleteBtn : t.mortgagePrepaymentDelete}
          pending={deleting} destructive error={actionError} onConfirm={handleDelete}
          onCancel={() => { setDeleteTarget(null); setActionError(null) }}>
          {deleteTarget.date && <strong>{formatDate(deleteTarget.date, lang)}</strong>}
          <p>{deleteTarget.paymentId == null ? t.mortgageDeleteConfirm : t.mortgagePrepaymentDeleteConfirm}</p>
        </ConfirmDialog>
      )}
      {showForm && (
        <MortgageFormModal
          mortgage={mortgage.data ?? null}
          accounts={accounts.data ?? []}
          categories={categories.data ?? []}
          onClose={() => setShowForm(false)}
          onSaved={m => closeForm(m.id)}
        />
      )}

      {showSimulator && activeId != null && (
        <MortgagePrepaymentSimulator
          key={activeId}
          mortgageId={activeId}
          onClose={() => setShowSimulator(false)}
          onApplied={() => { setShowSimulator(false); refresh() }}
        />
      )}
    </main>
  )
}
