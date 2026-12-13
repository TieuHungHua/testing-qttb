import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { expect, test } from './support/test'
import { loginAs } from './support/auth'

const accounts: Array<[string, string]> = JSON.parse(process.env.E2E_PROBE_ACCOUNTS ?? '[]')

const routes = [
  '/user/prf-collection',
  '/user/procurement-plan',
  '/user/bidding',
  '/user/bidding-result-approvals',
  '/user/contracts',
  '/user/warehouse/po',
  '/user/warehouse/receipt',
  '/user/order-allocation',
  '/user/allocation-demand',
]

test('probe access matrix', async ({ page }) => {
  test.setTimeout(300_000)
  const events: string[] = []
  page.on('request', r => {
    if (r.url().includes('/api/auth/login')) events.push(`>> ${r.method()} ${r.url()}`)
  })
  page.on('response', async r => {
    if (r.url().includes('/api/auth/login')) events.push(`<< ${r.status()} ${r.url()} ${await r.text().catch(() => '')}`.slice(0, 300))
  })
  page.on('requestfailed', r => events.push(`!! ${r.url()} ${r.failure()?.errorText}`))
  page.on('console', m => {
    if (m.type() === 'error') events.push(`console: ${m.text()}`.slice(0, 300))
  })

  const results: Array<Record<string, unknown>> = []
  for (const [email, password] of accounts) {
    events.push(`=== login ${email}`)
    await loginAs(page, email, password)
    events.push(`=== logged in ${email}`)
    for (const route of routes) {
      await page.goto(route)
      await page.waitForTimeout(1200)
      const url = page.url()
      const title = await page.title()
      const forbidden = await page
        .getByText('Bạn không có quyền truy cập trang này.')
        .count()
      results.push({ email, route, url: new URL(url).pathname + new URL(url).search, title, forbidden })
    }
  }
  writeFileSync(join(tmpdir(), 'e2e-probe.json'), JSON.stringify(results, null, 2), 'utf8')
  writeFileSync(join(tmpdir(), 'e2e-probe-events.txt'), events.join('\n'), 'utf8')
  expect(results.length).toBeGreaterThan(0)
})
