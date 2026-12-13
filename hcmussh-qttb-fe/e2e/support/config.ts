/**
 * Cấu hình dùng chung cho bộ test E2E.
 *
 * Có thể override bằng biến môi trường khi chạy:
 *   E2E_BASE_URL, E2E_BACKEND_URL, E2E_STAFF_EMAIL, E2E_STAFF_PASSWORD,
 *   E2E_MANAGE_SERVER=0 (không tự khởi động Vite dev server).
 */
export const E2E = {
  baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:3000',
  backendURL:
    process.env.E2E_BACKEND_URL ??
    process.env.VITE_APP_URL ??
    'http://127.0.0.1:7021',
  staffEmail: process.env.E2E_STAFF_EMAIL ?? '',
  staffPassword: process.env.E2E_STAFF_PASSWORD ?? '',
  manageServer: process.env.E2E_MANAGE_SERVER !== '0',
}
