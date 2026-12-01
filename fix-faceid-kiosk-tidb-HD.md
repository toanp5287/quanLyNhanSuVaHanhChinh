# Bàn giao fix lỗi FaceID kiosk (TiDB)

## Lỗi
Khi quét FaceID check-in, backend trả:
`Error: You have an error in your SQL syntax ... near "LIMIT 1"`.

## Nguyên nhân
Luồng check-in gọi `assertMonthOpen()` → `assertMonthUnlocked()` trong `backend/src/utils/monthLock.js`.
Câu query cũ viết sai thứ tự mệnh đề: `... FOR UPDATE LIMIT 1`.
MySQL/TiDB yêu cầu `LIMIT` đứng trước `FOR UPDATE`.

## Cách sửa
Đổi dòng 8 của `backend/src/utils/monthLock.js`:

```js
// sai
"SELECT status FROM monthly_timesheets WHERE employee_id = ? AND month_year = ? FOR UPDATE LIMIT 1"

// đúng
"SELECT status FROM monthly_timesheets WHERE employee_id = ? AND month_year = ? LIMIT 1 FOR UPDATE"
```

## Áp dụng patch
Từ thư mục gốc repo:

```powershell
git apply --check fix-faceid-kiosk-tidb.patch
git apply fix-faceid-kiosk-tidb.patch
```

Nếu `backend/src/utils/monthLock.js` đã tồn tại (bản còn lỗi), xóa file đó rồi apply patch, hoặc chỉ sửa trực tiếp đúng 1 dòng như phần trên.

## Kiểm tra
```powershell
node --check backend/src/utils/monthLock.js
```
Sau đó khởi động lại backend (`npm run dev` trong `backend/`) và quét FaceID lại: không còn lỗi SQL, còn bảng công tháng `LOCKED`/`PAID` vẫn bị từ chối đúng.

## Phạm vi
Chỉ 1 file backend, không đổi schema, không đổi frontend. Không tự động commit.
