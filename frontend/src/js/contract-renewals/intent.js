import api from "../../services/api.js";
import { renewalUiActions, state } from "./state.js";
import { confirmAction } from "./confirm.js";
import { reviewCaseProfile } from "./case-detail-api.js";
import {
  esc,
  fmtDate,
  setIntentMessage,
  setText,
} from "./format.js";

const NOTIFICATION_TITLE = "THÔNG BÁO XÁC NHẬN NGUYỆN VỌNG TÁI KÝ";
const QUESTION =
  "Bạn có nguyện vọng tiếp tục làm việc tại công ty và tái ký hợp đồng không?";
const DEFAULT_CONTENT = "Nếu có nguyện vọng về công việc, vị trí hoặc chế độ đãi ngộ, vui lòng phản hồi trong mục này.";

const dash = (value) => String(value ?? "").trim() || "-";
const contractTypeLabel = (value) => {
  const raw = String(value ?? "").trim();
  if (raw.toUpperCase() === "FIXED_TERM") return "Xác định thời hạn";
  if (raw.toUpperCase() === "INDEFINITE") return "Không xác định thời hạn";
  if (raw.toUpperCase() === "PROBATION") return "Thử việc";
  return dash(raw);
};

const renderPreview = () => {
  const preview = document.getElementById("crIntentPreview");
  if (!preview) return;
  const item = state.selectedIntent;
  if (!item) {
    preview.innerHTML = "";
    return;
  }
  const employee = item.employee || {};
  const contract = item.contract || {};
  const content = document.getElementById("crIntentContent")?.value || "";
  const dueAt = document.getElementById("crIntentDueAt")?.value || "";
  const rows = [
    ["Mã nhân viên", employee.employee_code],
    ["Họ tên", employee.full_name],
    ["Phòng ban", employee.department_name],
    ["Chức danh", employee.position_name],
    ["Ngày vào làm", employee.hire_date],
    ["Quản lý trực tiếp", employee.manager_name],
    ["Trạng thái làm việc", employee.work_status],
    ["Mã hợp đồng", contract.contract_code],
    ["Loại hợp đồng", contractTypeLabel(contract.contract_type)],
    ["Ngày bắt đầu", contract.start_date],
    ["Ngày kết thúc", contract.end_date],
    ["Trạng thái hợp đồng", contract.status],
    ["Hạn phản hồi", fmtDate(dueAt)],
  ];
  preview.innerHTML = `
    <div class="font-label-md text-label-md text-on-surface">${esc(NOTIFICATION_TITLE)}</div>
    <div class="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1">
      ${rows
        .map(
          ([label, value]) =>
            `<div><span class="font-medium">${esc(label)}:</span> ${esc(dash(value))}</div>`,
        )
        .join("")}
    </div>
    <div class="mt-2 font-medium text-on-surface">${esc(QUESTION)}</div>
    <div class="mt-1 whitespace-pre-line"><span class="font-medium">Nội dung bổ sung từ HR:</span> ${esc(content || DEFAULT_CONTENT)}</div>
    <div class="mt-2">Thao tác của nhân viên: <span class="font-medium">Đồng ý</span> hoặc <span class="font-medium">Không đồng ý</span> (phải nêu lý do).</div>
  `;
};

const bindPreviewInputs = () => {
  ["crIntentContent", "crIntentDueAt"].forEach((id) => {
    const element = document.getElementById(id);
    if (!element || element.dataset.intentPreviewBound === "1") return;
    element.dataset.intentPreviewBound = "1";
    element.addEventListener("input", renderPreview);
    element.addEventListener("change", renderPreview);
  });
};

export const openIntentForm = (item, draft = null) => {
  const panel = document.getElementById("crIntentPanel");
  if (!panel) return;
  const c = item?.contract || {};
  const e = item?.employee || {};
  const renewalCase = item?.renewal_case || null;
  const canCreateCase = Boolean(item?.can_create_case);
  setText("crIntentTitle", "Gửi yêu cầu xác nhận tái ký (bước 3)");
  state.selectedIntent =
    renewalCase?.id || (canCreateCase && c.id)
      ? {
          caseId: renewalCase?.id || null,
          contractId: c.id,
          caseCode: renewalCase?.case_code || null,
          canCreateCase,
          employee: e,
          contract: c,
        }
      : null;
  setText(
    "crIntentCaseCode",
    renewalCase?.case_code ||
      (canCreateCase ? "Tự động tạo khi gửi" : "Chưa có hồ sơ"),
  );
  setText(
    "crIntentRecipient",
    e.full_name ? `${e.full_name} (${dash(e.employee_code)})` : "-",
  );
  setText("crIntentContract", c.contract_code || "-");
  const content = document.getElementById("crIntentContent");
  const dueAt = document.getElementById("crIntentDueAt");
  const submit = document.getElementById("crIntentSubmit");
  if (content) {
    content.value =
      draft?.content !== undefined && draft?.content !== ""
        ? draft.content
        : DEFAULT_CONTENT;
  }
  if (dueAt) {
    dueAt.value =
      draft?.dueAt
        ? draft.dueAt
        : renewalCase?.response_due_at
          ? String(renewalCase.response_due_at).replace(" ", "T").slice(0, 16)
          : c.end_date
            ? `${String(c.end_date).slice(0, 10)}T17:00`
            : "";
  }
  if (submit) submit.disabled = !state.selectedIntent || state.intentLoading;
  if (submit && submit.dataset.intentSubmitBound !== "1") {
    submit.dataset.intentSubmitBound = "1";
    submit.addEventListener("click", (event) => {
      event.stopPropagation();
      void submitIntentRequest();
    });
  }
  panel.classList.remove("hidden");
  bindPreviewInputs();
  renderPreview();
  if (renewalCase?.id) {
    setIntentMessage("");
  } else if (canCreateCase) {
    const el = document.getElementById("crIntentMessage");
    if (el) {
      el.textContent =
        "Bạn có thể bấm “Tạo hồ sơ để gửi” hoặc bấm thẳng “Gửi yêu cầu cho nhân viên” để hệ thống tự tạo hồ sơ và gửi ngay.";
      el.className = "font-label-sm text-label-sm text-on-surface-variant";
    }
  } else {
    setIntentMessage(
      "Hợp đồng này chưa đủ điều kiện tạo hồ sơ tái ký.",
      true,
    );
  }
};

export const closeIntentForm = () => {
  const panel = document.getElementById("crIntentPanel");
  panel?.classList.add("hidden");
  state.selectedIntent = null;
  setIntentMessage("");
  const preview = document.getElementById("crIntentPreview");
  if (preview) preview.innerHTML = "";
};

const ensureCaseForIntent = async (contractId) => {
  try {
    const startRes = await api.post("/contract-renewals/start-renewal", {
      contract_id: contractId,
    });
    const created = startRes.data?.data || {};
    return {
      caseId: Number(created.case_id || created.id || 0),
      caseCode: created.case_code || null,
    };
  } catch (error) {
    const existing = error.response?.data?.existing_case;
    if (existing?.id) {
      return {
        caseId: Number(existing.id),
        caseCode: existing.case_code || null,
      };
    }
    throw error;
  }
};

export const submitIntentRequest = async () => {
  if (!state.selectedIntent || state.intentLoading) return;
  let caseId = state.selectedIntent.caseId;
  let caseCode = state.selectedIntent.caseCode;
  const contractId = state.selectedIntent.contractId;
  const button = document.getElementById("crIntentSubmit");
  const originalLabel = button?.textContent || "Gửi yêu cầu cho nhân viên";
  const content = document.getElementById("crIntentContent")?.value || "";
  const dueAt = document.getElementById("crIntentDueAt")?.value || "";
  if (!content.trim()) {
    setIntentMessage("Nội dung yêu cầu không được để trống.", true);
    return;
  }
  if (!dueAt) {
    setIntentMessage("Vui lòng chọn hạn phản hồi trước khi gửi.", true);
    return;
  }
  const confirmText = caseId
    ? `Gửi yêu cầu xác nhận tái ký cho hồ sơ ${caseCode || ""} tới ${dash(state.selectedIntent.employee?.full_name)}?`
    : `Tạo hồ sơ tái ký và gửi yêu cầu xác nhận tới ${dash(state.selectedIntent.employee?.full_name)}?`;
  const confirmed = await confirmAction(confirmText, "Xác nhận gửi yêu cầu");
  if (!confirmed) return;

  state.intentLoading = true;
  if (button) {
    button.disabled = true;
    button.textContent = caseId ? "Đang gửi yêu cầu..." : "Đang tạo hồ sơ & gửi...";
  }
  setIntentMessage(
    caseId
      ? "Đang kiểm tra hồ sơ và gửi yêu cầu..."
      : "Đang tạo hồ sơ tái ký và gửi yêu cầu cho nhân viên...",
  );
  try {
    if (!caseId) {
      const created = await ensureCaseForIntent(contractId);
      caseId = created.caseId;
      caseCode = created.caseCode;
      if (!caseId) {
        throw new Error("Không tạo được hồ sơ tái ký để gửi yêu cầu.");
      }
      state.selectedIntent.caseId = caseId;
      state.selectedIntent.caseCode = caseCode;
      setText("crIntentCaseCode", caseCode || `#${caseId}`);
    }
    await reviewCaseProfile(caseId, { case_id: caseId });
    const res = await api.post("/contract-renewals/intent-requests", {
      case_id: caseId,
      contract_id: contractId,
      request_content: content.trim(),
      response_due_at: dueAt,
    });
    const payload = res.data || {};
    const result = payload.data || {};
    const sentCaseId = caseId;
    closeIntentForm();
    const detail = [
      payload.message || "Đã gửi yêu cầu xác nhận tái ký cho nhân viên.",
      result.notification_sent === false
        ? result.notification_reason || "Không gửi được thông báo cho nhân viên."
        : "",
    ]
      .filter(Boolean)
      .join(" ");
    window.dispatchEvent(
      new CustomEvent("hrm:renewal-intent-sent", {
        detail: {
          caseId: sentCaseId,
          message: detail,
        },
      }),
    );
    if (
      typeof renewalUiActions.loadCandidates === "function" &&
      document.getElementById("crBody")
    ) {
      await renewalUiActions.loadCandidates();
    }
  } catch (error) {
    setIntentMessage(
      error.response?.data?.message ||
        error.message ||
        "Không thể gửi yêu cầu xác nhận tái ký.",
      true,
    );
  } finally {
    state.intentLoading = false;
    if (button && button.isConnected) {
      button.textContent = originalLabel;
      if (state.selectedIntent) button.disabled = false;
    }
  }
};

export const createRenewalCase = async (item, button) => {
  const contract = item?.contract || {};
  const employee = item?.employee || {};
  if (!contract.id) {
    window.alert("Không tìm thấy thông tin hợp đồng ứng viên tái ký.");
    return;
  }

  const panel = document.getElementById("crIntentPanel");
  panel?.classList.remove("hidden");
  setText("crIntentTitle", "Chuẩn bị hợp đồng mới từ hợp đồng cũ");
  setText("crIntentCaseCode", "Đang chuẩn bị...");
  setText(
    "crIntentRecipient",
    employee.full_name
      ? `${employee.full_name} (${dash(employee.employee_code)})`
      : "-",
  );
  setText("crIntentContract", contract.contract_code || "-");
  state.selectedIntent = null;
  const content = document.getElementById("crIntentContent");
  const dueAt = document.getElementById("crIntentDueAt");
  const submit = document.getElementById("crIntentSubmit");
  if (content) content.value = "";
  if (dueAt) dueAt.value = "";
  if (submit) submit.disabled = true;
  if (button) button.disabled = true;
  const preview = document.getElementById("crIntentPreview");
  if (preview) preview.innerHTML = "";
  setIntentMessage("Đang bắt đầu tái ký và tạo bản dự thảo hợp đồng mới...");

  try {
    const res = await api.post("/contract-renewals/start-renewal", {
      contract_id: contract.id,
    });
    const payload = res.data || {};
    const createdCase = payload.data || {};
    await renewalUiActions.loadCandidates();
    const updated = state.candidates.find(
      (x) => String(x?.contract?.id) === String(contract.id),
    );
    if (updated?.renewal_case?.id) {
      await renewalUiActions.openSourcePanel?.(updated, "view");
      setIntentMessage(
        `Đã tạo bản dự thảo ${createdCase.draft_contract?.contract_code || ""} từ hợp đồng ${contract.contract_code || ""}. Hợp đồng gốc giữ nguyên; có thể gửi yêu cầu xác nhận.`,
      );
    } else {
      setText("crIntentCaseCode", createdCase.case_code || "Đã bắt đầu");
      setIntentMessage(
        `Đã bắt đầu tái ký ${createdCase.case_code || ""} nhưng không tìm thấy trong danh sách hiện tại.`,
        true,
      );
    }
  } catch (error) {
    const existing = error.response?.data?.existing_case;
    if (existing) {
      await renewalUiActions.loadCandidates();
      const updated = state.candidates.find(
        (x) => String(x?.contract?.id) === String(contract.id),
      );
      if (updated?.renewal_case?.id) {
        await renewalUiActions.openSourcePanel?.(updated, "view");
        setIntentMessage(
          `Hợp đồng đã có đợt tái ký ${existing.case_code}${error.response?.data?.existing_draft_contract?.contract_code ? ` và bản dự thảo ${error.response.data.existing_draft_contract.contract_code}` : ""}. Không tạo trùng.`,
        );
      } else {
        setIntentMessage(`Hợp đồng đã có đợt tái ký ${existing.case_code}.`, true);
      }
    } else {
      const data = error.response?.data || {};
      const migration = data.required_migration ? ` (${data.required_migration})` : "";
      setIntentMessage(`${data.message || "Không thể bắt đầu tái ký."}${migration}`, true);
    }
  } finally {
    if (button?.isConnected) button.disabled = false;
  }
};
