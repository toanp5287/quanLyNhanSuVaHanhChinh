import {
  INTENT_NOTIFICATION_TITLE,
  INTENT_QUESTION,
} from "./contract-renewals-common.js";

export { INTENT_NOTIFICATION_TITLE, INTENT_QUESTION };

const text = (value) => String(value ?? "").trim();
const display = (value) => text(value) || "-";

export const displayDate = (value) => {
  const raw = text(value);
  if (!raw) return "-";
  const [datePart, timePart] = raw.split(" ");
  const [year, month, day] = datePart.split("-");
  if (!year || !month || !day) return raw;
  const date = `${day}/${month}/${year}`;
  return timePart ? `${date} ${timePart.slice(0, 5)}` : date;
};

export const contractTypeLabel = (value) => {
  const raw = text(value);
  if (raw.toUpperCase() === "FIXED_TERM") return "Xác định thời hạn";
  if (raw.toUpperCase() === "INDEFINITE") return "Không xác định thời hạn";
  if (raw.toUpperCase() === "PROBATION") return "Thử việc";
  return display(raw);
};

export const buildIntentTemplate = (row = {}, requestContent = "", dueAt = null) => {
  const employee = {
    employee_code: display(row.employee_code),
    full_name: display(row.full_name),
    department_name: display(row.department_name),
    position_name: display(row.position_name),
    hire_date: displayDate(row.hire_date),
    manager_name: display(row.manager_name),
    work_status: display(row.work_status),
  };
  const contract = {
    contract_code: display(row.contract_code),
    contract_type: contractTypeLabel(row.contract_type),
    start_date: displayDate(row.start_date),
    end_date: displayDate(row.end_date),
    status: display(row.contract_status),
  };
  const responseDueAt = displayDate(dueAt || row.response_due_at);
  const lines = [
    INTENT_NOTIFICATION_TITLE,
    `Mã nhân viên: ${employee.employee_code}`,
    `Họ tên: ${employee.full_name}`,
    `Phòng ban: ${employee.department_name}`,
    `Chức danh: ${employee.position_name}`,
    `Ngày vào làm: ${employee.hire_date}`,
    `Quản lý trực tiếp: ${employee.manager_name}`,
    `Trạng thái làm việc: ${employee.work_status}`,
    `Mã hợp đồng: ${contract.contract_code}`,
    `Loại hợp đồng: ${contract.contract_type}`,
    `Ngày bắt đầu: ${contract.start_date}`,
    `Ngày kết thúc: ${contract.end_date}`,
    `Trạng thái hợp đồng: ${contract.status}`,
    `Hạn phản hồi: ${responseDueAt}`,
    INTENT_QUESTION,
    `Nội dung yêu cầu từ HR: ${display(requestContent)}`,
    "Vui lòng chọn Đồng ý hoặc Không đồng ý. Nếu Không đồng ý, bạn cần nêu rõ lý do.",
  ];
  const fullMessage = lines.join("\n");
  return {
    title: INTENT_NOTIFICATION_TITLE,
    full_message: fullMessage,
    message: fullMessage.slice(0, 500),
    payload: {
      template_title: INTENT_NOTIFICATION_TITLE,
      template_message: fullMessage,
      question: INTENT_QUESTION,
      employee,
      contract,
      response_due_at: text(dueAt || row.response_due_at) || null,
      response_due_at_display: responseDueAt,
    },
  };
};
