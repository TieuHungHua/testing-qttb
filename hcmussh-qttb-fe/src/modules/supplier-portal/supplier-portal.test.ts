import { describe, expect, it } from 'vitest'
import { supplierContractSearch, supplierOrderSearch } from './contract-navigation'
import { evaluationClass, evaluationTrend } from './evaluation-summary'
import {
  bidQuoteRequest,
  quoteLineAmounts,
  quoteSummary,
  quoteUnitDifference,
} from './pages/bid-quote-values'

const uuid = 'a7cdb310-c637-4ca8-a0a7-0c53a4cfa951'

describe('supplier contract and order page filters', () => {
  it('accepts a valid contract tab and ignores invalid search values', () => {
    expect(supplierContractSearch({ contractId: uuid, tab: 'payments' }))
      .toEqual({ contractId: uuid, tab: 'payments' })
    expect(supplierContractSearch({ contractId: 'not-a-uuid', tab: 'unknown' }))
      .toEqual({})
  })

  it('accepts only UUID order filters', () => {
    expect(supplierOrderSearch({ orderId: uuid })).toEqual({ orderId: uuid })
    expect(supplierOrderSearch({ orderId: 'PO-2026-01' })).toEqual({})
  })
})

describe('supplier evaluation page summaries', () => {
  it.each([
    [0, 0, 'Chưa xếp loại', 'default'],
    [8, 3, 'Tốt', 'success'],
    [6, 1, 'Đạt', 'processing'],
    [5.99, 2, 'Cần cải thiện', 'warning'],
  ] as const)('classifies score %s with %s evaluations', (score, count, label, color) => {
    expect(evaluationClass(score, count)).toEqual({ label, color })
  })

  it('groups valid scores by Vietnam calendar month and ignores invalid dates', () => {
    expect(evaluationTrend([
      { evaluatedAt: '2026-02-01T00:00:00+07:00', totalScore: 8 },
      { evaluatedAt: '2026-02-10T00:00:00+07:00', totalScore: 6 },
      { evaluatedAt: '2026-01-31T17:30:00Z', totalScore: 10 },
      { evaluatedAt: 'invalid', totalScore: 9 },
    ])).toEqual([{ month: '2026-02', score: 8, count: 3 }])
  })
})

describe('supplier bid submission amounts and payloads', () => {
  const source = { biddingItemId: 'line-1', productName: 'Laptop', quantity: 3 }

  it('calculates line net, VAT and gross totals using integer arithmetic', () => {
    expect(quoteLineAmounts(source, {
      biddingItemId: 'line-1', quantity: 2, unitPriceNet: '100000', vatRate: '10',
    })).toEqual({ amountBeforeTax: '200000', taxAmount: '20000', grossAmount: '220000' })
  })

  it.each([
    { quantity: 4, unitPriceNet: '100000', vatRate: 10 },
    { quantity: 1, unitPriceNet: '1.5', vatRate: 10 },
    { quantity: 1, unitPriceNet: '100000', vatRate: 100.01 },
    { quantity: 0, unitPriceNet: '100000', vatRate: 10 },
  ])('rejects invalid quantity, unit price or VAT: %o', line => {
    expect(quoteLineAmounts(source, { biddingItemId: 'line-1', ...line })).toBeNull()
  })

  it('requires every distinct tender line before producing an aggregate', () => {
    const items = [
      { biddingItemId: 'line-1', quantity: 2, unitPriceNet: '100000', vatRate: 10 },
      { biddingItemId: 'line-2', quantity: 1, unitPriceNet: '50000', vatRate: 8 },
    ]
    const sources = [source, { biddingItemId: 'line-2', productName: 'Mouse', quantity: 2 }]
    expect(quoteSummary(sources, items)).toEqual({
      amountBeforeTax: '250000', taxAmount: '24000', grossAmount: '274000',
    })
    expect(quoteSummary(sources, [items[0], items[0]])).toBeNull()
    expect(quoteSummary(sources, [items[0]])).toBeNull()
  })

  it('builds either a legacy quote payload or an itemized quote payload', () => {
    expect(bidQuoteRequest({ biddingId: 'bid-1', bidAmount: 123, executionDays: 7 }))
      .toEqual({ executionDays: 7, bidAmount: 123 })
    expect(bidQuoteRequest({
      biddingId: 'bid-1', executionDays: 7,
      items: [{ biddingItemId: 'line-1', quantity: 1, unitPriceNet: '100', vatRate: 8 }],
    })).toEqual({ executionDays: 7, items: [{ biddingItemId: 'line-1', quantity: 1, unitPriceNet: '100', vatRate: 8 }] })
  })

  it('compares unit prices without discarding fractional VAT', () => {
    expect(quoteUnitDifference('100.1000', '100.05')).toBe('0.0500')
    expect(quoteUnitDifference('invalid', 100)).toBeNull()
  })
})
