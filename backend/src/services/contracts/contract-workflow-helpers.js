const normalizeWorkflowText = (value) =>
  String(value ?? "")
    .trim()
    .replace(/\s+/g, " ");

export const CONTRACT_STATUS_SYNC = {
  DRAFT: { contractStatus: null, approvalStatus: "DRAFT", legacyStatus: "DRAFT" },
  PENDING_EMPLOYEE_SIGN: {
    contractStatus: null,
    approvalStatus: "PENDING_EMPLOYEE_SIGN",
    legacyStatus: "DRAFT",
  },
  EMPLOYEE_REVISION_REQUESTED: {
    contractStatus: null,
    approvalStatus: "EMPLOYEE_REVISION_REQUESTED",
    legacyStatus: "DRAFT",
  },
  EMPLOYEE_SIGNED: {
    contractStatus: null,
    approvalStatus: "EMPLOYEE_SIGNED",
    legacyStatus: "DRAFT",
  },
  PENDING_APPROVAL: {
    contractStatus: null,
    approvalStatus: "PENDING_APPROVAL",
    legacyStatus: "PENDING_APPROVAL",
  },
  APPROVED: {
    contractStatus: null,
    approvalStatus: "APPROVED",
    legacyStatus: "APPROVED_WAITING_SIGN",
  },
  REJECTED: {
    contractStatus: null,
    approvalStatus: "REJECTED",
    legacyStatus: "REJECTED",
  },
  SIGNED: {
    contractStatus: "ACTIVE",
    approvalStatus: "SIGNED",
    legacyStatus: "ACTIVE",
  },
  ACTIVE: { contractStatus: "ACTIVE", approvalStatus: "SIGNED", legacyStatus: "ACTIVE" },
  TERMINATED: { contractStatus: "TERMINATED", approvalStatus: null, legacyStatus: "TERMINATED" },
  EXPIRED: { contractStatus: "EXPIRED", approvalStatus: null, legacyStatus: "EXPIRED" },
  EXPIRING_SOON: { contractStatus: "EXPIRING_SOON", approvalStatus: null, legacyStatus: "EXPIRING_SOON" },
};

export const deriveApprovalState = (history = [], legacyStatus = "", contract = {}) => {
  const latest = history[0] || null;

  if (latest?.action === "SIGN_OFFICIAL") {
    return { state: "SIGNED", reason: "", revisionRequest: "" };
  }
  const latestRejection = history.find((entry) =>
    ["DIRECTOR_REJECT", "SIGN_REVISION_REQUEST", "EMPLOYEE_REVISION_REQUEST"].includes(
      entry.action,
    ),
  );
  if (["DIRECTOR_REJECT", "SIGN_REVISION_REQUEST"].includes(latest?.action)) {
    return {
      state: "REJECTED",
      reason: normalizeWorkflowText(contract.rejection_reason) || latestRejection?.note || "",
      revisionRequest: normalizeWorkflowText(contract.revision_request),
      rejectedBy: contract.rejected_by || latest.actor_id || null,
      rejectedByName: normalizeWorkflowText(contract.rejected_by_name) || latest.actor_name || "",
      rejectedAt: normalizeWorkflowText(contract.rejected_at) || latest.created_at || "",
    };
  }
  if (latest?.action === "EMPLOYEE_REVISION_REQUEST") {
    return {
      state: "EMPLOYEE_REVISION_REQUESTED",
      reason: normalizeWorkflowText(contract.rejection_reason) || latestRejection?.note || "",
      revisionRequest:
        normalizeWorkflowText(contract.revision_request) || latestRejection?.note || "",
      rejectedBy: contract.rejected_by || latest.actor_id || null,
      rejectedByName: normalizeWorkflowText(contract.rejected_by_name) || latest.actor_name || "",
      rejectedAt: normalizeWorkflowText(contract.rejected_at) || latest.created_at || "",
    };
  }
  if (latest?.action === "DIRECTOR_APPROVE") {
    return { state: "APPROVED", reason: "", revisionRequest: "" };
  }
  if (latest?.action === "SUBMIT_APPROVAL") {
    return { state: "PENDING_APPROVAL", reason: "", revisionRequest: "" };
  }
  if (latest?.action === "EMPLOYEE_SIGN") {
    return { state: "EMPLOYEE_SIGNED", reason: "", revisionRequest: "" };
  }
  if (latest?.action === "SEND_TO_EMPLOYEE") {
    return { state: "PENDING_EMPLOYEE_SIGN", reason: "", revisionRequest: "" };
  }
  if (
    ["FILE_UPLOAD", "FILE_REPLACE", "EDIT_SAVE_DOCX"].includes(latest?.action) &&
    history.some((entry) =>
      ["DIRECTOR_REJECT", "SIGN_REVISION_REQUEST", "EMPLOYEE_REVISION_REQUEST"].includes(
        entry.action,
      ),
    )
  ) {
    return {
      state: "DRAFT",
      reason: normalizeWorkflowText(contract.rejection_reason),
      revisionRequest: normalizeWorkflowText(contract.revision_request),
      reworkRequired: true,
      reworkFromEmployee:
        latestRejection?.action === "EMPLOYEE_REVISION_REQUEST",
    };
  }
  const dbApproval = String(contract.approval_status || "").trim().toUpperCase();
  if (
    [
      "SIGNED",
      "APPROVED",
      "PENDING_APPROVAL",
      "REJECTED",
      "EMPLOYEE_SIGNED",
      "EMPLOYEE_REVISION_REQUESTED",
      "PENDING_EMPLOYEE_SIGN",
    ].includes(dbApproval)
  ) {
    return {
      state: dbApproval,
      reason: normalizeWorkflowText(contract.rejection_reason),
      revisionRequest: normalizeWorkflowText(contract.revision_request),
    };
  }
  if (["ACTIVE", "EXPIRING_SOON", "EXPIRED", "TERMINATED"].includes(legacyStatus)) {
    return { state: "SIGNED", reason: "", revisionRequest: "" };
  }

  return { state: "DRAFT", reason: "", revisionRequest: "" };
};

export const canEditByApproval = (approval) =>
  ["DRAFT", "REJECTED", "EMPLOYEE_REVISION_REQUESTED"].includes(approval?.state);

export const hasFileUpdateSinceActions = (history = [], actions = []) => {
  const idx = history.findIndex((entry) => actions.includes(entry.action));
  if (idx < 0) return true;
  return history
    .slice(0, idx)
    .some((entry) =>
      ["FILE_UPLOAD", "FILE_REPLACE", "EDIT_SAVE_DOCX"].includes(entry.action),
    );
};

export const getSendToEmployeeReadiness = (approval = {}, history = []) => {
  if (approval.state === "PENDING_EMPLOYEE_SIGN") {
    return { allowed: false, reason: "Hợp đồng đã được gửi cho nhân viên, đang chờ nhân viên ký" };
  }
  if (approval.state === "EMPLOYEE_SIGNED") {
    return { allowed: false, reason: "Nhân viên đã ký hợp đồng, sẵn sàng gửi Giám đốc duyệt" };
  }
  if (approval.state === "PENDING_APPROVAL") {
    return { allowed: false, reason: "Hợp đồng đang chờ Giám đốc duyệt" };
  }
  if (approval.state === "APPROVED") {
    return { allowed: false, reason: "Hợp đồng đã được Giám đốc duyệt" };
  }
  if (approval.state === "SIGNED") {
    return { allowed: false, reason: "Hợp đồng đã được ký chính thức" };
  }
  if (
    approval.state === "EMPLOYEE_REVISION_REQUESTED" &&
    !hasFileUpdateSinceActions(history, ["EMPLOYEE_REVISION_REQUEST"])
  ) {
    return {
      allowed: false,
      reason: "Cần cập nhật/bổ sung file hợp đồng theo ghi chú của nhân viên trước khi gửi lại",
    };
  }
  if (
    approval.state === "REJECTED" &&
    !hasFileUpdateSinceActions(history, ["DIRECTOR_REJECT", "SIGN_REVISION_REQUEST"])
  ) {
    return {
      allowed: false,
      reason: "Cần cập nhật file hợp đồng theo yêu cầu trước khi gửi lại nhân viên ký",
    };
  }
  return { allowed: true, reason: "" };
};

export const getSubmitReadiness = (approval = {}) => {
  if (approval.state === "PENDING_APPROVAL") {
    return { allowed: false, reason: "Hợp đồng đang chờ Giám đốc duyệt" };
  }

  if (approval.state === "APPROVED") {
    return { allowed: false, reason: "Hợp đồng đã được Giám đốc duyệt" };
  }

  if (approval.state === "SIGNED") {
    return { allowed: false, reason: "Hợp đồng đã được ký chính thức" };
  }

  if (approval.state === "PENDING_EMPLOYEE_SIGN") {
    return { allowed: false, reason: "Đang chờ nhân viên xem xét và ký hợp đồng trước khi gửi Giám đốc duyệt" };
  }

  if (approval.state === "EMPLOYEE_REVISION_REQUESTED") {
    return { allowed: false, reason: "Nhân viên yêu cầu bổ sung, cần chỉnh sửa và gửi lại nhân viên ký trước" };
  }

  if (approval.state === "REJECTED") {
    return {
      allowed: false,
      reason: "Hợp đồng bị Giám đốc từ chối, cần chỉnh sửa và gửi lại nhân viên ký trước khi trình duyệt lại",
    };
  }

  if (approval.state !== "EMPLOYEE_SIGNED") {
    return {
      allowed: false,
      reason: "Cần gửi hợp đồng cho nhân viên xem xét và ký xác nhận trước khi gửi Giám đốc duyệt",
    };
  }

  return { allowed: true, reason: "" };
};
