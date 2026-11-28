import { esc } from "./format.js";
import { fetchCaseDetail, reviewCaseProfile } from "./case-detail-api.js";
import {
  renderCaseDetailGroups,
  renderCaseDetailPanel,
} from "./case-detail-templates.js";

const state = { detail: null, params: null, busy: false };
let documentBound = false;

const setMessage = (text, isError = false) => {
  const el = document.getElementById("crCaseDetailMessage");
  if (!el) return;
  el.textContent = text || "";
  el.className = `mt-2 font-label-sm text-label-sm ${
    text ? (isError ? "text-error" : "text-primary") : "hidden"
  }`;
};

const paramsFromItem = (item = {}) => ({
  case_id: item.renewal_case?.id || null,
  contract_id: item.contract?.id || null,
  employee_id: item.employee?.id || null,
});

const renderMeta = (detail) => {
  const el = document.getElementById("crCaseDetailMeta");
  if (!el) return;
  if (!detail) {
    el.textContent = "Chưa chọn hồ sơ.";
    return;
  }
  const employee = detail.employee?.items?.[0] || {};
  const contract = detail.current_contract?.items?.[0] || {};
  el.textContent = `${detail.case_id ? `Hồ sơ ${detail.case_code || detail.case_id}` : "Chưa có hồ sơ"} · ${employee.full_name || "-"} (${employee.employee_code || "-"}) · HĐ ${contract.contract_code || "-"}`;
  const reviewButton = document.getElementById("crCaseDetailReview");
  if (reviewButton) {
    reviewButton.disabled =
      !detail.case_id || !detail.permissions?.review_profile || state.busy;
    reviewButton.textContent = detail.profile_review?.reviewed
      ? "Đã kiểm tra hồ sơ"
      : "Đã kiểm tra hồ sơ";
  }
};

const loadDetail = async () => {
  if (!state.params) return;
  setMessage("Đang tải chi tiết hồ sơ...");
  try {
    const res = await fetchCaseDetail(state.params);
    state.detail = res.data?.data || null;
    const groups = document.getElementById("crCaseDetailGroups");
    if (groups) groups.innerHTML = renderCaseDetailGroups(state.detail || {});
    renderMeta(state.detail);
    setMessage("");
  } catch (error) {
    state.detail = null;
    const groups = document.getElementById("crCaseDetailGroups");
    if (groups) groups.innerHTML = "";
    renderMeta(null);
    setMessage(
      error.response?.data?.message ||
        error.message ||
        "Không thể tải chi tiết hồ sơ.",
      true,
    );
  }
};

export const openCaseDetail = async (item) => {
  const section = document.getElementById("crCaseDetailSection");
  if (!section) return;
  state.params = paramsFromItem(item);
  if (!state.params.case_id && !state.params.contract_id) {
    setMessage("Thiếu thông tin để xác định nhân viên và hợp đồng hiện tại.", true);
    return;
  }
  section.classList.remove("hidden");
  section.scrollIntoView({ behavior: "smooth", block: "start" });
  await loadDetail();
};

const markReviewed = async () => {
  if (state.busy || !state.detail?.case_id) return;
  state.busy = true;
  setMessage("Đang ghi nhận kiểm tra hồ sơ...");
  try {
    await reviewCaseProfile(state.detail.case_id, {
      case_id: state.detail.case_id,
    });
    setMessage("Đã ghi nhận kiểm tra hồ sơ. Có thể gửi yêu cầu nhân viên xác nhận.");
    await loadDetail();
  } catch (error) {
    setMessage(
      (error.response?.data?.missing_fields?.length
        ? `Thiếu: ${error.response.data.missing_fields.join(", ")}. `
        : "") +
        (error.response?.data?.message || "Không thể ghi nhận kiểm tra hồ sơ."),
      true,
    );
  } finally {
    state.busy = false;
    renderMeta(state.detail);
  }
};

export const initCaseDetailSection = () => {
  if (!documentBound) {
    document.addEventListener("hrm:case-detail", (event) => {
      openCaseDetail(event.detail || {});
    });
    documentBound = true;
  }
  const section = document.getElementById("crCaseDetailSection");
  if (!section || section.dataset.caseDetailBound === "1") return;
  section.dataset.caseDetailBound = "1";
  const close = document.getElementById("crCaseDetailClose");
  if (close) {
    close.addEventListener("click", () => {
      section.classList.add("hidden");
    });
  }
  const review = document.getElementById("crCaseDetailReview");
  if (review) review.addEventListener("click", markReviewed);
};

export { renderCaseDetailPanel };
export const caseDetailMetaText = (detail) => esc(detail?.case_code || "");
