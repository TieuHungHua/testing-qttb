import { test as base, expect } from '@playwright/test'
import type { APIRequestContext } from '@playwright/test'
import { E2E } from './config'

let backendProbe: Promise<boolean> | undefined

function backendReachable(request: APIRequestContext): Promise<boolean> {
  backendProbe ??= request
    .get(`${E2E.backendURL}/api/auth/me`, {
      headers: { 'X-Requested-With': 'XMLHttpRequest' },
      failOnStatusCode: false,
      timeout: 5_000,
    })
    .then(response => [200, 401, 403].includes(response.status()))
    .catch(() => false)
  return backendProbe
}

/**
 * Test fixture cho các luồng cần đăng nhập/backend.
 * Nếu backend chưa chạy, test được skip kèm hướng dẫn thay vì fail khó hiểu.
 */
export const test = base.extend<{ backendReady: void }>({
  backendReady: [
    async ({ request }, use) => {
      const ready = await backendReachable(request)
      test.skip(
        !ready,
        `Backend chưa sẵn sàng tại ${E2E.backendURL}. Hãy chạy "npm run dev" trong thư mục qttb-be.`,
      )
      await use()
    },
    { auto: true },
  ],
})

export { expect }
