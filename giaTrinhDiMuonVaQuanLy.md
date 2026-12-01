# ĐẶC TẢ KỸ THUẬT: MODULE GIẢI TRÌNH ĐI MUỘN (LATE EXPLANATION)

- **Hệ thống:** `hr_management` (Node.js / Express 5 / ES Modules / MySQL-TiDB / Vanilla JS + Tailwind CSS + SSE)
- **Phiên bản:** `v1.3` (Chỉ áp dụng cho Nhân viên)
- **Đường dẫn:** `docs/specs/late-explanation-spec.md`

---

## 1. Phạm vi Áp dụng
- **Chỉ áp dụng cho Nhân viên (`role === 'EMPLOYEE'`, bao gồm cả nhân viên chuyên môn cấp cao/Senior).**
- **Miễn trừ cho Cấp Quản lý trở lên (`role !== 'EMPLOYEE'`):** Khi check-in FaceID muộn, hệ thống vẫn lưu giờ chấm công bình thường nhưng **bỏ qua hoàn toàn** hook ân hạn, không tạo đơn giải trình và không tính phạt đi muộn.

---

## 2. Database (Đã tạo sẵn — KHÔNG chạy lại migration)
4 bảng sau **đã tồn tại trong DB** với khóa chính/khóa ngoại kiểu `INT` (AI chỉ đối chiếu tên cột, không chạy lại `CREATE TABLE` hay `ALTER TABLE`):
- `approval_delegations`: Ủy quyền duyệt thay (`delegator_id`, `delegate_id`, `scope`, `start_at`, `end_at`, `is_active`).
- `attendance_grace_usages`: Lưu các lần dùng ân hạn theo `(employee_id, cycle_month)`.
- `attendance_late_explanations`: Vòng đời đơn giải trình (`attendance_id` UNIQUE, `submission_status`, `approval_status`, `hr_status`, `escalation_level`, `reminded_24h_at`, `escalated_48h_at`).
- `attendance_late_escalation_logs`: Lịch sử nhắc nhở/leo thang (`trigger_type` là `VARCHAR(50)`, có sẵn `attendance_id`, `monthly_late_count`, `consecutive_late_days`).

**Tham số quy chế** đọc từ `attendance_policies.rules_json` (ưu tiên `work_shifts.policy_id`, fallback `is_default = 1`):
```json
{
  "grace_late_minutes": 5,
  "grace_late_monthly_quota": 3,
  "late_explain_deadline_hours": 24,
  "late_approval_reminder_hours": 24,
  "late_approval_escalate_hours": 48,
  "late_escalation": {
    "warning_min_count": 1,
    "escalation_min_count": 3,
    "disciplinary_min_count": 5,
    "consecutive_days_limit": 3
  }
}
