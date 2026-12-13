import { expect, test } from '@playwright/test'

/**
 * Các kiểm tra không cần backend:
 * - chặn truy cập khu vực quản lí tài sản khi chưa đăng nhập
 * - form đăng nhập nội bộ hiển thị đầy đủ
 */
test.describe('Quản lí tài sản — truy cập công khai', () => {
  test('chưa đăng nhập thì bị chuyển về trang đăng nhập', async ({ page }) => {
    await page.goto('/user/asset-location')

    await expect(page.getByRole('heading', { name: 'Đăng nhập' })).toBeVisible()
    await expect(page.getByPlaceholder('Email nội bộ')).toBeVisible()

    const url = new URL(page.url())
    expect(url.pathname).toBe('/login')
    expect(url.searchParams.get('redirect')).toBe('/user/asset-location')
  })

  test('trang đăng nhập hiển thị form nội bộ và bộ chọn tài khoản demo', async ({
    page,
  }) => {
    await page.goto('/login')

    await expect(page.getByPlaceholder('Email nội bộ')).toBeVisible()
    await expect(page.getByPlaceholder('Mật khẩu')).toBeVisible()
    await expect(
      page.getByRole('button', { name: 'Đăng nhập', exact: true }),
    ).toBeVisible()

    await page.getByRole('button', { name: /Chọn tài khoản/ }).click()
    await expect(
      page.getByText('Chọn tài khoản đăng nhập', { exact: true }),
    ).toBeVisible()
    await expect(
      page.getByText('Quản trị hệ thống', { exact: true }),
    ).toBeVisible()
  })
})
