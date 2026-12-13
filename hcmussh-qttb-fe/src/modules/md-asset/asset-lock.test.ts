import { describe, expect, it } from 'vitest'
import { assetLockHref, assetLockLabel } from './asset-lock'

describe('asset lock links and labels', () => {
  it('opens an internal transfer and safely encodes the reference ID', () => {
    expect(assetLockHref({ refType: 'ITEM_TRANSFER', refId: 'request 1/2' }))
      .toBe('/user/item-transfer/request%201%2F2')
  })

  it.each(['PURCHASE_ALLOCATION', 'WAREHOUSE_ALLOCATION', 'DEMAND_ALLOCATION'] as const)(
    'opens %s from the shared order allocation screen', (refType) => {
      expect(assetLockHref({ refType, refId: 'allocation-1' }))
        .toBe('/user/order-allocation/allocation-1')
    },
  )

  it('opens the asset request detail with an encoded query value', () => {
    expect(assetLockHref({ refType: 'ASSET_REQUEST', refId: 'request 1/2' }))
      .toBe('/user/allocation-demand?detail=request%201%2F2')
  })

  it.each([
    ['ALLOCATION', '/user/asset-allocation?id=allocation-1'],
    ['RECALL', '/user/asset-recall?id=recall-1'],
    ['REPAIR', '/user/item-repair-request/repair-1'],
    ['EVALUATION', '/user/item-evaluation-request'],
  ] as const)('opens the %s workflow at its route', (refType, expected) => {
    const refId = refType === 'RECALL' ? 'recall-1' : refType === 'REPAIR' ? 'repair-1' : 'allocation-1'
    expect(assetLockHref({ refType, refId })).toBe(expected)
  })

  it('returns a known label and a fallback for an unknown lock type', () => {
    expect(assetLockLabel('ITEM_TRANSFER')).toBe('Phiếu luân chuyển')
    expect(assetLockLabel('UNKNOWN_TYPE')).toBe('Quy trình khác')
  })
})
