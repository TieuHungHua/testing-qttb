# Kết quả kiểm thử UniAsset

| Bộ kiểm thử | Kết quả | Thời lượng | Nguồn |
| --- | --- | --- | --- |
| Unit test backend theo module | **126/126 đạt**, 0 lỗi, 0 bỏ qua | 6,18 giây | Lượt chạy ngày 16/12/2026, [kết quả terminal](ket-qua/unit-tests-backend.txt) |
| Vitest frontend | **107/107 đạt**, 0 lỗi, 0 bỏ qua | 41,99 giây | Lượt chạy lại ngày 14/12/2026, [kết quả JSON](ket-qua/vitest.json) |
| Playwright quản lý tài sản | **10/10 đạt** | 36,5 giây | Báo cáo E2E ngày 13/12/2026 |
| Playwright mua sắm đến cấp phát | **1/1 đạt** | 16,4 giây | Báo cáo E2E bổ sung ngày 13/12/2026 |
| Playwright kiểm tra ma trận quyền | **1/1 đạt** | 126,6 giây | Lượt chạy riêng trong báo cáo HTML Playwright |
| Tích hợp backend tài sản | **12 nhóm có mã kiểm thử được ghi nhận đạt** | | Báo cáo kiểm thử tích hợp |

## Vitest frontend

| Phạm vi | Số ca đạt |
| --- | ---: |
| Nạp và đăng ký route | 71/71 |
| Khóa tài sản | 10/10 |
| Danh sách phê duyệt trên dashboard | 1/1 |
| Logic cổng nhà cung cấp | 15/15 |
| API adapter cổng nhà cung cấp | 5/5 |
| Tạo phiếu thu hồi và cấp phát | 3/3 |
| Nộp hồ sơ dự thầu | 2/2 |

Các ca có dữ liệu và API giả lập đánh giá hành vi ở tầng frontend. Smoke test xác nhận các route được chọn có thể nạp và có cấu hình đăng ký. [Mã test Vitest](hcmussh-qttb-fe/src/)

## Playwright

Bộ quản lý tài sản kiểm tra trang đăng nhập, điều hướng, tra cứu tài sản, danh sách luân chuyển, sửa chữa, cấp phát, thu hồi và cấu hình quy trình trên Chromium.

Kịch bản mua sắm đối chiếu các chứng từ liên kết từ yêu cầu, kế hoạch, đấu thầu, hợp đồng đến nhập kho, rồi tạo phiếu cấp phát trên dữ liệu mẫu. Các chứng từ ở bước trước cấp phát đã có sẵn trong dữ liệu kiểm thử. [Mã test Playwright](hcmussh-qttb-fe/e2e/)

## Unit test backend theo module

| Module | Testcase | Đạt | Lỗi | Bỏ qua |
| --- | ---: | ---: | ---: | ---: |
| Quản lý tài sản | 26 | 26 | 0 | 0 |
| Ngân sách | 20 | 20 | 0 | 0 |
| Mua sắm | 20 | 20 | 0 | 0 |
| Đấu thầu | 20 | 20 | 0 | 0 |
| Kho | 20 | 20 | 0 | 0 |
| Hợp đồng | 20 | 20 | 0 | 0 |
| **Tổng** | **126** | **126** | **0** | **0** |

Các ca kiểm tra logic nghiệp vụ với phụ thuộc giả lập. Chạy bộ kiểm thử từ project backend bằng `node test/run-module-unit-tests.cjs`. [Mã chạy bộ test](qttb-be/test/run-module-unit-tests.cjs)

## Tích hợp và độ phủ backend

Các nhóm tích hợp bao gồm mô hình dữ liệu, lịch sử, cấp phát, thu hồi, yêu cầu tài sản và luân chuyển nội bộ. Mỗi nhóm có thể có nhiều phép kiểm tra trạng thái hoặc dữ liệu. [Mã test backend](qttb-be/test/)

| Phạm vi đo | Câu lệnh | Nhánh | Hàm | Dòng |
| --- | ---: | ---: | ---: | ---: |
| Tệp chọn lọc của luồng tài sản | 62,21% | 54,20% | 75,80% | 62,21% |
| Toàn mô-đun quản lý tài sản | 37,71% | 53,79% | 67,74% | 37,71% |

Hai hàng lấy từ hai báo cáo HTML coverage của backend với phạm vi tệp tương ứng. [Báo cáo kiểm thử dạng web](https://uniasset-bao-cao-kiem-thu-2026.hieu-hoang-1685.chatgpt.site/)
