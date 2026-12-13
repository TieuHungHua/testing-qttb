import { describe, expect, it } from 'vitest'

const pageLoaders = import.meta.glob('./**/*.tsx')

const pageGroups: Array<{ name: string; matches: (path: string) => boolean }> = [
  {
    name: 'Mua sắm',
    matches: path => path.includes('/prf-collection/') || path.includes('/procurement-plan/'),
  },
  {
    name: 'Hệ thống & Đối tác',
    matches: path =>
      path.endsWith('/department-space.tsx') ||
      path.includes('/(settings)/') ||
      path.includes('/(suppliers)/'),
  },
  {
    name: 'Đấu thầu',
    matches: path =>
      path.includes('/bidding/') ||
      path.includes('/bidding-notice/') ||
      path.includes('/bidding-package/') ||
      path.includes('/bidding-submissions/') ||
      path.includes('/bidding-results/') ||
      path.includes('/bidding-result-approvals/') ||
      path.includes('/bidding-evaluation/'),
  },
  {
    name: 'Kho',
    matches: path =>
      path.includes('/warehouse/') ||
      path.includes('/order-allocation/') ||
      path.includes('/allocation-demand/'),
  },
  {
    name: 'Quản lý tài sản',
    matches: path =>
      /\/asset-[^/]+\.tsx$/.test(path) ||
      path.includes('/asset-transfer-requests/') ||
      /\/item-(transfer|repair-request|evaluation)(\/|\.|-)/.test(path),
  },
]

describe.sequential('route page smoke tests', () => {
  for (const group of pageGroups) {
    const paths = Object.keys(pageLoaders).filter(group.matches).sort()
    describe.sequential(group.name, () => {
      it.each(paths)('%s imports a registered page route', async path => {
        const loadPage = pageLoaders[path]
        expect(loadPage, `No Vite module loader for ${path}`).toBeTypeOf('function')
        const page = await loadPage!()
        expect(page.Route, `${path} does not export its TanStack Route`).toBeDefined()
      })
    })
  }

  const supplierPages = Object.keys(pageLoaders)
    .filter(path =>
      path.includes('/supplier-portal/') ||
      ['./supplier.tsx', './register-supplier.tsx', './login.tsx'].includes(path),
    )
    .sort()
  describe.sequential('Supplier portal, every route page', () => {
    it.each(supplierPages)('%s imports a registered page route', async path => {
      const loadPage = pageLoaders[path]
      expect(loadPage, `No Vite module loader for ${path}`).toBeTypeOf('function')
      const page = await loadPage!()
      expect(page.Route, `${path} does not export its TanStack Route`).toBeDefined()
    })
  })
})
