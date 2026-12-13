# testing-qttb

Mã nguồn kiểm thử đồ án UniAsset (Quản trị thiết bị). Có 43 tệp mã nguồn, cấu hình và hỗ trợ để xem trực tiếp trên GitHub.

- [Frontend và Vitest](hcmussh-qttb-fe/src/)
- [Playwright](hcmussh-qttb-fe/e2e/)
- [Backend và SQL](qttb-be/test/)
- [Kết quả kiểm thử trên GitHub](KET_QUA_KIEM_THU.md)
- [Báo cáo kiểm thử dạng web](https://uniasset-bao-cao-kiem-thu-2026.hieu-hoang-1685.chatgpt.site/)

Bản này giữ cấu trúc thư mục frontend và backend để đối chiếu với hai project gốc.
Các tệp test gọi module của ứng dụng, vì vậy khi chạy cần có hai project cùng các dependency tương ứng.

## Frontend

Từ project hcmussh-qttb-fe, chạy `npm test` để chạy Vitest.

## Playwright

Từ project hcmussh-qttb-fe, cài Chromium bằng `npx playwright install chromium`
rồi chạy `npm run test:e2e`. Các kịch bản đăng nhập cần backend kiểm thử,
tài khoản thử nghiệm và dữ liệu mẫu phù hợp.

Cấu hình E2E_BASE_URL và E2E_BACKEND_URL trỏ vào môi trường kiểm thử.
Đặt E2E_STAFF_EMAIL và E2E_STAFF_PASSWORD cho kịch bản nhân viên,
E2E_QLTS_EMAIL và E2E_QLTS_PASSWORD cho luồng mua sắm,
và E2E_PROBE_ACCOUNTS là mảng JSON các cặp [email, mật khẩu] cho kịch bản ma trận quyền.
Các giá trị đăng nhập được đọc từ biến môi trường trong bản chia sẻ.

## Backend

Từ project qttb-be, chạy `npm run test:asset-movement` cho luồng nghiệp vụ tài sản.
Dùng `npm run test:asset-movement:coverage` hoặc `npm run test:md-asset:coverage`
cho hai phạm vi độ phủ. Các bài tích hợp cần môi trường backend và dữ liệu kiểm thử.
