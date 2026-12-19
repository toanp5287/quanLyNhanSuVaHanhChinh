import api from "../services/api.js";
import { openDirectorSignModal } from "./contract-renewals/director-signature-pad.js";

const esc = (v) =>
  String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");

const toast = (msg, type = "info") => window.showToast?.(msg, type);

const MODAL_ID = "caEmpPreviewModal";

const openProposalPreviewModal = (proposal) => {
  document.getElementById(MODAL_ID)?.remove();
  const overlay = document.createElement("div");
  overlay.id = MODAL_ID;
  overlay.className =
    "fixed inset-0 z-[240] flex items-center justify-center bg-black/50 backdrop-blur-sm p-4";
  overlay.innerHTML = `
    <div class="w-full max-w-4xl max-h-[90vh] flex flex-col rounded-xl bg-white shadow-2xl border border-outline-variant overflow-hidden">
      <div class="px-5 py-3.5 border-b border-outline-variant/60 flex items-center justify-between gap-2">
        <div>
          <div class="text-xs font-bold uppercase text-primary">Bản xem trước hợp đồng sau điều chỉnh</div>
          <h3 class="text-base font-bold text-on-surface">Hợp đồng ${esc(proposal.contract_code)} — ${esc(proposal.full_name)}</h3>
        </div>
        <button type="button" data-close-ca-emp-modal class="h-8 w-8 rounded-lg hover:bg-surface-container-high text-on-surface-variant">✕</button>
      </div>
      <div class="p-6 overflow-y-auto bg-white text-sm">
        ${proposal.edited_html || "<p>Không có nội dung.</p>"}
      </div>
      <div class="px-5 py-3 border-t border-outline-variant/60 flex justify-end bg-surface-container-lowest">
        <button type="button" data-close-ca-emp-modal class="h-9 px-4 rounded-lg border border-outline-variant text-sm font-medium">Đóng</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);
  const close = () => overlay.remove();
  overlay.querySelectorAll("[data-close-ca-emp-modal]").forEach((b) => b.addEventListener("click", close));
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) close();
  });
};

export const renderContractAuditEmployeeSection = () => `
<section id="caEmployeeSection" class="hidden mt-4 bg-surface-container-lowest rounded-lg shadow-sm overflow-hidden border border-indigo-200">
  <div class="px-space-md py-space-md border-b border-indigo-200/70 bg-indigo-50/50 flex flex-col md:flex-row md:items-center justify-between gap-2">
    <div>
      <h2 class="font-headline-sm text-headline-sm text-indigo-950 font-bold flex items-center gap-2">
        <span class="material-symbols-outlined text-indigo-700 text-[20px]">gavel</span>
        <span>Đề xuất điều chỉnh hợp đồng (Rà soát pháp lý AI)</span>
      </h2>
      <p class="font-body-sm text-body-sm text-on-surface-variant mt-0.5">
        Xem chi tiết các nội dung Phòng Nhân sự đề xuất sửa đổi. Nếu đồng ý, vui lòng ký xác nhận để trình Giám đốc ban hành hợp đồng mới; nếu không đồng ý, ghi rõ lý do để HR điều chỉnh lại.
      </p>
    </div>
    <button type="button" id="caEmpRefreshBtn" class="h-8 px-3 rounded border border-outline-variant bg-white text-xs font-semibold hover:bg-surface-container">Làm mới</button>
  </div>
  <div id="caEmployeeBody" class="divide-y divide-surface-variant"></div>
</section>`;

const STATUS_BADGE = {
  PENDING_EMPLOYEE: { label: "Chờ bạn xác nhận & ký", cls: "bg-amber-100 text-amber-800" },
  EMPLOYEE_REJECTED: { label: "Bạn đã từ chối (Đã hoàn về bản gốc)", cls: "bg-rose-100 text-rose-800" },
  PENDING_DIRECTOR: { label: "Bạn đã ký · Chờ Giám đốc duyệt", cls: "bg-sky-100 text-sky-800" },
  COMPLETED: { label: "Đã ban hành hợp đồng mới", cls: "bg-emerald-100 text-emerald-800" },
};

const loadMyAuditProposals = async () => {
  const section = document.getElementById("caEmployeeSection");
  const body = document.getElementById("caEmployeeBody");
  if (!section || !body) return;

  try {
    const res = await api.get("/contract-audit/my-proposals");
    const proposals = res.data?.data?.proposals || [];
    if (!proposals.length) {
      section.classList.add("hidden");
      body.innerHTML = "";
      return;
    }

    section.classList.remove("hidden");
    body.innerHTML = proposals
      .map((p) => {
        const sb = STATUS_BADGE[p.workflow_status] || {
          label: p.workflow_status,
          cls: "bg-slate-100 text-slate-700",
        };
        const changes = Array.isArray(p.changes) ? p.changes : [];
        const diffHtml = changes.length
          ? `<div class="mt-2.5 space-y-1.5">
               <div class="text-xs font-bold text-on-surface">Chi tiết ${changes.length} nội dung HR đề xuất thay đổi:</div>
               ${changes
                 .map(
                   (c, idx) => `
                 <div class="rounded-lg border border-outline-variant/60 bg-white p-2.5 text-xs space-y-1">
                   <div class="font-bold text-primary">${idx + 1}. ${esc(c.law_citation || "Điều chỉnh nội dung")}</div>
                   ${c.reason ? `<div class="text-on-surface-variant">${esc(c.reason)}</div>` : ""}
                   ${c.before_text ? `<div class="rounded bg-rose-50 px-2 py-1 text-rose-800 line-through">${esc(c.before_text)}</div>` : ""}
                   <div class="rounded bg-emerald-50 px-2 py-1 text-emerald-900"><strong>Nội dung mới:</strong> ${esc(c.after_text)}</div>
                 </div>`,
                 )
                 .join("")}
             </div>`
          : "";

        const actionBlock =
          p.workflow_status === "PENDING_EMPLOYEE"
            ? `<div class="mt-3 flex flex-wrap items-center gap-2">
                 <button type="button" data-ca-emp-preview="${p.contract_id}" class="h-9 px-3.5 rounded-lg border border-outline-variant bg-white text-xs font-semibold hover:bg-surface-container">
                   Xem toàn văn hợp đồng mới
                 </button>
                 <button type="button" data-ca-emp-agree="${p.contract_id}" class="h-9 px-4 rounded-lg bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 inline-flex items-center gap-1">
                   <span class="material-symbols-outlined text-[16px]">draw</span>
                   <span>Đồng ý &amp; Ký xác nhận</span>
                 </button>
                 <button type="button" data-ca-emp-reject-toggle="${p.contract_id}" class="h-9 px-3.5 rounded-lg border border-rose-500 text-rose-700 text-xs font-semibold hover:bg-rose-50">
                   Không đồng ý
                 </button>
               </div>
               <div data-ca-emp-reject-box="${p.contract_id}" class="hidden mt-3 rounded-lg border border-rose-200 bg-rose-50/70 p-3 space-y-2">
                 <label class="block text-xs font-semibold text-rose-900">Nhập lý do không đồng ý (bắt buộc) — Hợp đồng sẽ quay về bản gốc để HR sửa lại:</label>
                 <textarea data-ca-emp-reject-reason="${p.contract_id}" rows="2" placeholder="Nêu rõ điều khoản bạn chưa đồng ý hoặc đề nghị chỉnh sửa..." class="w-full rounded-lg border border-rose-300 bg-white px-3 py-2 text-xs text-on-surface"></textarea>
                 <div class="flex justify-end gap-2">
                   <button type="button" data-ca-emp-reject-cancel="${p.contract_id}" class="h-8 px-3 rounded border border-outline-variant bg-white text-xs">Hủy</button>
                   <button type="button" data-ca-emp-reject-confirm="${p.contract_id}" class="h-8 px-3.5 rounded bg-rose-700 text-white text-xs font-semibold hover:bg-rose-800">Gửi từ chối &amp; Quay về bản gốc</button>
                 </div>
               </div>`
            : p.workflow_status === "EMPLOYEE_REJECTED"
              ? `<div class="mt-2.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-900">
                   <strong>Lý do bạn đã gửi:</strong> ${esc(p.employee_reject_reason || "—")}
                   <div class="mt-1 text-on-surface-variant">Hợp đồng đã quay về bản gốc và thông báo đã gửi về Phòng Nhân sự để chỉnh sửa lại.</div>
                 </div>`
              : p.workflow_status === "PENDING_DIRECTOR"
                ? `<div class="mt-2.5 flex flex-wrap items-center gap-3 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-900">
                     <span>Bạn đã đồng ý &amp; ký xác nhận lúc <strong>${esc(p.employee_responded_at || "")}</strong>. Đang chờ Giám đốc ký duyệt để ban hành hợp đồng mới.</span>
                     <button type="button" data-ca-emp-preview="${p.contract_id}" class="h-8 px-3 rounded border border-sky-300 bg-white text-sky-900 font-semibold">Xem bản đã ký</button>
                   </div>`
                : `<div class="mt-2.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-950">
                     <strong>Đã hoàn tất!</strong> Hợp đồng mới <strong>${esc(p.new_contract_code || "")}</strong> đã có hiệu lực (đủ chữ ký Nhân viên &amp; Giám đốc). Hợp đồng cũ <strong>${esc(p.contract_code)}</strong> đã chuyển sang vô hiệu.
                     <div class="mt-2">
                       <button type="button" data-ca-emp-preview="${p.contract_id}" class="h-8 px-3 rounded border border-emerald-300 bg-white text-emerald-900 font-semibold">Xem toàn văn bản đã ký</button>
                     </div>
                   </div>`;

        return `
          <div class="p-4">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="text-sm font-bold text-on-surface">
                Hợp đồng ${esc(p.contract_code)}${p.new_contract_code ? ` → <span class="text-emerald-700">${esc(p.new_contract_code)}</span>` : ""}
              </div>
              <span class="px-2.5 py-0.5 rounded-full text-xs font-semibold ${sb.cls}">${esc(sb.label)}</span>
            </div>
            <div class="mt-1 text-xs text-on-surface-variant">
              Gửi lúc: ${esc(p.sent_to_employee_at || "—")} · Số nội dung điều chỉnh: <strong>${changes.length}</strong>
            </div>
            ${diffHtml}
            ${actionBlock}
          </div>`;
      })
      .join("");

    const byId = (cid) => proposals.find((x) => String(x.contract_id) === String(cid));

    body.querySelectorAll("[data-ca-emp-preview]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const p = byId(btn.dataset.caEmpPreview);
        if (p) openProposalPreviewModal(p);
      });
    });

    body.querySelectorAll("[data-ca-emp-agree]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const p = byId(btn.dataset.caEmpAgree);
        if (!p) return;
        const signResult = await openDirectorSignModal({
          title: `Nhân viên ký xác nhận hợp đồng điều chỉnh (${p.contract_code})`,
          subtitle: "Bằng việc ký xác nhận, bạn đồng ý với các thay đổi của Phòng Nhân sự để trình Giám đốc ban hành hợp đồng mới thay thế hợp đồng cũ.",
          badgeText: "Ký điện tử nhân viên",
          signerLabel: "Chữ ký điện tử Nhân viên",
          summaryRows: [
            ["Hợp đồng hiện tại", p.contract_code],
            ["Nhân viên", `${p.full_name} (${p.employee_code})`],
            ["Số nội dung thay đổi", `${(p.changes || []).length} điều khoản`],
          ],
          confirmLabel: "Ký & Gửi trình Giám đốc",
          checkboxLabel: "Tôi đã đọc rõ các nội dung thay đổi và đồng ý ký xác nhận ban hành hợp đồng mới.",
        });
        if (!signResult?.signatureData) return;

        try {
          const res = await api.post(`/contract-audit/${p.contract_id}/employee-respond`, {
            decision: "AGREE",
            signature_data: signResult.signatureData,
          });
          toast(res.data?.message || "Đã ký xác nhận đồng ý!", "success");
          await loadMyAuditProposals();
        } catch (err) {
          toast(err?.response?.data?.message || "Không thể gửi chữ ký xác nhận.", "error");
        }
      });
    });

    body.querySelectorAll("[data-ca-emp-reject-toggle]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const cid = btn.dataset.caEmpRejectToggle;
        const box = body.querySelector(`[data-ca-emp-reject-box="${cid}"]`);
        box?.classList.toggle("hidden");
        box?.querySelector("textarea")?.focus();
      });
    });

    body.querySelectorAll("[data-ca-emp-reject-cancel]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const cid = btn.dataset.caEmpRejectCancel;
        body.querySelector(`[data-ca-emp-reject-box="${cid}"]`)?.classList.add("hidden");
      });
    });

    body.querySelectorAll("[data-ca-emp-reject-confirm]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const cid = btn.dataset.caEmpRejectConfirm;
        const reason = body.querySelector(`[data-ca-emp-reject-reason="${cid}"]`)?.value?.trim() || "";
        if (!reason) {
          toast("Vui lòng nhập lý do không đồng ý để HR chỉnh sửa lại.", "warning");
          return;
        }
        try {
          const res = await api.post(`/contract-audit/${cid}/employee-respond`, {
            decision: "REJECT",
            reason,
          });
          toast(res.data?.message || "Đã gửi lý do từ chối và khôi phục bản gốc.", "info");
          await loadMyAuditProposals();
        } catch (err) {
          toast(err?.response?.data?.message || "Không thể gửi phản hồi.", "error");
        }
      });
    });
  } catch {
    section.classList.add("hidden");
  }
};

export const initContractAuditEmployeeSection = () => {
  document.getElementById("caEmpRefreshBtn")?.addEventListener("click", () => {
    void loadMyAuditProposals();
  });
  void loadMyAuditProposals();
};
