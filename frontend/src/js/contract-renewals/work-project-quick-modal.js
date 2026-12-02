import api from "../../services/api.js";
import { esc } from "./format.js";

const QUICK_MODAL_ID = "crWorkProjectQuickModal";

const state = {
  mode: "PROJECT_MEMBER", // 'PROJECT_MEMBER' | 'WORK_HISTORY'
  employeeId: null,
  employeeLabel: "",
  projects: [],
  loadingProjects: false,
  busy: false,
  message: "",
  isError: false,
  onSaved: null,
  // Form fields for PROJECT_MEMBER
  createNewProject: false,
  project_id: "",
  new_project_code: "",
  new_project_name: "",
  new_project_dept: "",
  new_project_deadline: "",
  role_code: "MEMBER",
  detailed_role: "",
  responsibilities: "",
  joined_at: "",
  deadline_date: "",
  actual_completed_date: "",
  progress_percent: 80,
  process_notes: "",
  deliverables: "",
  evidence_url: "",
  // Form fields for WORK_HISTORY
  event_type: "TRANSFER",
  start_date: "",
  end_date: "",
  department_name: "",
  position_title: "",
  wh_note: "",
};

const closeQuickModal = () => {
  const node = document.getElementById(QUICK_MODAL_ID);
  if (!node) return;
  node.classList.add("hidden");
  node.classList.remove("flex");
  node.innerHTML = "";
};

const ensureContainer = () => {
  let node = document.getElementById(QUICK_MODAL_ID);
  if (node) return node;
  node = document.createElement("div");
  node.id = QUICK_MODAL_ID;
  node.className =
    "hidden fixed inset-0 z-[270] items-center justify-center bg-black/60 backdrop-blur-sm p-3 sm:p-4";
  node.style.zIndex = "270";
  document.body.appendChild(node);
  node.addEventListener("click", (e) => {
    if (e.target === node) closeQuickModal();
  });
  return node;
};

const loadProjectsList = async () => {
  state.loadingProjects = true;
  render();
  try {
    const res = await api.get("/work-projects/projects");
    state.projects = Array.isArray(res.data?.data) ? res.data.data : [];
    if (!state.project_id && state.projects.length) {
      state.project_id = String(state.projects[0].id);
    }
  } catch {
    state.projects = [];
  } finally {
    state.loadingProjects = false;
    render();
  }
};

const submitQuickModal = async () => {
  if (state.busy || !state.employeeId) return;
  state.message = "";
  state.isError = false;

  try {
    state.busy = true;
    render();

    if (state.mode === "WORK_HISTORY") {
      if (!state.start_date) {
        throw new Error("Vui lòng chọn ngày bắt đầu sự kiện.");
      }
      await api.post("/work-projects/work-histories", {
        employee_id: state.employeeId,
        event_type: state.event_type,
        start_date: state.start_date,
        end_date: state.end_date || null,
        department_name: state.department_name || null,
        position_title: state.position_title || null,
        note: state.wh_note || null,
      });
    } else {
      let projectId = Number(state.project_id || 0);
      if (state.createNewProject || !projectId) {
        if (!state.new_project_code.trim() || !state.new_project_name.trim()) {
          throw new Error("Vui lòng nhập mã dự án và tên dự án mới.");
        }
        const deadline = state.new_project_deadline || state.deadline_date;
        if (!deadline) {
          throw new Error("Vui lòng chọn hạn chót dự án.");
        }
        const projRes = await api.post("/work-projects/projects", {
          project_code: state.new_project_code.trim(),
          project_name: state.new_project_name.trim(),
          department_name: state.new_project_dept.trim() || null,
          deadline_date: deadline,
          status: "IN_PROGRESS",
        });
        projectId = Number(projRes.data?.data?.id || 0);
      }

      if (!projectId) throw new Error("Vui lòng chọn hoặc tạo dự án.");
      if (!state.detailed_role.trim()) {
        throw new Error("Vui lòng nhập vai trò chi tiết trong dự án.");
      }
      if (!state.deadline_date) {
        throw new Error("Vui lòng chọn hạn chót (deadline) của nhân viên.");
      }

      await api.post("/work-projects/project-members", {
        project_id: projectId,
        employee_id: state.employeeId,
        role_code: state.role_code,
        detailed_role: state.detailed_role.trim(),
        responsibilities: state.responsibilities.trim() || null,
        joined_at: state.joined_at || null,
        deadline_date: state.deadline_date,
        actual_completed_date: state.actual_completed_date || null,
        progress_percent: Number(state.progress_percent || 0),
        process_notes: state.process_notes.trim() || null,
        deliverables: state.deliverables.trim() || null,
        evidence_url: state.evidence_url.trim() || null,
      });
    }

    const cb = state.onSaved;
    closeQuickModal();
    if (typeof cb === "function") cb();
  } catch (error) {
    state.busy = false;
    state.isError = true;
    state.message =
      error.response?.data?.message ||
      error.message ||
      "Không thể lưu dữ liệu.";
    render();
  }
};

const render = () => {
  const node = ensureContainer();
  const isWorkHistory = state.mode === "WORK_HISTORY";

  node.innerHTML = `
    <div class="bg-surface-container-lowest rounded-xl shadow-2xl border border-surface-variant w-[640px] max-w-[calc(100vw-1.5rem)] max-h-[calc(100vh-2rem)] overflow-y-auto p-5">
      <div class="flex items-start justify-between gap-3 border-b border-surface-variant pb-3">
        <div>
          <p class="text-xs font-bold uppercase tracking-wide text-primary">
            ${isWorkHistory ? "Bổ sung quá trình làm việc" : "Phân công dự án & Vai trò chi tiết"}
          </p>
          <h3 class="mt-0.5 text-base font-bold text-on-surface">${esc(state.employeeLabel || `Nhân viên #${state.employeeId}`)}</h3>
        </div>
        <button type="button" data-qmodal-close class="h-8 w-8 rounded-lg hover:bg-surface-container-high text-on-surface-variant">✕</button>
      </div>

      ${
        isWorkHistory
          ? `
            <div class="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <label class="block text-on-surface-variant">
                Loại sự kiện <span class="text-error">*</span>
                <select data-qm-field="event_type" class="mt-1 w-full h-9 px-2.5 rounded-lg border border-surface-variant bg-surface-container-lowest text-on-surface">
                  ${[
                    ["JOINED", "Gia nhập công ty"],
                    ["CONTRACT_SIGNED", "Ký hợp đồng lao động"],
                    ["TRANSFER", "Điều chuyển công tác"],
                    ["PROMOTION", "Thăng chức / Bổ nhiệm"],
                    ["REWARD", "Khen thưởng"],
                    ["DISCIPLINE", "Kỷ luật"],
                  ]
                    .map(
                      ([val, lbl]) =>
                        `<option value="${val}" ${state.event_type === val ? "selected" : ""}>${lbl}</option>`,
                    )
                    .join("")}
                </select>
              </label>
              <label class="block text-on-surface-variant">
                Ngày bắt đầu <span class="text-error">*</span>
                <input type="date" data-qm-field="start_date" value="${esc(state.start_date)}" class="mt-1 w-full h-9 px-2.5 rounded-lg border border-surface-variant bg-surface-container-lowest text-on-surface" />
              </label>
              <label class="block text-on-surface-variant">
                Ngày kết thúc (nếu có)
                <input type="date" data-qm-field="end_date" value="${esc(state.end_date)}" class="mt-1 w-full h-9 px-2.5 rounded-lg border border-surface-variant bg-surface-container-lowest text-on-surface" />
              </label>
              <label class="block text-on-surface-variant">
                Phòng ban
                <input type="text" data-qm-field="department_name" value="${esc(state.department_name)}" placeholder="VD: Phòng Công nghệ Thông tin" class="mt-1 w-full h-9 px-2.5 rounded-lg border border-surface-variant bg-surface-container-lowest text-on-surface" />
              </label>
              <label class="block sm:col-span-2 text-on-surface-variant">
                Chức danh / Vị trí
                <input type="text" data-qm-field="position_title" value="${esc(state.position_title)}" placeholder="VD: Chuyên viên chính" class="mt-1 w-full h-9 px-2.5 rounded-lg border border-surface-variant bg-surface-container-lowest text-on-surface" />
              </label>
              <label class="block sm:col-span-2 text-on-surface-variant">
                Ghi chú chi tiết
                <textarea rows="3" data-qm-field="wh_note" placeholder="Mô tả quyết định, thành tích hoặc lưu ý..." class="mt-1 w-full px-2.5 py-2 rounded-lg border border-surface-variant bg-surface-container-lowest text-on-surface">${esc(state.wh_note)}</textarea>
              </label>
            </div>
          `
          : `
            <div class="mt-4 space-y-3 text-xs">
              <div class="flex items-center justify-between gap-2">
                <span class="font-semibold text-on-surface">Chọn dự án</span>
                <label class="inline-flex items-center gap-1.5 text-primary font-medium cursor-pointer">
                  <input type="checkbox" data-qm-toggle-new ${state.createNewProject ? "checked" : ""} />
                  Tạo dự án mới
                </label>
              </div>

              ${
                state.createNewProject
                  ? `
                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5 p-3 rounded-lg bg-surface-container-low border border-surface-variant">
                      <label class="block text-on-surface-variant">
                        Mã dự án <span class="text-error">*</span>
                        <input type="text" data-qm-field="new_project_code" value="${esc(state.new_project_code)}" placeholder="VD: PRJ-2026-09" class="mt-1 w-full h-9 px-2.5 rounded-lg border border-surface-variant bg-surface-container-lowest text-on-surface" />
                      </label>
                      <label class="block text-on-surface-variant">
                        Phòng ban chủ trì
                        <input type="text" data-qm-field="new_project_dept" value="${esc(state.new_project_dept)}" placeholder="VD: Phòng Kỹ thuật" class="mt-1 w-full h-9 px-2.5 rounded-lg border border-surface-variant bg-surface-container-lowest text-on-surface" />
                      </label>
                      <label class="block sm:col-span-2 text-on-surface-variant">
                        Tên dự án <span class="text-error">*</span>
                        <input type="text" data-qm-field="new_project_name" value="${esc(state.new_project_name)}" placeholder="Tên dự án..." class="mt-1 w-full h-9 px-2.5 rounded-lg border border-surface-variant bg-surface-container-lowest text-on-surface" />
                      </label>
                    </div>
                  `
                  : `
                    <select data-qm-field="project_id" class="w-full h-9 px-2.5 rounded-lg border border-surface-variant bg-surface-container-lowest text-on-surface">
                      ${
                        state.loadingProjects
                          ? `<option value="">Đang tải danh sách dự án...</option>`
                          : state.projects.length
                            ? state.projects
                                .map(
                                  (p) =>
                                    `<option value="${p.id}" ${String(state.project_id) === String(p.id) ? "selected" : ""}>[${esc(p.project_code)}] ${esc(p.project_name)}</option>`,
                                )
                                .join("")
                            : `<option value="">Chưa có dự án — hãy tick "Tạo dự án mới"</option>`
                      }
                    </select>
                  `
              }

              <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label class="block text-on-surface-variant">
                  Mã vai trò <span class="text-error">*</span>
                  <select data-qm-field="role_code" class="mt-1 w-full h-9 px-2.5 rounded-lg border border-surface-variant bg-surface-container-lowest text-on-surface">
                    ${[
                      ["PROJECT_LEAD", "Trưởng dự án"],
                      ["MAIN_OWNER", "Phụ trách chính"],
                      ["MEMBER", "Thành viên"],
                      ["SUPPORT", "Hỗ trợ"],
                    ]
                      .map(
                        ([v, l]) =>
                          `<option value="${v}" ${state.role_code === v ? "selected" : ""}>${l}</option>`,
                      )
                      .join("")}
                  </select>
                </label>
                <label class="block text-on-surface-variant">
                  Tiến độ hoàn thành (%) <span class="text-error">*</span>
                  <input type="number" min="0" max="100" data-qm-field="progress_percent" value="${esc(state.progress_percent)}" class="mt-1 w-full h-9 px-2.5 rounded-lg border border-surface-variant bg-surface-container-lowest text-on-surface" />
                </label>
                <label class="block sm:col-span-2 text-on-surface-variant">
                  Vai trò chi tiết trong dự án <span class="text-error">*</span>
                  <input type="text" data-qm-field="detailed_role" value="${esc(state.detailed_role)}" placeholder="VD: Kỹ sư phụ trách tích hợp API & kiểm thử bảo mật" class="mt-1 w-full h-9 px-2.5 rounded-lg border border-surface-variant bg-surface-container-lowest text-on-surface" />
                </label>
                <label class="block sm:col-span-2 text-on-surface-variant">
                  Phạm vi nhiệm vụ được giao
                  <textarea rows="2" data-qm-field="responsibilities" placeholder="Mô tả các đầu việc chính..." class="mt-1 w-full px-2.5 py-2 rounded-lg border border-surface-variant bg-surface-container-lowest text-on-surface">${esc(state.responsibilities)}</textarea>
                </label>
                <label class="block text-on-surface-variant">
                  Hạn chót (Deadline) <span class="text-error">*</span>
                  <input type="date" data-qm-field="deadline_date" value="${esc(state.deadline_date)}" class="mt-1 w-full h-9 px-2.5 rounded-lg border border-surface-variant bg-surface-container-lowest text-on-surface" />
                </label>
                <label class="block text-on-surface-variant">
                  Hoàn thành thực tế (để trống nếu chưa xong)
                  <input type="date" data-qm-field="actual_completed_date" value="${esc(state.actual_completed_date)}" class="mt-1 w-full h-9 px-2.5 rounded-lg border border-surface-variant bg-surface-container-lowest text-on-surface" />
                </label>
                <label class="block sm:col-span-2 text-on-surface-variant">
                  Nhật ký quá trình thực hiện
                  <textarea rows="2" data-qm-field="process_notes" placeholder="Các mốc tiến độ chính..." class="mt-1 w-full px-2.5 py-2 rounded-lg border border-surface-variant bg-surface-container-lowest text-on-surface">${esc(state.process_notes)}</textarea>
                </label>
                <label class="block text-on-surface-variant">
                  Kết quả / Sản phẩm đầu ra
                  <input type="text" data-qm-field="deliverables" value="${esc(state.deliverables)}" placeholder="VD: Tài liệu BRD, module API..." class="mt-1 w-full h-9 px-2.5 rounded-lg border border-surface-variant bg-surface-container-lowest text-on-surface" />
                </label>
                <label class="block text-on-surface-variant">
                  Link minh chứng / Báo cáo
                  <input type="url" data-qm-field="evidence_url" value="${esc(state.evidence_url)}" placeholder="https://..." class="mt-1 w-full h-9 px-2.5 rounded-lg border border-surface-variant bg-surface-container-lowest text-on-surface" />
                </label>
              </div>
            </div>
          `
      }

      ${
        state.message
          ? `<div class="mt-3 rounded-lg px-3 py-2 text-xs ${state.isError ? "bg-error-container text-on-error-container" : "bg-emerald-50 text-emerald-700"}">${esc(state.message)}</div>`
          : ""
      }

      <div class="mt-4 pt-3 border-t border-surface-variant flex justify-end gap-2">
        <button type="button" data-qmodal-close class="h-9 px-4 rounded-lg border border-surface-variant text-xs font-medium text-on-surface">Hủy</button>
        <button type="button" data-qmodal-submit ${state.busy ? "disabled" : ""} class="h-9 px-4 rounded-lg bg-primary text-on-primary text-xs font-semibold disabled:opacity-50">
          ${state.busy ? "Đang lưu..." : "Lưu dữ liệu"}
        </button>
      </div>
    </div>
  `;

  node.classList.remove("hidden");
  node.classList.add("flex");

  node.querySelectorAll("[data-qmodal-close]").forEach((btn) =>
    btn.addEventListener("click", closeQuickModal),
  );
  node.querySelector("[data-qm-toggle-new]")?.addEventListener("change", (e) => {
    state.createNewProject = Boolean(e.target.checked);
    render();
  });
  node.querySelectorAll("[data-qm-field]").forEach((el) => {
    const field = el.getAttribute("data-qm-field");
    el.addEventListener("input", (e) => {
      state[field] = e.target.value;
    });
    el.addEventListener("change", (e) => {
      state[field] = e.target.value;
    });
  });
  node
    .querySelector("[data-qmodal-submit]")
    ?.addEventListener("click", submitQuickModal);
};

export const openWorkProjectQuickModal = ({
  mode = "PROJECT_MEMBER",
  employeeId,
  employeeLabel = "",
  onSaved = null,
}) => {
  Object.assign(state, {
    mode,
    employeeId: Number(employeeId),
    employeeLabel,
    busy: false,
    message: "",
    isError: false,
    onSaved,
    createNewProject: false,
    new_project_code: "",
    new_project_name: "",
    new_project_dept: "",
    new_project_deadline: "",
    role_code: "MEMBER",
    detailed_role: "",
    responsibilities: "",
    joined_at: "",
    deadline_date: new Date().toISOString().slice(0, 10),
    actual_completed_date: "",
    progress_percent: 80,
    process_notes: "",
    deliverables: "",
    evidence_url: "",
    event_type: "TRANSFER",
    start_date: new Date().toISOString().slice(0, 10),
    end_date: "",
    department_name: "",
    position_title: "",
    wh_note: "",
  });
  render();
  if (mode === "PROJECT_MEMBER") {
    void loadProjectsList();
  }
};
