import type { Page } from '@playwright/test'
import { E2E } from './config'
import { expect } from './test'

/**
 * Đăng nhập cổng nội bộ bằng tài khoản chỉ định.
 * Không truyền tham số thì dùng tài khoản cấu hình trong E2E_STAFF_*.
 */
export async function loginAs(
  page: Page,
  email: string = E2E.staffEmail,
  password: string = E2E.staffPassword,
): Promise<void> {
  // Xóa phiên cũ (nếu có) để có thể đăng nhập lại bằng tài khoản khác trong cùng context.
  await page
    .evaluate(() => {
      localStorage.clear()
      sessionStorage.clear()
    })
    .catch(() => undefined)
  await page.goto('/login')
  await expect(page.getByRole('heading', { name: 'Đăng nhập' })).toBeVisible()
  await page.getByPlaceholder('Email nội bộ').fill(email)
  await page.getByPlaceholder('Mật khẩu').fill(password)
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click()

  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('accessToken')), {
      message: `Không nhận được access token sau khi đăng nhập bằng ${email}`,
      timeout: 20_000,
    })
    .toBeTruthy()
  await expect(page).toHaveURL(/\/user\/dashboard/, { timeout: 20_000 })
}

/** Giữ tên cũ cho các spec Quản lí tài sản đang dùng. */
export async function loginAsStaff(page: Page): Promise<void> {
  await loginAs(page)
}
