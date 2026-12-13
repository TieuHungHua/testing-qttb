// @vitest-environment jsdom
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

const mocks = vi.hoisted(() => ({
  write: vi.fn(),
  navigate: vi.fn(),
  notifySuccess: vi.fn(),
  notifyError: vi.fn(),
  refetch: vi.fn(),
}))

vi.mock('@tanstack/react-router', () => ({ useNavigate: () => mocks.navigate }))
vi.mock('../portal-client', () => ({
  portalWrite: mocks.write,
  usePortalIdentity: () => ({ supplier: { id: 'supplier-1' } }),
  usePortalQuery: () => ({ data: { items: [] }, refetch: mocks.refetch }),
}))
vi.mock('@/lib/utils', () => ({ T: { notify: { success: mocks.notifySuccess, error: mocks.notifyError } } }))
vi.mock('../portal-ui', () => ({ StatusBadge: () => null, money: (value: number) => String(value) }))
vi.mock('../ui', () => ({ daysLeft: () => 5, fmtDateTime: (value: string) => value }))
vi.mock('./bid-quote-fields', async importOriginal => {
  const actual = await importOriginal<typeof import('./bid-quote-fields')>()
  const { Form, InputNumber } = await import('antd')
  return {
    ...actual,
    bidQuoteRequest: (values: { bidAmount: number }) => ({ bidAmount: values.bidAmount }),
    BidQuoteFields: () => <Form.Item name="bidAmount" label="Tổng giá chào (VNĐ)" rules={[{ required: true, message: 'Nhập tổng giá chào' }]}><InputNumber /></Form.Item>,
  }
})
vi.mock('antd', async importOriginal => {
  const actual = await importOriginal<typeof import('antd')>()
  return {
    ...actual,
    Modal: ({ open, children }: { open: boolean; children: React.ReactNode }) => open ? <div role="dialog">{children}</div> : null,
    Popconfirm: ({ children, onConfirm }: { children: React.ReactElement; onConfirm: () => void }) => React.cloneElement(children, {
      onClick: (event: React.MouseEvent) => { children.props.onClick?.(event); onConfirm() },
    } as React.HTMLAttributes<HTMLElement>),
  }
})

import { SubmitBidModal } from './submit-bid-modal'

const tender = {
  id: 'tender-1', code: 'TB-2026-001', title: 'Mua sắm thiết bị',
  bidding: { id: 'package-1', code: 'PK-1', title: 'Gói thiết bị', durationMonths: 2 },
}

beforeEach(() => {
  window.matchMedia ??= (() => ({
    matches: false, media: '', onchange: null,
    addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
  })) as typeof window.matchMedia
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  mocks.write.mockReset()
  mocks.navigate.mockReset()
  mocks.notifySuccess.mockReset()
  mocks.notifyError.mockReset()
  mocks.refetch.mockReset().mockResolvedValue(undefined)
})
afterEach(cleanup)

describe('Supplier submit bid functional flow', () => {
  it('blocks submission when required quote amount is missing', async () => {
    const onClose = vi.fn()
    render(<SubmitBidModal open tender={tender} onClose={onClose} />)

    fireEvent.click(screen.getByRole('button', { name: 'Lưu bản nháp' }))

    expect(await screen.findByText('Nhập tổng giá chào')).toBeTruthy()
    expect(mocks.write).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('creates the bid, submits it, and completes the supplier flow', async () => {
    mocks.write.mockResolvedValueOnce({ item: { id: 'bid-1' } }).mockResolvedValueOnce({ item: { id: 'bid-1' } })
    const onClose = vi.fn()
    const onSuccess = vi.fn()
    render(<SubmitBidModal open tender={tender} onClose={onClose} onSuccess={onSuccess} />)

    const price = screen.getByRole('spinbutton', { name: 'Tổng giá chào (VNĐ)' })
    fireEvent.change(price, { target: { value: '125000' } })
    fireEvent.click(screen.getByRole('button', { name: 'Nộp hồ sơ dự thầu chính thức' }))

    await waitFor(() => expect(mocks.write).toHaveBeenCalledTimes(2))
    expect(mocks.write).toHaveBeenNthCalledWith(1, 'post', '/experience/bids', expect.objectContaining({
      biddingId: 'package-1', bidAmount: 125000, executionDays: 60,
    }))
    expect(mocks.write).toHaveBeenNthCalledWith(2, 'post', '/experience/bids/bid-1/submit')
    expect(mocks.notifySuccess).toHaveBeenCalledWith(expect.stringContaining('Nộp hồ sơ dự thầu thành công'))
    expect(onSuccess).toHaveBeenCalledOnce()
    expect(onClose).toHaveBeenCalledOnce()
    expect(mocks.navigate).toHaveBeenCalledWith({ to: '/user/supplier-portal/bids' })
  })
})
