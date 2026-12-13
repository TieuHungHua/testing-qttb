// @vitest-environment jsdom
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

const mocks = vi.hoisted(() => ({
  write: vi.fn(),
  success: vi.fn(),
  warning: vi.fn(),
  error: vi.fn(),
  onSaved: vi.fn(),
  onClose: vi.fn(),
}))

vi.mock('@tanstack/react-store', () => ({
  useStore: (_store: unknown, selector: (state: unknown) => unknown) => selector({ user: { id: 'user-1', departmentId: 'dept-1', fullName: 'Người dùng test' } }),
}))
vi.mock('@/store/session-user', () => ({ sessionUserStore: {} }))
vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({ data: { items: [{ id: 'asset-1', barcode: 'TS-001', productName: 'Máy tính xách tay' }] }, isLoading: false, error: null }),
  useMutation: (options: { mutationFn: (value: unknown) => Promise<unknown>; onSuccess?: (value: any) => void; onError?: (error: Error) => void }) => ({
    isPending: false,
    mutate: (value: unknown) => { void options.mutationFn(value).then(result => options.onSuccess?.(result)).catch(error => options.onError?.(error)) },
  }),
}))
vi.mock('./api', () => ({ read: vi.fn(), write: mocks.write }))
vi.mock('@/lib/utils', () => ({ T: { notify: { success: mocks.success, warning: mocks.warning, error: mocks.error } } }))
vi.mock('@/store/asset-movement-draft-save', () => ({ registerAssetMovementDraftSave: () => vi.fn() }))
vi.mock('../item-transfer/hooks/use-transfer-status-labels', () => ({ useTransferStatusLabels: () => ({}) }))
vi.mock('../item-transfer/components/copyable-code', () => ({ CopyableCode: () => null }))
vi.mock('./attached-components', () => ({ ComponentCountTag: () => null }))
vi.mock('./../item-transfer/components/transfer-attachments', () => ({ TransferAttachments: () => null }))
vi.mock('../item-transfer/create-page', () => ({ LocationTreePicker: () => null }))

import { MovementDraftForm } from './draft-form'

const options = {
  assetDepartmentId: 'asset-dept', assetDepartmentName: 'Quản lý tài sản', isManager: true,
  warehouses: [
    { id: 'warehouse-base', name: 'Kho cơ sở', departmentId: 'asset-dept', warehouseType: 'BASE', isDefaultBase: true },
    { id: 'warehouse-return', name: 'Kho tiếp nhận', departmentId: 'asset-dept', warehouseType: 'BASE' },
  ],
  departments: [{ id: 'dept-1', name: 'Phòng Đào tạo' }],
  rooms: [{ id: 'room-1', name: 'Phòng 101', departmentId: 'dept-1' }],
}

beforeEach(() => {
  window.matchMedia ??= (() => ({ matches: false, media: '', onchange: null, addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn() })) as typeof window.matchMedia
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} }
  mocks.write.mockReset()
  mocks.success.mockReset()
  mocks.warning.mockReset()
  mocks.error.mockReset()
  mocks.onSaved.mockReset()
  mocks.onClose.mockReset()
})
afterEach(cleanup)

describe('Asset movement user flow: recall to warehouse', () => {
  it('blocks approval submission when no asset is selected', async () => {
    render(<MovementDraftForm kind="recall" seed={{ values: { departmentId: 'dept-1', toWarehouseId: 'warehouse-return', reason: 'Không còn nhu cầu' }, items: [] }} options={options} onClose={mocks.onClose} onSaved={mocks.onSaved} />)

    fireEvent.click(screen.getByRole('button', { name: 'Gửi duyệt' }))

    await waitFor(() => expect(mocks.warning).toHaveBeenCalledWith('Vui lòng thêm ít nhất một tài sản'))
    expect(mocks.write).not.toHaveBeenCalled()
    expect(mocks.onSaved).not.toHaveBeenCalled()
  })

  it('saves a recall draft and submits it for approval with its selected asset', async () => {
    mocks.write.mockImplementation(async (url: string) => ({ item: { id: 'recall-1', code: '#TH-001', status: url.endsWith('/submit') ? 'PENDING_HOLDER_ASSESSMENT' : 'DRAFT' } }))
    render(<MovementDraftForm kind="recall" seed={{ values: { departmentId: 'dept-1', toWarehouseId: 'warehouse-return', reason: 'Tài sản không còn nhu cầu' }, items: [{ id: 'asset-1', barcode: 'TS-001', productName: 'Máy tính xách tay' }] }} options={options} onClose={mocks.onClose} onSaved={mocks.onSaved} />)

    expect(screen.getByText('TS-001')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Gửi duyệt' }))

    await waitFor(() => expect(mocks.onSaved).toHaveBeenCalledOnce())
    expect(mocks.write).toHaveBeenNthCalledWith(1, '/api/asset-recall', expect.objectContaining({
      departmentId: 'dept-1', toWarehouseId: 'warehouse-return', reason: 'Tài sản không còn nhu cầu',
      lines: [{ itemId: 'asset-1' }],
    }), 'post')
    expect(mocks.write).toHaveBeenNthCalledWith(2, '/api/asset-recall/recall-1/submit', {})
    expect(mocks.success).toHaveBeenCalledWith('Đã lưu phiếu')
    expect(mocks.onSaved).toHaveBeenCalledWith(expect.objectContaining({ status: 'PENDING_HOLDER_ASSESSMENT' }))
  })

  it('saves an allocation draft and sends the selected warehouse asset for approval', async () => {
    mocks.write.mockImplementation(async (url: string) => ({ item: { id: 'allocation-1', code: '#CP-001', status: url.endsWith('/submit') ? 'PENDING_RECEIVER_HEAD' : 'DRAFT' } }))
    render(<MovementDraftForm kind="allocation" seed={{ values: { departmentId: 'dept-1', fromWarehouseId: 'warehouse-base', toRoomId: 'room-1', reason: 'Trang bị cho phòng làm việc' }, items: [{ id: 'asset-1', barcode: 'TS-001', productName: 'Máy tính xách tay' }] }} options={options} onClose={mocks.onClose} onSaved={mocks.onSaved} />)

    fireEvent.click(screen.getByRole('button', { name: 'Gửi duyệt' }))

    await waitFor(() => expect(mocks.onSaved).toHaveBeenCalledOnce())
    expect(mocks.write).toHaveBeenNthCalledWith(1, '/api/asset-allocation', expect.objectContaining({
      departmentId: 'dept-1', fromWarehouseId: 'warehouse-base', toRoomId: 'room-1',
      reason: 'Trang bị cho phòng làm việc', lines: [{ itemId: 'asset-1' }],
    }), 'post')
    expect(mocks.write).toHaveBeenNthCalledWith(2, '/api/asset-allocation/allocation-1/submit', {})
    expect(mocks.onSaved).toHaveBeenCalledWith(expect.objectContaining({ status: 'PENDING_RECEIVER_HEAD' }))
  })
})
