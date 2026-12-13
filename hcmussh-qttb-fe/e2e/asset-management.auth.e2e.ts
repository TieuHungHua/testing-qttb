import { expect, test } from './support/test'
import { loginAsStaff } from './support/auth'

/**
 * E2E cho khu vực "Quản lí tài sản" (chỉ cổng nội bộ).
 * Yêu cầu backend qttb-be đang chạy cùng PostgreSQL/Redis.
 */
test.describe('Quản lí tài sản — cổng nội bộ', () => {
  test.beforeEach(async ({ page }) => {
    await loginAsStaff(page)
  })

  test('mở "Tra cứu tài sản" từ menu điều hướng', async ({ page }) => {
    await page.getByRole('menuitem', { name: /Quản lí tài sản/ }).click()

    const assetLookup = page.getByRole('menuitem', {
      name: /Tra cứu tài sản/,
    })
    await expect(assetLookup).toBeVisible()
    await assetLookup.click()

    await expect(page).toHaveURL(/\/user\/asset-location/)
    await expect(page).toHaveTitle('Tra cứu tài sản')
  })

  test('trang Tra cứu tài sản hiển thị cây tra cứu và ô tìm kiếm', async ({
    page,
  }) => {
    await page.goto('/user/asset-location')

    await expect(page).toHaveTitle('Tra cứu tài sản')
    await expect(page.getByText('Cây tra cứu', { exact: true })).toBeVisible()
    await expect(
      page.getByPlaceholder('Tìm theo mã tài sản, tên, model, phòng...'),
    ).toBeVisible()
  })

  test('URL cũ /user/asset-search được chuyển sang trang tra cứu', async ({
    page,
  }) => {
    await page.goto('/user/asset-search')

    await expect(page).toHaveURL(/\/user\/asset-location/)
    await expect(page).toHaveTitle('Tra cứu tài sản')
  })

  test('trang Phiếu luân chuyển tài sản hiển thị bảng danh sách', async ({
    page,
  }) => {
    await page.goto('/user/item-transfer?view=internal')

    await expect(page).toHaveTitle('Phiếu luân chuyển tài sản')
    await expect(
      page.getByRole('columnheader', { name: 'Mã phiếu' }),
    ).toBeVisible()
    await expect(
      page.getByRole('columnheader', { name: 'Trạng thái' }),
    ).toBeVisible()
  })

  test('trang Phiếu sửa chữa tài sản hiển thị danh sách và nút đề xuất', async ({
    page,
  }) => {
    await page.goto('/user/item-repair-request')

    await expect(page).toHaveTitle('Phiếu sửa chữa tài sản')
    await expect(
      page.getByText('Danh sách phiếu sửa chữa', { exact: true }),
    ).toBeVisible()
    await expect(
      page.getByRole('button', { name: /Đề xuất sửa chữa/ }),
    ).toBeVisible()
  })

  test('trang Cấp phát tài sản mở từ URL cũ', async ({ page }) => {
    await page.goto('/user/asset-allocation')

    await expect(page).toHaveURL(/\/user\/item-transfer/)
    await expect(page).toHaveTitle('Cấp phát tài sản')
    await expect(page.getByPlaceholder('Tìm mã phiếu, lý do…')).toBeVisible()
  })

  test('trang Thu hồi tài sản mở từ URL cũ', async ({ page }) => {
    await page.goto('/user/asset-recall')

    await expect(page).toHaveURL(/\/user\/item-transfer/)
    await expect(page).toHaveTitle('Thu hồi tài sản')
  })

  test('trang Cài đặt pipeline vận hành tài sản dành cho admin', async ({
    page,
  }) => {
    await page.goto('/user/config/asset-movement')

    await expect(page).toHaveTitle('Cài đặt pipeline vận hành tài sản')
    await expect(
      page.getByText('Phòng ban quản lý vật tư', { exact: true }),
    ).toBeVisible()
  })
})
