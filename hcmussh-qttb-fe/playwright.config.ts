import { defineConfig, devices } from '@playwright/test'
import { E2E } from './e2e/support/config'

const frontendPort = new URL(E2E.baseURL).port || '3000'

/**
 * Cấu hình Playwright cho bộ test end-to-end khu vực "Quản lí tài sản".
 *
 * - Tự khởi động Vite dev server (trừ khi E2E_MANAGE_SERVER=0).
 * - Backend KHÔNG được tự khởi động vì cần PostgreSQL/Redis; hãy chạy
 *   `npm run dev` trong thư mục qttb-be trước khi test.
 * - Test cần backend sẽ tự skip nếu backend chưa sẵn sàng.
 */
export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.e2e.ts',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  timeout: 45_000,
  expect: {
    timeout: 10_000,
  },
  reporter: [
    ['list'],
    ['html', { open: 'never', outputFolder: 'playwright-report' }],
  ],
  use: {
    baseURL: E2E.baseURL,
    locale: 'vi-VN',
    timezoneId: 'Asia/Ho_Chi_Minh',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: E2E.manageServer
    ? {
        command: `npm run dev -- --port ${frontendPort} --strictPort`,
        url: E2E.baseURL,
        reuseExistingServer: !process.env.CI,
        timeout: 120_000,
        stdout: 'pipe',
        stderr: 'pipe',
      }
    : undefined,
})
