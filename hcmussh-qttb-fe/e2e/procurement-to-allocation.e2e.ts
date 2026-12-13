import { expect, test } from './support/test'
import { loginAs } from './support/auth'

const API = 'http://127.0.0.1:7021'
const QLTS_HEAD = [process.env.E2E_QLTS_EMAIL ?? '', process.env.E2E_QLTS_PASSWORD ?? ''] as const

type ApiResponse<T> = { status: number; data: T; message?: string }

test('procurement plan → tender → contract → warehouse receipt → asset allocation', async ({ page }) => {
  test.setTimeout(120_000)
  await loginAs(page, ...QLTS_HEAD)

  const api = async <T>(path: string, method = 'GET', body?: unknown): Promise<ApiResponse<T>> => page.evaluate(async ({ api, path, method, body }) => {
    const token = localStorage.getItem('accessToken')
    const response = await fetch(`${api}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
    const envelope = await response.json()
    return { status: response.status, data: envelope.data, message: envelope.message || response.statusText }
  }, { api: API, path, method, body })

  // Use an already approved local fixture so the test does not fabricate or alter
  // procurement, tender, contract, or receipt records in the shared database.
  const plans = await api<{ items: Array<{ id: string; code: string; status: string; biddingId?: string; orderId?: string }> }>('/api/procurement-plan')
  expect(plans.status).toBe(200)
  const plan = plans.data.items.find(item => item.status === 'approved' && item.biddingId && item.orderId)
  expect(plan, 'Cần có kế hoạch mẫu đã duyệt, gắn gói thầu và đơn mua').toBeTruthy()
  if (!plan?.biddingId || !plan.orderId) throw new Error('Không tìm thấy kế hoạch mua sắm có đủ dữ liệu liên kết')

  const planDetail = await api<{ item: { code: string; status: string; orderId?: string; biddingId?: string } }>(`/api/procurement-plan/detail/${plan.id}`)
  expect(planDetail.status).toBe(200)
  expect(planDetail.data.item.status).toBe('approved')
  expect(planDetail.data.item.biddingId).toBe(plan.biddingId)
  expect(planDetail.data.item.orderId).toBe(plan.orderId)

  const tenderResponse = await api<{ item: { id: string; biddingCode: string; status: string; planId: string; contract?: { id: string; code: string; status: string } | null } }>(`/api/bidding/${plan.biddingId}`)
  expect(tenderResponse.status).toBe(200)
  const tender = tenderResponse.data.item
  expect(tender.planId).toBe(plan.id)
  expect(tender.status).toBe('AWARDED')
  expect(tender.contract?.id).toBeTruthy()

  const contractResponse = await api<{ item: { id: string; code: string; status: string } }>(`/api/contract/${tender.contract!.id}`)
  expect(contractResponse.status).toBe(200)
  expect(contractResponse.data.item.status).toBe('COMPLETED')

  const orderResponse = await api<{ items: Array<{ id: string; contractId?: string; planId?: string; orderCode: string }> }>('/api/order/all?page=1&pageSize=100')
  expect(orderResponse.status).toBe(200)
  const order = orderResponse.data.items.find(item => item.id === plan.orderId)
  expect(order).toBeTruthy()
  expect(order?.planId).toBe(plan.id)
  expect(order?.contractId).toBe(tender.contract!.id)

  const receiptsResponse = await api<{ items: Array<{ id: string; receiptCode: string; orderId: string; status: string; warehouseId: string; warehouseName?: string }> }>(`/api/warehouse-receipt/all?page=1&pageSize=100&orderId=${plan.orderId}`)
  expect(receiptsResponse.status).toBe(200)
  const receipt = receiptsResponse.data.items.find(item => item.orderId === plan.orderId && item.status === 'CONFIRMED')
  expect(receipt, 'Đơn mua phải có phiếu nhập kho đã xác nhận').toBeTruthy()

  const linesResponse = await api<{ items: Array<{ byDepartment: Array<{ departmentId: string; departmentName: string; prfIds?: string[]; prfCodes?: string[] }> }> }>(`/api/order/${plan.orderId}/plan-lines`)
  expect(linesResponse.status).toBe(200)
  const allocationTarget = linesResponse.data.items.flatMap(line => line.byDepartment).find(target => target.departmentId && (target.prfIds?.length ?? 0) > 0)
  expect(allocationTarget, 'Kế hoạch cần có dòng theo phòng ban và yêu cầu mua sắm nguồn').toBeTruthy()
  expect(allocationTarget!.prfCodes?.length).toBeGreaterThan(0)
  console.log(`FLOW_RECORDS PRF=${allocationTarget!.prfCodes!.join(',')} PLAN=${planDetail.data.item.code} TENDER=${tender.biddingCode} CONTRACT=${tender.contract!.code} ORDER=${order?.orderCode}`)

  const available = await api<{ items: Array<{ itemId: string }> }>(
    `/api/order/${plan.orderId}/department/${allocationTarget!.departmentId}/allocatable-items?warehouseId=${receipt!.warehouseId}`,
  )
  expect(available.status).toBe(200)
  expect(available.data.items.length, 'Kho nhận phải có tài sản đủ điều kiện để mở bước cấp phát').toBeGreaterThan(0)

  // Open each real user page in the chain and verify that the linked records render.
  for (const [route, visibleText] of [
    [`/user/procurement-plan/${plan.id}`, planDetail.data.item.code],
    [`/user/bidding/${tender.id}`, tender.biddingCode],
    [`/user/contracts/${tender.contract!.id}`, tender.contract!.code],
    [`/user/warehouse/po/${plan.orderId}`, order!.orderCode],
    [`/user/warehouse/receipt/${receipt!.id}`, receipt!.receiptCode],
  ] as const) {
    await page.goto(route)
    await expect(page.getByText(visibleText, { exact: false }).first()).toBeVisible({ timeout: 15_000 })
  }

  await page.goto('/user/order-allocation')
  await page.getByRole('button', { name: /Tạo phiếu cấp phát/ }).click()
  await page.getByText('Từ mua sắm (đơn mua)', { exact: true }).click()
  await expect(page.getByText('Tạo phiếu cấp phát từ mua sắm', { exact: true })).toBeVisible()

  let draftId: string | undefined
  try {
    await page.getByRole('combobox', { name: 'Đơn mua' }).click()
    await page.locator('.ant-select-item-option').filter({ hasText: order!.orderCode }).click()
    await page.getByRole('button', { name: 'Tiếp tục', exact: true }).click()

    const warehouse = receiptsResponse.data.items.find(item => item.orderId === plan.orderId && item.status === 'CONFIRMED' && item.warehouseId === receipt!.warehouseId)
    await page.getByRole('combobox', { name: 'Phòng nhận', exact: true }).click()
    await page.locator('.ant-select-item-option').filter({ hasText: allocationTarget!.departmentName }).click()
    await page.getByRole('combobox', { name: 'Kho nguồn' }).click()
    await page.locator('.ant-select-item-option').filter({ hasText: warehouse!.warehouseName || '' }).click()
    await page.getByRole('checkbox').first().check()

    // Tag the only write with PW-E2E so the resulting draft is identifiable.
    await page.route('**/api/order/allocate', async route => {
      const body = route.request().postDataJSON() as Record<string, unknown>
      await route.continue({ postData: JSON.stringify({ ...body, reason: 'PW-E2E Playwright procurement-to-allocation' }) })
    })
    const [createdResponse] = await Promise.all([
      page.waitForResponse(response => response.url().includes('/api/order/allocate') && response.request().method() === 'POST'),
      page.getByRole('button', { name: 'Lập đợt cấp phát', exact: true }).click(),
    ])
    expect(createdResponse.status()).toBe(200)
    const createdEnvelope = await createdResponse.json()
    draftId = createdEnvelope?.data?.item?.groupId
    expect(draftId).toBeTruthy()
    expect(createdEnvelope?.data?.item?.status).toBe('DRAFT')
    console.log(`PW-E2E allocation draft: ${createdEnvelope.data.item.code} (${draftId})`)
  } finally {
    if (draftId) {
      const cancelled = await api<{ item: { status: string } }>(`/api/order/allocate/${draftId}/cancel`, 'POST', { reason: 'PW-E2E cleanup after successful allocation draft check' })
      expect(cancelled.status).toBe(200)
      console.log(`PW-E2E allocation draft cancelled after verification: ${draftId}`)
    }
  }
})
