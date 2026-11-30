import api from "../../services/api.js";
import { CONTRACT_STATUS, state } from "./constants.js";
import {
  emptyRow,
  escapeHtml,
  formatCurrency,
  formatDate,
  showToast,
  statusBadge,
} from "./format.js";
import {
  closeMyContractViewer,
  downloadMyContractFile,
  openMyContractViewer,
} from "./contract-viewer.js";

const contractStatusValue = (row) =>
  row?.approval_status === "SIGNED" ? "SIGNED" : row?.status;

const renderContracts = (rows) => {
  const body = document.getElementById("contractsBody");
  if (!body) return;

  body.innerHTML = rows.length
    ? rows
        .map((row) => {
          const contractId = Number(row.id);
          const signedAt = formatDate(row.official?.signed_at);

          return `
            <tr class="hover:bg-surface-container-low align-top">
              <td class="px-space-sm py-2 font-mono whitespace-nowrap">${escapeHtml(row.contract_code)}</td>
              <td class="px-space-sm py-2">${escapeHtml(row.contract_type)}</td>
              <td class="px-space-sm py-2 whitespace-nowrap">${formatDate(row.start_date)}</td>
              <td class="px-space-sm py-2 whitespace-nowrap">${formatDate(row.end_date)}</td>
              <td class="px-space-sm py-2 whitespace-nowrap font-semibold">${formatCurrency(row.signed_salary)}</td>
              <td class="px-space-sm py-2 whitespace-nowrap">${formatCurrency(row.insurance_salary)}</td>
              <td class="px-space-sm py-2 whitespace-nowrap">${statusBadge(CONTRACT_STATUS, contractStatusValue(row))}</td>
              <td class="px-space-sm py-2 min-w-[200px]">
                <span class="block">${escapeHtml(row.note || "—")}</span>
                <span class="block text-on-surface-variant">Ký ngày ${signedAt}</span>
              </td>
              <td class="px-space-sm py-2 whitespace-nowrap">
                <div class="flex items-center gap-1.5">
                  <button
                    class="h-8 px-space-sm rounded bg-surface-container text-on-surface hover:bg-surface-container-high font-label-sm text-label-sm inline-flex items-center gap-1"
                    data-view-my-contract="${contractId}"
                    type="button"
                  >
                    <span class="material-symbols-outlined text-[16px]">visibility</span>
                    Xem
                  </button>
                  <button
                    class="h-8 px-space-sm rounded bg-primary text-on-primary hover:opacity-90 font-label-sm text-label-sm inline-flex items-center gap-1"
                    data-download-my-contract="${contractId}"
                    type="button"
                  >
                    <span class="material-symbols-outlined text-[16px]">download</span>
                    Tải
                  </button>
                </div>
              </td>
            </tr>
          `;
        })
        .join("")
    : emptyRow(9);
};

export const loadMyContracts = async () => {
  const setCounts = (count) => {
    const stat = document.getElementById("statContracts");
    const label = document.getElementById("contractsCount");
    if (stat) stat.textContent = String(count);
    if (label) label.textContent = `${count} bản ghi`;
  };

  try {
    const response = await api.get("/contracts/mine");
    const contracts = Array.isArray(response.data?.contracts)
      ? response.data.contracts
      : [];

    state.myContracts = contracts;
    setCounts(contracts.length);
    renderContracts(contracts);
  } catch (error) {
    state.myContracts = [];
    setCounts(0);
    renderContracts([]);
    showToast(
      error.response?.data?.message || "Không thể tải danh sách hợp đồng",
      "error",
    );
  }
};

export const bindMyContracts = () => {
  const body = document.getElementById("contractsBody");
  body?.addEventListener("click", (event) => {
    const viewButton = event.target.closest("[data-view-my-contract]");
    const downloadButton = event.target.closest("[data-download-my-contract]");

    if (viewButton) {
      openMyContractViewer(viewButton.dataset.viewMyContract);
      return;
    }

    if (downloadButton) {
      downloadMyContractFile(downloadButton.dataset.downloadMyContract);
    }
  });

  const modal = document.getElementById("modal-my-contract-view");
  modal?.addEventListener("click", (event) => {
    if (
      event.target === modal ||
      event.target.closest("[data-my-contract-close]")
    ) {
      closeMyContractViewer();
      return;
    }

    if (event.target.closest("[data-retry-my-contract-view]")) {
      const contract = state.contractViewer.contract;
      if (contract) openMyContractViewer(contract.id);
    }
  });

  document.getElementById("btnDownloadMyContract")?.addEventListener("click", () => {
    const contract = state.contractViewer.contract;
    if (contract) downloadMyContractFile(contract.id);
  });

  document.addEventListener("keydown", (event) => {
    if (
      event.key === "Escape" &&
      !document
        .getElementById("modal-my-contract-view")
        ?.classList.contains("hidden")
    ) {
      closeMyContractViewer();
    }
  });
};
