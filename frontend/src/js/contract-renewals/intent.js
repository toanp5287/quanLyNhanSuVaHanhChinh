import api from "../../services/api.js";
import { renewalUiActions, state } from "./state.js";
import { setIntentMessage, setText } from "./format.js";

export const openIntentForm = (item) => {
  const panel = document.getElementById("crIntentPanel");
  if (!panel) return;
  const c = item?.contract || {};
  const e = item?.employee || {};
  const renewalCase = item?.renewal_case || null;
  setText("crIntentTitle", "Gửi yêu cầu xác nhận tái ký (bước 3)");
  state.selectedIntent = renewalCase?.id
    ? {
        caseId: renewalCase.id,
        contractId: c.id,
        caseCode: renewalCase.case_code,
        employeeName: e.full_name,
        employeeCode: e.employee_code,
        contractCode: c.contract_code,
      }
    : null;
  setText("crIntentCaseCode", renewalCase?.case_code || "Chưa có hồ sơ");
  setText(
    "crIntentRecipient",
    e.full_name ? `${e.full_name} (${e.employee_code || "-"})` : "-",
  );
  setText("crIntentContract", c.contract_code || "-");
  const content = document.getElementById("crIntentContent");
  const dueAt = document.getElementById("crIntentDueAt");
  const submit = document.getElementById("crIntentSubmit");
  if (content) content.value = "";
  if (dueAt) {
    dueAt.value = renewalCase?.response_due_at
      ? String(renewalCase.response_due_at).replace(" ", "T").slice(0, 16)
      : "";
  }
  if (submit) submit.disabled = !state.selectedIntent || state.intentLoading;
  panel.classList.remove("hidden");
  setIntentMessage(
    state.selectedIntent
      ? ""
      : "Chưa có hồ sơ tái ký mở cho hợp đồng này. Không thể gửi yêu cầu bước 3.",
    !state.selectedIntent,
  );
};

export const closeIntentForm = () => {
  const panel = document.getElementById("crIntentPanel");
  panel?.classList.add("hidden");
  state.selectedIntent = null;
  setIntentMessage("");
};

export const submitIntentRequest = async () => {
  if (!state.selectedIntent || state.intentLoading) return;
  const button = document.getElementById("crIntentSubmit");
  const content = document.getElementById("crIntentContent")?.value || "";
  const dueAt = document.getElementById("crIntentDueAt")?.value || "";
  if (!content.trim()) {
    setIntentMessage("Nội dung yêu cầu không được để trống.", true);
    return;
  }

  state.intentLoading = true;
  if (button) button.disabled = true;
  setIntentMessage("Đang gửi yêu cầu...");
  try {
    const res = await api.post("/contract-renewals/intent-requests", {
      case_id: state.selectedIntent.caseId,
      contract_id: state.selectedIntent.contractId,
      request_content: content.trim(),
      response_due_at: dueAt,
    });
    const payload = res.data || {};
    setIntentMessage(
      payload.message ||
        `Đã lưu yêu cầu cho hồ sơ ${state.selectedIntent.caseCode || ""}.`,
    );
    const contentEl = document.getElementById("crIntentContent");
    if (contentEl) contentEl.value = "";
    await renewalUiActions.loadCandidates();
  } catch (error) {
    setIntentMessage(
      error.response?.data?.message ||
        "Không thể gửi yêu cầu xác nhận tái ký.",
      true,
    );
  } finally {
    state.intentLoading = false;
    if (button) button.disabled = !state.selectedIntent;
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
      ? `${employee.full_name} (${employee.employee_code || "-"})`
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
