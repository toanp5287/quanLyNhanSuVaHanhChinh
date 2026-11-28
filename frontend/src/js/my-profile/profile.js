import {
  ACTION_TYPE,
  RECORD_STATUS,
  RECORD_TYPE,
  WORK_STATUS,
  state,
} from "./constants.js";
import {
  escapeHtml,
  formatCurrency,
  formatDate,
  formatSignedCurrency,
  getInitials,
  setField,
  statusBadge,
  emptyRow,
} from "./format.js";

export const renderWorkHistories = (rows) => {
  const body = document.getElementById("workHistoriesBody");
  if (!body) return;

  body.innerHTML = rows.length
    ? rows
        .map((row) => {
          const department =
            row.from_department_name &&
            row.to_department_name &&
            row.from_department_name !== row.to_department_name
              ? `${escapeHtml(row.from_department_name)} → ${escapeHtml(row.to_department_name)}`
              : escapeHtml(
                  row.to_department_name || row.from_department_name || "—",
                );

          const position =
            row.from_position_title &&
            row.to_position_title &&
            row.from_position_title !== row.to_position_title
              ? `${escapeHtml(row.from_position_title)} → ${escapeHtml(row.to_position_title)}`
              : escapeHtml(row.to_position_title || row.from_position_title || "—");

          return `
            <tr class="hover:bg-surface-container-low align-top">
              <td class="px-space-sm py-2 font-mono whitespace-nowrap">${escapeHtml(row.decision_code)}</td>
              <td class="px-space-sm py-2 whitespace-nowrap">${escapeHtml(ACTION_TYPE[row.action_type] || row.action_type || "—")}</td>
              <td class="px-space-sm py-2 min-w-[180px]">${department}</td>
              <td class="px-space-sm py-2 min-w-[150px]">${position}</td>
              <td class="px-space-sm py-2 whitespace-nowrap">${formatCurrency(row.old_salary)} → ${formatCurrency(row.new_salary)}</td>
              <td class="px-space-sm py-2 whitespace-nowrap">${formatDate(row.effective_date)}</td>
              <td class="px-space-sm py-2 min-w-[180px]">${escapeHtml(row.note || "—")}</td>
            </tr>
          `;
        })
        .join("")
    : emptyRow(7);
};

export const renderDependents = (rows) => {
  const body = document.getElementById("dependentsBody");
  if (!body) return;

  body.innerHTML = rows.length
    ? rows
        .map(
          (row) => `
            <tr class="hover:bg-surface-container-low align-top">
              <td class="px-space-sm py-2 font-semibold whitespace-nowrap">${escapeHtml(row.full_name)}</td>
              <td class="px-space-sm py-2 whitespace-nowrap">${escapeHtml(row.relationship || "—")}</td>
              <td class="px-space-sm py-2 whitespace-nowrap">${formatDate(row.dob)}</td>
              <td class="px-space-sm py-2 font-mono whitespace-nowrap">${escapeHtml(row.citizen_or_birth_cert || "—")}</td>
              <td class="px-space-sm py-2 font-mono whitespace-nowrap">${escapeHtml(row.tax_code || "—")}</td>
              <td class="px-space-sm py-2 whitespace-nowrap">${formatDate(row.deduction_start)}</td>
              <td class="px-space-sm py-2 whitespace-nowrap">${formatDate(row.deduction_end)}</td>
              <td class="px-space-sm py-2 whitespace-nowrap">${statusBadge(RECORD_STATUS, row.status)}</td>
            </tr>
          `,
        )
        .join("")
    : emptyRow(8);
};

export const renderRewards = (rows) => {
  const body = document.getElementById("rewardsBody");
  if (!body) return;

  body.innerHTML = rows.length
    ? rows
        .map((row) => {
          const amount = Number(row.amount);
          const amountClass = amount < 0 ? "text-red-700" : "text-emerald-700";

          return `
            <tr class="hover:bg-surface-container-low align-top">
              <td class="px-space-sm py-2 font-mono whitespace-nowrap">${escapeHtml(row.decision_code)}</td>
              <td class="px-space-sm py-2 whitespace-nowrap">${statusBadge(RECORD_TYPE, row.record_type)}</td>
              <td class="px-space-sm py-2 min-w-[240px]">
                <span class="font-semibold block">${escapeHtml(row.title)}</span>
                <span class="text-on-surface-variant block">${escapeHtml(row.reason || "—")}</span>
              </td>
              <td class="px-space-sm py-2 whitespace-nowrap font-semibold ${amountClass}">${formatSignedCurrency(row.amount)}</td>
              <td class="px-space-sm py-2 whitespace-nowrap">${escapeHtml(row.applied_month || "—")}</td>
              <td class="px-space-sm py-2 whitespace-nowrap">${formatDate(row.decision_date)}</td>
              <td class="px-space-sm py-2 whitespace-nowrap">${statusBadge(RECORD_STATUS, row.status)}</td>
            </tr>
          `;
        })
        .join("")
    : emptyRow(7);
};

export const renderProfile = (data) => {
  state.profile = data;

  const employee = data.employee || {};
  const workHistories = data.work_histories || [];
  const dependents = data.dependents || [];
  const rewards = data.rewards_disciplines || [];

  setField("employee_code", employee.employee_code);
  setField("full_name", employee.full_name);
  setField("gender", employee.gender);
  setField("dob", formatDate(employee.dob));
  setField("phone", employee.phone);
  setField("email", employee.email);
  setField("address", employee.address);
  setField("citizen_id", employee.citizen_id);
  setField("tax_code", employee.tax_code);
  setField("bank_account", employee.bank_account);
  setField("bank_name", employee.bank_name);
  setField("hire_date", formatDate(employee.hire_date));
  setField(
    "work_status",
    WORK_STATUS[employee.work_status]?.label || employee.work_status,
  );

  setField("department_name", employee.department_name);
  setField("department_code", employee.department_code);
  setField("position_title", employee.position_title);
  setField("position_code", employee.position_code);
  setField("grade_level", employee.grade_level);
  setField("job_description", employee.job_description || "Chưa cập nhật");
  setField("job_requirements", employee.job_requirements || "Chưa cập nhật");
  setField("base_salary", formatCurrency(employee.base_salary));
  setField("insurance_salary", formatCurrency(employee.insurance_salary));
  setField("position_allowance", formatCurrency(employee.position_allowance));
  setField("meal_fuel_allowance", formatCurrency(employee.meal_fuel_allowance));
  setField("dependents_count", `${Number(employee.dependents_count || 0)} người`);
  setField(
    "salary_range",
    employee.min_salary && employee.max_salary
      ? `${formatCurrency(employee.min_salary)} - ${formatCurrency(employee.max_salary)}`
      : "—",
  );

  document.getElementById("heroInitials").textContent = getInitials(
    employee.full_name,
  );
  document.getElementById("heroFullName").textContent =
    employee.full_name || "—";
  document.getElementById("heroPosition").textContent = employee.position_title
    ? `${employee.position_title}${employee.position_code ? ` (${employee.position_code} • ${employee.grade_level || "—"})` : ""}`
    : "—";
  document.getElementById("heroDepartment").textContent = employee.department_name
    ? `${employee.department_name}${employee.department_code ? ` (${employee.department_code})` : ""}`
    : "—";

  const statusBadgeEl = document.getElementById("profileStatusBadge");
  const workStatus = WORK_STATUS[employee.work_status] || {
    label: employee.work_status || "Chưa xác định",
    classes: "bg-surface-container-high text-on-surface-variant",
  };
  statusBadgeEl.className = `inline-flex items-center gap-1 px-2 py-0.5 rounded font-label-sm text-label-sm font-semibold ${workStatus.classes}`;
  statusBadgeEl.innerHTML = `<span class="w-1.5 h-1.5 rounded-full bg-current opacity-70"></span>${escapeHtml(workStatus.label)}`;

  document.getElementById("profileEmployeeCodeBadge").textContent =
    `MÃ NV: ${employee.employee_code || "—"}`;

  document.getElementById("statWorkHistories").textContent = String(
    workHistories.length,
  );
  document.getElementById("statDependents").textContent = String(
    dependents.filter((item) => item.status === "ACTIVE").length,
  );
  document.getElementById("statRewards").textContent = String(rewards.length);

  document.getElementById("workHistoriesCount").textContent =
    `${workHistories.length} bản ghi`;
  document.getElementById("dependentsCount").textContent =
    `${dependents.length} bản ghi`;
  document.getElementById("rewardsCount").textContent =
    `${rewards.length} bản ghi`;

  renderWorkHistories(workHistories);
  renderDependents(dependents);
  renderRewards(rewards);
};
