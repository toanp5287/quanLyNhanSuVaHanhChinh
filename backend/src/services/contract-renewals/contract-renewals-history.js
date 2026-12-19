import { db } from "../../config/database.js";
import {
  buildScopeClause,
  fail,
  isSchemaMissingError,
  normalizeText,
  parsePositiveInt,
} from "./contract-renewals-common.js";

const parseJsonSafe = (value) => {
  if (!value) return null;
  if (typeof value === "object") return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
};

const ACTION_LABELS = {
  STEP_1_CASE_CREATED: "Khởi tạo hồ sơ tái ký",
  STEP_2_PROFILE_REVIEWED: "HR kiểm tra hồ sơ nhân sự",
  STEP_3_INTENT_REQUEST_SENT: "HR gửi yêu cầu xác nhận nguyện vọng cho nhân viên",
  STEP_4_INTENT_RESPONSE_RECEIVED: "Nhân viên phản hồi nguyện vọng tái ký",
  STEP_5_EVALUATION_REQUEST_SENT: "HR gửi yêu cầu đánh giá tới quản lý trực tiếp",
  STEP_5_MANAGER_EVALUATION_RECORDED: "Quản lý trực tiếp gửi kết quả đánh giá",
  STEP_5_HR_EVALUATION_RECORDED: "HR ghi nhận đánh giá",
  STEP_5_NO_RENEWAL_CONFIRMED: "HR xác nhận không tái ký & thông báo kết thúc HĐ",
  STEP_6_PROPOSAL_SAVED: "HR lưu nháp đề xuất tái ký",
  STEP_6_PROPOSAL_SUBMITTED: "HR gửi đề xuất tái ký",
  STEP_6_PROPOSAL_RESUBMITTED: "HR bổ sung và gửi lại đề xuất tái ký",
  STEP_7_CB_REVIEWED: "C&B kiểm tra chế độ lương",
  STEP_7_CB_RETURNED: "C&B yêu cầu bổ sung đề xuất",
  STEP_8_APPROVED: "Quản lý trực tiếp phê duyệt đơn tái ký",
  STEP_8_RETURNED: "Quản lý trực tiếp yêu cầu bổ sung đề xuất",
  STEP_8_REJECTED: "Quản lý trực tiếp từ chối đơn tái ký",
  STEP_9_DRAFT_ASSIGNED: "Phân công soạn thảo hợp đồng mới",
  STEP_9_DRAFT_SAVED: "Lưu dự thảo hợp đồng mới",
  STEP_9_DRAFT_SUBMITTED: "Gửi dự thảo hợp đồng cho nhân viên xem xét",
  STEP_10_EMPLOYEE_REVIEWED: "Nhân viên xem xét hợp đồng mới",
  STEP_11_SIGNERS_ASSIGNED: "Phân công ký hợp đồng",
  STEP_11_SIGNING_READY: "Xác nhận sẵn sàng ký",
  STEP_11_SIGNATURE_RECORDED: "Ghi nhận chữ ký hợp đồng",
  STEP_12_COMPLETED: "Hoàn tất ký kết & kích hoạt hợp đồng mới",
  EMPLOYEE_DECLINED_RENEWAL: "Nhân viên từ chối tái ký hợp đồng",
  COUNTER_OFFER_CREATED: "HR tạo đề xuất thương lượng lại (vòng mới)",
  EXPIRY_CONFIRMED_AFTER_DECLINE: "HR xác nhận chấm dứt hợp đồng khi hết hạn",
};

const STAGE_LABELS = {
  STEP_1_DETECT: "Bước 1: Phát hiện sắp hết hạn",
  STEP_2_PROFILE_REVIEW: "Bước 2: Kiểm tra hồ sơ",
  STEP_3_INTENT_REQUEST: "Bước 3: Gửi yêu cầu xác nhận",
  STEP_4_EMPLOYEE_RESPONSE: "Bước 4: Nhân viên phản hồi",
  STEP_4_READY_FOR_EVALUATION: "Bước 4: Chờ gửi yêu cầu đánh giá",
  STEP_5_EVALUATION: "Bước 5: Quản lý trực tiếp đánh giá",
  STEP_6_PROPOSAL: "Bước 6: Lập đề xuất tái ký",
  STEP_7_CB_REVIEW: "Bước 7: C&B kiểm tra lương",
  STEP_8_APPROVAL: "Bước 8: Quản lý trực tiếp phê duyệt",
  STEP_9_DRAFTING: "Bước 9: Soạn thảo hợp đồng mới",
  STEP_10_EMPLOYEE_REVIEW: "Bước 10: Nhân viên xem xét hợp đồng",
  STEP_11_SIGNING: "Bước 11: Ký hợp đồng",
  STEP_12_COMPLETED: "Bước 12: Hoàn tất tái ký",
  EMPLOYEE_DECLINED: "Nhân viên từ chối tái ký",
  CLOSED_NO_RENEWAL: "Đã chốt chấm dứt khi hết hạn",
};

const classifyOutcome = (row) => {
  const status = String(row.case_status || "").toUpperCase();
  const resultCode = String(row.result_code || "").toUpperCase();
  const intent = normalizeText(row.employee_intent);

  if (
    status === "EMPLOYEE_DECLINED" ||
    resultCode === "EMPLOYEE_DECLINED" ||
    (intent === "Không đồng ý" && (status === "NOT_RENEWED" || Number(row.is_open) === 0))
  ) {
    return {
      outcome_type: "DECLINED",
      outcome_code: "EMPLOYEE_DECLINED",
      outcome_label: "Nhân viên từ chối tái ký",
    };
  }
  if (intent === "Không đồng ý") {
    return {
      outcome_type: "DECLINED",
      outcome_code: "EMPLOYEE_DECLINED_PENDING",
      outcome_label: "NV từ chối (chờ HR đóng)",
    };
  }
  if (
    status === "NOT_RENEWED" ||
    status === "REJECTED" ||
    resultCode === "COMPANY_NOT_RENEWED" ||
    resultCode === "COMPANY_REJECTED"
  ) {
    return {
      outcome_type: "DECLINED",
      outcome_code: resultCode || status,
      outcome_label:
        resultCode === "COMPANY_REJECTED" || status === "REJECTED"
          ? "Từ chối tái ký"
          : "Không tiếp tục tái ký",
    };
  }
  if (
    status === "COMPLETED" ||
    resultCode === "RENEWED" ||
    String(row.completion_status || "").toUpperCase() === "COMPLETED"
  ) {
    return {
      outcome_type: "RENEWED",
      outcome_code: "RENEWED",
      outcome_label: "Đã tái ký thành công",
    };
  }
  return {
    outcome_type: "IN_PROGRESS",
    outcome_code: status || "IN_PROGRESS",
    outcome_label: "Đang xử lý",
  };
};

const RENEWED_SQL = `(
  (COALESCE(cr.status, '') = 'COMPLETED' OR COALESCE(cr.result_code, '') = 'RENEWED' OR COALESCE(cr.completion_status, '') = 'COMPLETED')
  AND COALESCE(cr.status, '') NOT IN ('NOT_RENEWED', 'REJECTED')
  AND COALESCE(cr.result_code, '') NOT IN ('EMPLOYEE_DECLINED', 'COMPANY_NOT_RENEWED', 'COMPANY_REJECTED')
  AND COALESCE(cr.employee_intent, '') <> 'Không đồng ý'
)`;

const DECLINED_SQL = `(
  COALESCE(cr.status, '') IN ('NOT_RENEWED', 'REJECTED', 'EMPLOYEE_DECLINED')
  OR COALESCE(cr.result_code, '') IN ('EMPLOYEE_DECLINED', 'COMPANY_NOT_RENEWED', 'COMPANY_REJECTED')
  OR COALESCE(cr.employee_intent, '') = 'Không đồng ý'
)`;

const PROCESSED_SQL = `(${RENEWED_SQL} OR ${DECLINED_SQL})`;

const IN_PROGRESS_SQL = `(NOT ${PROCESSED_SQL})`;

export const listContractRenewalHistory = async (user, query = {}) => {
  const scope = buildScopeClause(user);
  const keyword = normalizeText(query.keyword).slice(0, 200);
  const rawOutcome = normalizeText(query.outcome).toUpperCase();
  const outcome = ["PROCESSED", "RENEWED", "DECLINED", "IN_PROGRESS", "ALL"].includes(
    rawOutcome,
  )
    ? rawOutcome
    : "PROCESSED";
  const page = parsePositiveInt(query.page, 1);
  const limit = Math.min(parsePositiveInt(query.limit, 10), 100);
  const offset = (page - 1) * limit;

  const baseConditions = [scope.clause];
  const baseParams = [...scope.params];

  if (keyword) {
    const like = `%${keyword}%`;
    baseConditions.push(
      `(cr.case_code LIKE ? OR e.employee_code LIKE ? OR e.full_name LIKE ? OR old_c.contract_code LIKE ? OR new_c.contract_code LIKE ? OR d.name LIKE ?)`,
    );
    baseParams.push(like, like, like, like, like, like);
  }

  const baseFrom = `
    FROM contract_renewals cr
    INNER JOIN employees e ON e.id = cr.employee_id
    INNER JOIN contracts old_c ON old_c.id = cr.old_contract_id
    LEFT JOIN contracts new_c ON new_c.id = cr.new_contract_id
    LEFT JOIN departments d ON d.id = e.department_id
    LEFT JOIN positions p ON p.id = e.position_id
    LEFT JOIN employees mgr ON mgr.id = COALESCE(cr.manager_employee_id_snapshot, e.manager_id)
    LEFT JOIN users creator_u ON creator_u.id = COALESCE(cr.created_by_user_id, cr.detected_by_user_id)
    LEFT JOIN employees creator_e ON creator_e.id = creator_u.employee_id
  `;

  try {
    const [summaryRows] = await db.query(
      `SELECT
         COUNT(*) AS total_all,
         SUM(CASE WHEN ${RENEWED_SQL} THEN 1 ELSE 0 END) AS total_renewed,
         SUM(CASE WHEN ${DECLINED_SQL} THEN 1 ELSE 0 END) AS total_declined,
         SUM(CASE WHEN ${IN_PROGRESS_SQL} THEN 1 ELSE 0 END) AS total_in_progress
       ${baseFrom}
       WHERE ${baseConditions.join(" AND ")}`,
      baseParams,
    );
    const summaryRow = summaryRows[0] || {};
    const summary = {
      total_all: Number(summaryRow.total_all || 0),
      total_renewed: Number(summaryRow.total_renewed || 0),
      total_declined: Number(summaryRow.total_declined || 0),
      total_in_progress: Number(summaryRow.total_in_progress || 0),
      total_processed:
        Number(summaryRow.total_renewed || 0) + Number(summaryRow.total_declined || 0),
    };

    const listConditions = [...baseConditions];
    if (outcome === "PROCESSED") listConditions.push(PROCESSED_SQL);
    else if (outcome === "RENEWED") listConditions.push(RENEWED_SQL);
    else if (outcome === "DECLINED") listConditions.push(DECLINED_SQL);
    else if (outcome === "IN_PROGRESS") listConditions.push(IN_PROGRESS_SQL);

    const [countRows] = await db.query(
      `SELECT COUNT(*) AS total
       ${baseFrom}
       WHERE ${listConditions.join(" AND ")}`,
      baseParams,
    );
    const total = Number(countRows[0]?.total || 0);

    const [rows] = await db.query(
      `SELECT
         cr.id AS case_id,
         cr.case_code,
         cr.status AS case_status,
         cr.current_stage,
         cr.result_code,
         cr.completion_status,
         cr.is_open,
         cr.employee_intent,
         cr.employee_intent_note,
         DATE_FORMAT(cr.employee_responded_at, '%Y-%m-%d %H:%i:%s') AS employee_responded_at,
         cr.manager_recommendation,
         DATE_FORMAT(cr.manager_evaluated_at, '%Y-%m-%d %H:%i:%s') AS manager_evaluated_at,
         cr.proposal_status,
         cr.approval_status,
         DATE_FORMAT(cr.approved_at, '%Y-%m-%d %H:%i:%s') AS approved_at,
         cr.sign_status,
         DATE_FORMAT(cr.signed_at, '%Y-%m-%d %H:%i:%s') AS signed_at,
         cr.closed_reason,
         DATE_FORMAT(cr.completed_at, '%Y-%m-%d %H:%i:%s') AS completed_at,
         DATE_FORMAT(cr.created_at, '%Y-%m-%d %H:%i:%s') AS created_at,
         DATE_FORMAT(cr.updated_at, '%Y-%m-%d %H:%i:%s') AS updated_at,
         e.id AS employee_id,
         e.employee_code,
         e.full_name AS employee_name,
         COALESCE(d.department_name, d.name) AS department_name,
         COALESCE(p.position_name, p.name, p.title) AS position_name,
         mgr.employee_code AS manager_code,
         mgr.full_name AS manager_name,
         COALESCE(creator_e.full_name, creator_u.username) AS hr_handler_name,
         old_c.id AS old_contract_id,
         old_c.contract_code AS old_contract_code,
         old_c.contract_type AS old_contract_type,
         DATE_FORMAT(old_c.start_date, '%Y-%m-%d') AS old_start_date,
         DATE_FORMAT(old_c.end_date, '%Y-%m-%d') AS old_end_date,
         old_c.signed_salary AS old_signed_salary,
         old_c.insurance_salary AS old_insurance_salary,
         old_c.status AS old_contract_status,
         new_c.id AS new_contract_id,
         new_c.contract_code AS new_contract_code,
         new_c.contract_type AS new_contract_type,
         DATE_FORMAT(new_c.start_date, '%Y-%m-%d') AS new_start_date,
         DATE_FORMAT(new_c.end_date, '%Y-%m-%d') AS new_end_date,
         DATE_FORMAT(new_c.effective_date, '%Y-%m-%d') AS new_effective_date,
         new_c.signed_salary AS new_signed_salary,
         new_c.insurance_salary AS new_insurance_salary,
         new_c.status AS new_contract_status,
         DATE_FORMAT(new_c.signed_at, '%Y-%m-%d %H:%i:%s') AS new_signed_at,
         COALESCE(lc.log_count, 0) AS log_count,
         COALESCE(cr.completed_at, cr.employee_responded_at, cr.updated_at, cr.created_at) AS sort_time
       ${baseFrom}
       LEFT JOIN (
         SELECT renewal_case_id, COUNT(*) AS log_count
           FROM contract_renewal_logs
          GROUP BY renewal_case_id
       ) lc ON lc.renewal_case_id = cr.id
       WHERE ${listConditions.join(" AND ")}
       ORDER BY sort_time DESC, cr.id DESC
       LIMIT ? OFFSET ?`,
      [...baseParams, limit, offset],
    );

    const items = rows.map((row) => {
      const outcomeInfo = classifyOutcome(row);
      return {
        case_id: Number(row.case_id),
        case_code: row.case_code,
        case_status: row.case_status,
        current_stage: row.current_stage,
        stage_label: STAGE_LABELS[row.current_stage] || row.current_stage || "-",
        result_code: row.result_code || null,
        is_open: Boolean(Number(row.is_open)),
        ...outcomeInfo,
        employee: {
          id: Number(row.employee_id),
          employee_code: row.employee_code || null,
          full_name: row.employee_name || null,
          department_name: row.department_name || null,
          position_name: row.position_name || null,
          manager_code: row.manager_code || null,
          manager_name: row.manager_name || null,
        },
        old_contract: {
          id: Number(row.old_contract_id),
          contract_code: row.old_contract_code || null,
          contract_type: row.old_contract_type || null,
          start_date: row.old_start_date || null,
          end_date: row.old_end_date || null,
          signed_salary: row.old_signed_salary ?? null,
          insurance_salary: row.old_insurance_salary ?? null,
          status: row.old_contract_status || null,
        },
        new_contract:
          outcomeInfo.outcome_type !== "DECLINED" &&
          row.new_contract_id &&
          String(row.new_contract_status || "").toUpperCase() !== "CANCELLED"
            ? {
                id: Number(row.new_contract_id),
                contract_code: row.new_contract_code || null,
                contract_type: row.new_contract_type || null,
                start_date: row.new_start_date || null,
                end_date: row.new_end_date || null,
                effective_date: row.new_effective_date || null,
                signed_salary: row.new_signed_salary ?? null,
                insurance_salary: row.new_insurance_salary ?? null,
                status: row.new_contract_status || null,
                signed_at: row.new_signed_at || row.signed_at || null,
              }
            : null,
        employee_intent: row.employee_intent || null,
        employee_intent_note: row.employee_intent_note || null,
        employee_responded_at: row.employee_responded_at || null,
        manager_recommendation: row.manager_recommendation || null,
        manager_evaluated_at: row.manager_evaluated_at || null,
        proposal_status: row.proposal_status || null,
        approval_status: row.approval_status || null,
        approved_at: row.approved_at || null,
        closed_reason: row.closed_reason || null,
        completed_at: row.completed_at || null,
        created_at: row.created_at || null,
        updated_at: row.updated_at || null,
        hr_handler_name: row.hr_handler_name || null,
        log_count: Number(row.log_count || 0),
      };
    });

    return {
      summary,
      filters: { keyword: keyword || null, outcome },
      pagination: {
        page,
        limit,
        total,
        total_pages: total ? Math.ceil(total / limit) : 0,
      },
      items,
    };
  } catch (error) {
    if (isSchemaMissingError(error)) {
      throw fail("Chưa có schema dữ liệu lịch sử tái ký hợp đồng.", 503);
    }
    throw error;
  }
};

export const getContractRenewalHistoryDetail = async (user, rawCaseId) => {
  const caseId = parsePositiveInt(rawCaseId, null);
  if (!caseId) throw fail("Mã hồ sơ tái ký không hợp lệ.", 400);

  const scope = buildScopeClause(user);
  try {
    const [rows] = await db.query(
      `SELECT
         cr.id AS case_id,
         cr.case_code,
         cr.status AS case_status,
         cr.current_stage,
         cr.result_code,
         cr.completion_status,
         cr.is_open,
         cr.employee_intent,
         cr.employee_intent_note,
         DATE_FORMAT(cr.employee_responded_at, '%Y-%m-%d %H:%i:%s') AS employee_responded_at,
         DATE_FORMAT(cr.response_due_at, '%Y-%m-%d %H:%i:%s') AS response_due_at,
         cr.manager_recommendation,
         cr.manager_reason,
         DATE_FORMAT(cr.manager_evaluated_at, '%Y-%m-%d %H:%i:%s') AS manager_evaluated_at,
         cr.proposal_status,
         cr.proposed_contract_type,
         DATE_FORMAT(cr.proposed_start_date, '%Y-%m-%d') AS proposed_start_date,
         DATE_FORMAT(cr.proposed_end_date, '%Y-%m-%d') AS proposed_end_date,
         cr.proposed_signed_salary,
         cr.proposed_insurance_salary,
         cr.proposed_job_title,
         cr.proposal_reason,
         cr.proposal_note,
         cr.cb_review_status,
         cr.cb_review_note,
         cr.approval_status,
         cr.approval_note,
         DATE_FORMAT(cr.approved_at, '%Y-%m-%d %H:%i:%s') AS approved_at,
         COALESCE(appr_e.full_name, appr_u.username) AS approved_by_name,
         cr.draft_status,
         cr.employee_review_status,
         cr.employee_review_note,
         cr.sign_status,
         DATE_FORMAT(cr.signed_at, '%Y-%m-%d %H:%i:%s') AS signed_at,
         cr.closed_reason,
         DATE_FORMAT(cr.completed_at, '%Y-%m-%d %H:%i:%s') AS completed_at,
         DATE_FORMAT(cr.created_at, '%Y-%m-%d %H:%i:%s') AS created_at,
         DATE_FORMAT(cr.updated_at, '%Y-%m-%d %H:%i:%s') AS updated_at,
         COALESCE(creator_e.full_name, creator_u.username) AS hr_handler_name,
         e.id AS employee_id,
         e.employee_code,
         e.full_name AS employee_name,
         e.email,
         e.phone,
         DATE_FORMAT(e.hire_date, '%Y-%m-%d') AS hire_date,
         e.work_status,
         COALESCE(d.department_name, d.name) AS department_name,
         COALESCE(p.position_name, p.name, p.title) AS position_name,
         mgr.employee_code AS manager_code,
         mgr.full_name AS manager_name,
         old_c.id AS old_contract_id,
         old_c.contract_code AS old_contract_code,
         old_c.contract_type AS old_contract_type,
         DATE_FORMAT(old_c.start_date, '%Y-%m-%d') AS old_start_date,
         DATE_FORMAT(old_c.end_date, '%Y-%m-%d') AS old_end_date,
         old_c.signed_salary AS old_signed_salary,
         old_c.insurance_salary AS old_insurance_salary,
         old_c.status AS old_contract_status,
         old_c.note AS old_contract_note,
         new_c.id AS new_contract_id,
         new_c.contract_code AS new_contract_code,
         new_c.contract_type AS new_contract_type,
         DATE_FORMAT(new_c.start_date, '%Y-%m-%d') AS new_start_date,
         DATE_FORMAT(new_c.end_date, '%Y-%m-%d') AS new_end_date,
         DATE_FORMAT(new_c.effective_date, '%Y-%m-%d') AS new_effective_date,
         new_c.signed_salary AS new_signed_salary,
         new_c.insurance_salary AS new_insurance_salary,
         new_c.status AS new_contract_status,
         new_c.approval_status AS new_approval_status,
         DATE_FORMAT(new_c.signed_at, '%Y-%m-%d %H:%i:%s') AS new_signed_at,
         new_c.note AS new_contract_note
       FROM contract_renewals cr
       INNER JOIN employees e ON e.id = cr.employee_id
       INNER JOIN contracts old_c ON old_c.id = cr.old_contract_id
       LEFT JOIN contracts new_c ON new_c.id = cr.new_contract_id
       LEFT JOIN departments d ON d.id = e.department_id
       LEFT JOIN positions p ON p.id = e.position_id
       LEFT JOIN employees mgr ON mgr.id = COALESCE(cr.manager_employee_id_snapshot, e.manager_id)
       LEFT JOIN users creator_u ON creator_u.id = COALESCE(cr.created_by_user_id, cr.detected_by_user_id)
       LEFT JOIN employees creator_e ON creator_e.id = creator_u.employee_id
       LEFT JOIN users appr_u ON appr_u.id = cr.approved_by_user_id
       LEFT JOIN employees appr_e ON appr_e.id = appr_u.employee_id
      WHERE cr.id = ? AND ${scope.clause}
      LIMIT 1`,
      [caseId, ...scope.params],
    );

    const row = rows[0];
    if (!row) {
      throw fail("Không tìm thấy hồ sơ lịch sử tái ký trong phạm vi của bạn.", 404);
    }

    const contractIds = [
      Number(row.old_contract_id),
      row.new_contract_id ? Number(row.new_contract_id) : null,
    ].filter(Boolean);

    const [logsRows, assignmentRows, fileRows, signatureRows] = await Promise.all([
      db.query(
        `SELECT l.id AS log_id,
                l.stage_code,
                l.action_code,
                l.from_status,
                l.to_status,
                l.comment,
                l.request_content,
                l.payload_after,
                l.actor_user_id,
                l.actor_role_id,
                l.recipient_user_id,
                DATE_FORMAT(l.created_at, '%Y-%m-%d %H:%i:%s') AS created_at,
                COALESCE(ae.full_name, au.username, 'Hệ thống') AS actor_name,
                COALESCE(re.full_name, ru.username) AS recipient_name
           FROM contract_renewal_logs l
           LEFT JOIN users au ON au.id = l.actor_user_id
           LEFT JOIN employees ae ON ae.id = au.employee_id
           LEFT JOIN users ru ON ru.id = l.recipient_user_id
           LEFT JOIN employees re ON re.id = ru.employee_id
          WHERE l.renewal_case_id = ?
          ORDER BY l.created_at ASC, l.id ASC`,
        [caseId],
      ),
      db
        .query(
          `SELECT a.id,
                  a.stage_code,
                  a.assignment_status,
                  a.is_current,
                  a.note,
                  DATE_FORMAT(a.assigned_at, '%Y-%m-%d %H:%i:%s') AS assigned_at,
                  DATE_FORMAT(a.completed_at, '%Y-%m-%d %H:%i:%s') AS completed_at,
                  COALESCE(ae.full_name, au.username) AS assignee_name,
                  COALESCE(be.full_name, bu.username) AS assigned_by_name
             FROM contract_renewal_assignments a
             LEFT JOIN users au ON au.id = a.assignee_user_id
             LEFT JOIN employees ae ON ae.id = COALESCE(a.assignee_employee_id, au.employee_id)
             LEFT JOIN users bu ON bu.id = a.assigned_by_user_id
             LEFT JOIN employees be ON be.id = bu.employee_id
            WHERE a.renewal_case_id = ?
            ORDER BY a.id ASC`,
          [caseId],
        )
        .catch(() => [[]]),
      contractIds.length
        ? db
            .query(
              `SELECT id, contract_id, file_name, version_no, mime_type,
                      DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s') AS created_at
                 FROM contract_files
                WHERE contract_id IN (${contractIds.map(() => "?").join(", ")})
                ORDER BY contract_id ASC, version_no DESC, id DESC`,
              contractIds,
            )
            .catch(() => [[]])
        : Promise.resolve([[]]),
      contractIds.length
        ? db
            .query(
              `SELECT cs.id AS signature_id,
                      cs.contract_id,
                      cs.signer_name,
                      cs.signature_method,
                      cs.result,
                      cs.version_no,
                      cs.file_id,
                      cf.file_name,
                      DATE_FORMAT(cs.signed_at, '%Y-%m-%d %H:%i:%s') AS signed_at
                 FROM contract_signatures cs
                 LEFT JOIN contract_files cf ON cf.id = cs.file_id
                WHERE cs.contract_id IN (${contractIds.map(() => "?").join(", ")})
                ORDER BY cs.signed_at ASC, cs.id ASC`,
              contractIds,
            )
            .catch(() => [[]])
        : Promise.resolve([[]]),
    ]);

    const files = fileRows[0] || [];
    const oldFiles = files.filter(
      (f) => Number(f.contract_id) === Number(row.old_contract_id),
    );
    const newFiles = row.new_contract_id
      ? files.filter((f) => Number(f.contract_id) === Number(row.new_contract_id))
      : [];

    const timeline = (logsRows[0] || []).map((log) => ({
      log_id: Number(log.log_id),
      stage_code: log.stage_code || null,
      stage_label: STAGE_LABELS[log.stage_code] || log.stage_code || "-",
      action_code: log.action_code || null,
      action_label: ACTION_LABELS[log.action_code] || log.action_code || "-",
      from_status: log.from_status || null,
      to_status: log.to_status || null,
      actor_name: log.actor_name || "Hệ thống",
      actor_role_id: log.actor_role_id || null,
      recipient_name: log.recipient_name || null,
      comment: log.comment || null,
      request_content: log.request_content || null,
      payload_after: parseJsonSafe(log.payload_after),
      created_at: log.created_at || null,
    }));

    const managerEvalLog = [...timeline]
      .reverse()
      .find((item) => item.action_code === "STEP_5_MANAGER_EVALUATION_RECORDED");
    const noRenewalLog = [...timeline]
      .reverse()
      .find((item) => item.action_code === "STEP_5_NO_RENEWAL_CONFIRMED");

    const outcomeInfo = classifyOutcome(row);

    return {
      case: {
        case_id: Number(row.case_id),
        case_code: row.case_code,
        case_status: row.case_status,
        current_stage: row.current_stage,
        stage_label: STAGE_LABELS[row.current_stage] || row.current_stage || "-",
        result_code: row.result_code || null,
        completion_status: row.completion_status || null,
        is_open: Boolean(Number(row.is_open)),
        ...outcomeInfo,
        hr_handler_name: row.hr_handler_name || null,
        employee_intent: row.employee_intent || null,
        employee_intent_note: row.employee_intent_note || null,
        employee_responded_at: row.employee_responded_at || null,
        response_due_at: row.response_due_at || null,
        manager_recommendation: row.manager_recommendation || null,
        manager_reason: row.manager_reason || null,
        manager_evaluated_at: row.manager_evaluated_at || null,
        manager_evaluation_items: managerEvalLog?.payload_after?.items || null,
        manager_evaluator_name: managerEvalLog?.actor_name || row.manager_name || null,
        proposal_status: row.proposal_status || null,
        proposed_contract_type: row.proposed_contract_type || null,
        proposed_start_date: row.proposed_start_date || null,
        proposed_end_date: row.proposed_end_date || null,
        proposed_signed_salary: row.proposed_signed_salary ?? null,
        proposed_insurance_salary: row.proposed_insurance_salary ?? null,
        proposed_job_title: row.proposed_job_title || null,
        proposal_reason: row.proposal_reason || null,
        proposal_note: row.proposal_note || null,
        cb_review_status: row.cb_review_status || null,
        cb_review_note: row.cb_review_note || null,
        approval_status: row.approval_status || null,
        approval_note: row.approval_note || null,
        approved_at: row.approved_at || null,
        approved_by_name: row.approved_by_name || null,
        draft_status: row.draft_status || null,
        employee_review_status: row.employee_review_status || null,
        employee_review_note: row.employee_review_note || null,
        sign_status: row.sign_status || null,
        signed_at: row.signed_at || row.new_signed_at || null,
        closed_reason: row.closed_reason || null,
        hr_notice_message: noRenewalLog?.payload_after?.notice_message || null,
        completed_at: row.completed_at || null,
        created_at: row.created_at || null,
        updated_at: row.updated_at || null,
      },
      employee: {
        id: Number(row.employee_id),
        employee_code: row.employee_code || null,
        full_name: row.employee_name || null,
        email: row.email || null,
        phone: row.phone || null,
        hire_date: row.hire_date || null,
        work_status: row.work_status || null,
        department_name: row.department_name || null,
        position_name: row.position_name || null,
        manager_code: row.manager_code || null,
        manager_name: row.manager_name || null,
      },
      old_contract: {
        id: Number(row.old_contract_id),
        contract_code: row.old_contract_code || null,
        contract_type: row.old_contract_type || null,
        start_date: row.old_start_date || null,
        end_date: row.old_end_date || null,
        signed_salary: row.old_signed_salary ?? null,
        insurance_salary: row.old_insurance_salary ?? null,
        status: row.old_contract_status || null,
        note: row.old_contract_note || null,
        files: oldFiles,
      },
      new_contract:
        outcomeInfo.outcome_type !== "DECLINED" &&
        row.new_contract_id &&
        String(row.new_contract_status || "").toUpperCase() !== "CANCELLED"
          ? {
              id: Number(row.new_contract_id),
              contract_code: row.new_contract_code || null,
              contract_type: row.new_contract_type || null,
              start_date: row.new_start_date || null,
              end_date: row.new_end_date || null,
              effective_date: row.new_effective_date || null,
              signed_salary: row.new_signed_salary ?? null,
              insurance_salary: row.new_insurance_salary ?? null,
              status: row.new_contract_status || null,
              approval_status: row.new_approval_status || null,
              signed_at: row.new_signed_at || row.signed_at || null,
              note: row.new_contract_note || null,
              files: newFiles,
            }
          : null,
      signatures: (signatureRows[0] || []).map((s) => ({
        signature_id: Number(s.signature_id),
        contract_id: Number(s.contract_id),
        contract_role:
          row.new_contract_id && Number(s.contract_id) === Number(row.new_contract_id)
            ? "Hợp đồng mới"
            : "Hợp đồng cũ",
        signer_name: s.signer_name || null,
        signature_method: s.signature_method || null,
        result: s.result || null,
        version_no: s.version_no ?? null,
        file_id: s.file_id ? Number(s.file_id) : null,
        file_name: s.file_name || null,
        signed_at: s.signed_at || null,
      })),
      assignments: (assignmentRows[0] || []).map((a) => ({
        id: Number(a.id),
        stage_code: a.stage_code,
        stage_label: STAGE_LABELS[a.stage_code] || a.stage_code || "-",
        assignment_status: a.assignment_status,
        is_current: Boolean(Number(a.is_current)),
        assignee_name: a.assignee_name || null,
        assigned_by_name: a.assigned_by_name || null,
        assigned_at: a.assigned_at || null,
        completed_at: a.completed_at || null,
        note: a.note || null,
      })),
      timeline,
    };
  } catch (error) {
    if (error.status) throw error;
    if (isSchemaMissingError(error)) {
      throw fail("Chưa có schema dữ liệu chi tiết lịch sử tái ký.", 503);
    }
    throw error;
  }
};
