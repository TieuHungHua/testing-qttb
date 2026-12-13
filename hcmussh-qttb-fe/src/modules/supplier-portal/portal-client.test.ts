import { afterEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  del: vi.fn(),
  confirm: vi.fn(),
}))

vi.mock('@/lib/axios-instance', () => ({
  default: {
    get: mocks.get,
    post: mocks.post,
    put: mocks.put,
    delete: mocks.del,
  },
}))

vi.mock('antd', async importOriginal => {
  const actual = await importOriginal<typeof import('antd')>()
  return {
    ...actual,
    Modal: { ...actual.Modal, confirm: mocks.confirm },
  }
})

import { portalGet, portalWrite } from './portal-client'

afterEach(() => vi.clearAllMocks())

describe('supplier portal API flows', () => {
  it('loads supplier portal data with query parameters and cancellation signal', async () => {
    const controller = new AbortController()
    mocks.get.mockResolvedValueOnce({ data: { items: [] } })

    await expect(portalGet('/tenders', { status: 'OPEN' }, controller.signal))
      .resolves.toEqual({ items: [] })
    expect(mocks.get).toHaveBeenCalledWith('/api/supplier-portal/tenders', {
      params: { status: 'OPEN' },
      signal: controller.signal,
    })
  })

  it('submits a supplier bid to the portal endpoint', async () => {
    mocks.post.mockResolvedValueOnce({ data: { item: { id: 'bid-1', status: 'SUBMITTED' } } })

    await expect(portalWrite('post', '/experience/bids/bid-1/submit'))
      .resolves.toEqual({ item: { id: 'bid-1', status: 'SUBMITTED' } })
    expect(mocks.post).toHaveBeenCalledWith('/api/supplier-portal/experience/bids/bid-1/submit', undefined)
  })

  it('sends OTP-protected supplier actions only after step-up verification', async () => {
    const stepUpError = Object.assign(new Error('Step-up required'), {
      response: { data: { data: { stepUpRequired: true } } },
    })
    mocks.post.mockRejectedValueOnce(stepUpError)
      .mockResolvedValueOnce({ data: { item: { id: 'order-1', acknowledgedAt: 'now' } } })
    mocks.confirm.mockImplementation((options: { content: React.ReactElement; onOk: () => Promise<void> }) => {
      const onChange = (options.content.props as { onChange: (event: { target: { value: string } }) => void }).onChange
      onChange({ target: { value: ' 123456 ' } })
      void options.onOk()
      return {}
    })

    await expect(portalWrite('post', '/orders/order-1/acknowledge', { accepted: true }))
      .resolves.toEqual({ item: { id: 'order-1', acknowledgedAt: 'now' } })
    expect(mocks.post).toHaveBeenNthCalledWith(
      2,
      '/api/supplier-portal/orders/order-1/acknowledge',
      { accepted: true },
      { headers: { 'x-portal-otp': '123456' } },
    )
  })

  it('rejects an empty OTP and does not retry the protected request', async () => {
    const stepUpError = Object.assign(new Error('Step-up required'), {
      response: { data: { data: { stepUpRequired: true } } },
    })
    mocks.post.mockRejectedValueOnce(stepUpError)
    let confirmAction: (() => Promise<void>) | undefined
    mocks.confirm.mockImplementation((options: { onOk: () => Promise<void> }) => {
      confirmAction = options.onOk
      return {}
    })

    void portalWrite('post', '/orders/order-2/acknowledge', { accepted: true })
    await vi.waitFor(() => expect(confirmAction).toBeDefined())
    await expect(confirmAction!()).rejects.toThrow('Vui lòng nhập mã xác thực')
    expect(mocks.post).toHaveBeenCalledTimes(1)
  })

  it('preserves the request body when deleting a supplier document', async () => {
    mocks.del.mockResolvedValueOnce({ data: { deleted: true } })

    await expect(portalWrite('delete', '/experience/documents/doc-1', { reason: 'duplicate' }))
      .resolves.toEqual({ deleted: true })
    expect(mocks.del).toHaveBeenCalledWith('/api/supplier-portal/experience/documents/doc-1', {
      data: { reason: 'duplicate' },
    })
  })
})
