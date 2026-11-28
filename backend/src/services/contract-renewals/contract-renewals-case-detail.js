import { resolveDetailAccess } from "./contract-renewals-detail-access.js";
import {
  buildChangeHistorySection,
  buildCompensationSection,
  buildContractSection,
  buildEmployeeSection,
  buildFilesSection,
  loadDetailContext,
} from "./contract-renewals-detail-core.js";
import {
  buildAttendanceSection,
  buildCurrentCaseSection,
  buildEvaluationSection,
  buildPriorRenewalsSection,
  buildRewardsSection,
} from "./contract-renewals-detail-related.js";
import { getProfileReviewState } from "./contract-renewals-profile-review.js";

export const getContractRenewalCaseDetail = async (user, params = {}) => {
  const context = await loadDetailContext(params);
  const access = await resolveDetailAccess(user, context.employee, context.caseId);
  const permissions = access.permissions;
  const [
    employee,
    current_contract,
    contract_files,
    compensation,
    change_history,
    attendance_leave_violations,
    evaluation,
    rewards_discipline,
    prior_renewals,
    current_renewal,
  ] = await Promise.all([
    buildEmployeeSection(context, permissions),
    Promise.resolve(buildContractSection(context)),
    buildFilesSection(context, permissions),
    buildCompensationSection(context, permissions),
    buildChangeHistorySection(context, permissions),
    buildAttendanceSection(context, permissions),
    buildEvaluationSection(context, permissions),
    buildRewardsSection(context, permissions),
    buildPriorRenewalsSection(context, permissions),
    buildCurrentCaseSection(context),
  ]);
  const profileReview = await getProfileReviewState(context.caseId);

  return {
    case_id: context.caseId,
    employee_id: context.employeeId,
    contract_id: context.contractId,
    role: access.role,
    permissions,
    profile_review: profileReview,
    employee,
    current_contract,
    contract_files,
    compensation,
    change_history,
    attendance_leave_violations,
    evaluation,
    rewards_discipline,
    prior_renewals,
    current_renewal,
    generated_at: new Date().toISOString().slice(0, 19).replace("T", " "),
    limitations: [
      "Chỉ đọc dữ liệu từ bảng/model hiện có; không tạo bản ghi mẫu hoặc bảng mới.",
      "Không có nguồn dữ liệu riêng cho phụ lục và khoản bổ sung; các nội dung đã lưu trong contract_files/proposal JSON được hiển thị nếu có.",
      "Dữ liệu chấm công, nghỉ phép, kỷ luật chỉ là tham khảo; hệ thống không tự đánh giá nhân viên.",
      "Các nhóm không có nguồn dữ liệu hoặc ngoài phạm vi truy cập được trả về trạng thái tương ứng.",
    ],
  };
};
