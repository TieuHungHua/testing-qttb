// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { read } from '@/modules/md-assets/asset-movement/api'
import { useDashboardWork } from './dashboard-work'

vi.mock('@tanstack/react-store', () => ({
  useStore: () => ({
    id: 'approver',
    departmentId: 'assets',
    roles: ['dept_director'],
  }),
}))
vi.mock('@/store', () => ({ sessionUserStore: {} }))
vi.mock('@/helper/role', () => ({
  useHasRole: (...roles: string[]) => roles.includes('dept_director'),
  useIsAdmin: () => false,
}))
vi.mock('@/modules/md-department/department/hooks/use-department', () => ({
  useDepartmentList: () => ({ data: [], isLoading: false }),
}))
vi.mock(
  '@/modules/md-procurement/prf-collection/hooks/use-prf-collection',
  () => ({
    useCollectionRounds: () => ({ data: { items: [] }, isPending: false }),
  }),
)
vi.mock('@/modules/md-assets/asset-movement/pipeline', () => ({
  usePipelineAccess: () => ({
    data: {
      items: {
        transfer: { workDocumentIds: [] },
        allocation: { workDocumentIds: [] },
        recall: { workDocumentIds: [] },
      },
    },
  }),
}))
vi.mock('@/modules/md-assets/asset-movement/api', () => ({
  read: vi.fn(),
  useMovementOptions: () => ({ data: { assetDepartmentId: 'assets' } }),
}))
vi.mock('@/lib/axios-instance', () => ({
  default: {
    get: async () => ({ data: { page: { list: [], pageTotal: 0 } } }),
  },
}))

describe('dashboard approval list', () => {
  it('uses the active workflow assignment and reads movement pages beyond the first', async () => {
    const order = (id: string) => ({
      id,
      code: id,
      status: 'PENDING_QLVT_HEAD',
      departmentId: 'other-department',
      createdAt: '2025-10-01',
    })
    vi.mocked(read).mockImplementation(async (url, params) => {
      if (url === '/api/asset-allocation/all') {
        return {
          items: [
            order(params?.pageNumber === 1 ? 'assigned-elsewhere' : 'mine'),
          ],
          totalRecords: 2,
        }
      }
      if (url.startsWith('/api/asset-pipeline/runtime/')) {
        return {
          nodes: [
            {
              id: 'approve',
              active: true,
              delegated: url.endsWith('/mine') ? null : false,
            },
          ],
        }
      }
      return { items: [], totalRecords: 0 }
    })
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    function Wrapper({ children }: { children: ReactNode }) {
      return (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      )
    }
    const { result, unmount } = renderHook(() => useDashboardWork([], []), {
      wrapper: Wrapper,
    })
    await waitFor(() => expect(result.current.approvalsPending).toBe(false))
    expect(result.current.approvalsError).toBe(false)
    expect(result.current.allocations.data).toHaveLength(2)
    expect(result.current.approvalRows.map((row) => row.id)).toEqual(['mine'])
    unmount()
    client.clear()
  })
})
