import type { PriceIncrease } from '../api/types'
import { useT } from '../i18n'
import Money from './Money'

export default function PriceChange({ change, currency }: { change: PriceIncrease; currency: string }) {
  const { t } = useT()
  return (
    <span className="bill-change">
      <span>
        {t.bills.from} <Money value={change.previous} currency={currency} /> {t.bills.to} <Money value={change.current} currency={currency} />
      </span>
      <span className="bill-delta"><Money signed value={change.annual_delta} currency={currency} /> {t.bills.perYear}</span>
    </span>
  )
}
