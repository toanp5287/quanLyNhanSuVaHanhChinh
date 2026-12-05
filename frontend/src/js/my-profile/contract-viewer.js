import api from "../../services/api.js";
import { CONTRACT_STATUS, CONTRACT_TYPE_LABELS, state } from "./constants.js";
import {
  escapeHtml,
  formatCurrency,
  formatDate,
  showToast,
  statusBadge,
} from "./format.js";

const destroyMyContractViewer = () => {
  const viewer = state.contractViewer;

  if (viewer.editor?.destroyEditor) {
    try {
      viewer.editor.destroyEditor();
    } catch {}
  }

  if (viewer.objectUrl) {
    window.URL.revokeObjectURL(viewer.objectUrl);
  }

  state.contractViewer = {
    contract: null,
    type: null,
    objectUrl: null,
    editor: null,
    scriptUrl: "",
    loading: false,
    error: "",
  };
};

const buildContractInfoSummaryHtml = (contract) => {
  if (!contract) return "";
  const typeLabel =
    CONTRACT_TYPE_LABELS[String(contract.contract_type || "").trim().toUpperCase()] ||
    contract.contract_type ||
    "—";
  const statusKey =
    contract.approval_status === "SIGNED" ? "SIGNED" : contract.status;
  const signedDate = formatDate(contract.official?.signed_at || contract.signed_at);
  const periodText = `${formatDate(contract.start_date)} → ${contract.end_date ? formatDate(contract.end_date) : "Không xác định thời hạn"}`;
  return `
    <div class="mb-3 rounded-lg border border-surface-variant bg-surface-container-low p-3 text-xs">
      <div class="flex flex-wrap items-center justify-between gap-2 pb-2 mb-2 border-b border-surface-variant/70">
        <div class="flex flex-wrap items-center gap-2">
          <span class="font-bold text-on-surface">Thông tin chi tiết hợp đồng</span>
          ${statusBadge(CONTRACT_STATUS, statusKey)}
        </div>
        <div class="flex flex-wrap items-center gap-1.5">
          <button type="button" data-viewer-download-format="pdf" class="h-7 px-2.5 rounded bg-primary text-on-primary font-semibold inline-flex items-center gap-1 hover:opacity-90">
            <span class="material-symbols-outlined text-[15px]">picture_as_pdf</span>Tải PDF
          </button>
          <button type="button" data-viewer-download-format="docx" class="h-7 px-2.5 rounded border border-primary/40 bg-primary/5 text-primary font-semibold inline-flex items-center gap-1 hover:bg-primary/10">
            <span class="material-symbols-outlined text-[15px]">description</span>Tải Word
          </button>
        </div>
      </div>
      <div class="grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-2 text-on-surface-variant">
        <div><div>Mã hợp đồng</div><div class="font-mono font-bold text-on-surface mt-0.5">${escapeHtml(contract.contract_code || "—")}</div></div>
        <div><div>Loại hợp đồng</div><div class="font-semibold text-on-surface mt-0.5">${escapeHtml(typeLabel)}</div></div>
        <div><div>Thời hạn hợp đồng</div><div class="font-semibold text-on-surface mt-0.5">${escapeHtml(periodText)}</div></div>
        <div><div>Ngày ký / Hiệu lực</div><div class="font-semibold text-on-surface mt-0.5">${escapeHtml(signedDate !== "—" ? signedDate : formatDate(contract.effective_date || contract.start_date))}</div></div>
        <div><div>Lương ký HĐ</div><div class="font-bold text-primary mt-0.5">${escapeHtml(formatCurrency(contract.signed_salary))}</div></div>
        <div><div>Lương đóng BHXH</div><div class="font-semibold text-on-surface mt-0.5">${escapeHtml(formatCurrency(contract.insurance_salary))}</div></div>
        <div class="col-span-2"><div>Ghi chú</div><div class="text-on-surface mt-0.5">${escapeHtml(contract.note || "—")}</div></div>
      </div>
    </div>
  `;
};

const bindViewerDownloadButtons = (body, contract) => {
  if (!body || !contract) return;
  body.querySelectorAll("[data-viewer-download-format]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const fmt = btn.getAttribute("data-viewer-download-format") || "pdf";
      void downloadMyContractFile(contract.id, fmt, btn);
    });
  });
};

const renderMyContractViewer = () => {
  const viewer = state.contractViewer;
  const title = document.getElementById("myContractViewerTitle");
  const subtitle = document.getElementById("myContractViewerSubtitle");
  const body = document.getElementById("myContractViewerBody");
  const downloadButton = document.getElementById("btnDownloadMyContract");
  if (!title || !subtitle || !body) return;

  const contract = viewer.contract;
  title.textContent = contract
    ? `Hợp đồng ${contract.contract_code}`
    : "Xem hợp đồng";
  subtitle.textContent = contract
    ? `${contract.contract_type || "—"} • ${contract.official?.file_name || "Bản hợp đồng chi tiết"} • ${contract.official?.signed_at || contract.signed_at ? `Ký ngày ${formatDate(contract.official?.signed_at || contract.signed_at)}` : `Hiệu lực ${formatDate(contract.effective_date || contract.start_date)}`}`
    : "—";
  if (downloadButton) downloadButton.disabled = !contract;

  const infoSummaryHtml = buildContractInfoSummaryHtml(contract);

  if (viewer.loading) {
    body.innerHTML = `${infoSummaryHtml}<div class="flex h-full min-h-[320px] items-center justify-center gap-2 text-on-surface-variant font-body-sm text-body-sm"><span class="material-symbols-outlined animate-spin text-[20px]">progress_activity</span>Đang tải trình xem tài liệu...</div>`;
    bindViewerDownloadButtons(body, contract);
    return;
  }

  if (viewer.error) {
    body.innerHTML = `${infoSummaryHtml}<div class="flex h-full min-h-[320px] flex-col items-center justify-center gap-2 p-space-md text-center"><span class="material-symbols-outlined text-[30px] text-outline">error</span><p class="font-body-sm text-body-sm text-error">${escapeHtml(viewer.error)}</p><button class="h-9 px-space-md rounded bg-primary text-on-primary font-label-md text-label-md" type="button" data-retry-my-contract-view>Thử lại</button></div>`;
    bindViewerDownloadButtons(body, contract);
    return;
  }

  if (viewer.type === "pdf" || viewer.type === "html") {
    body.innerHTML = `${infoSummaryHtml}<iframe class="w-full h-[64vh] min-h-[440px] border border-surface-variant rounded bg-white" title="Xem hợp đồng" src="${escapeHtml(viewer.objectUrl || "")}"></iframe>`;
    bindViewerDownloadButtons(body, contract);
    return;
  }

  body.innerHTML = `${infoSummaryHtml}<div id="myContractOnlyOfficeViewer" class="w-full h-full min-h-[420px]"></div>`;
  bindViewerDownloadButtons(body, contract);
};

let myContractOnlyOfficeScriptPromise = null;
let myContractOnlyOfficeScriptUrl = "";

const loadOnlyOfficeScriptForMyContract = (url) => {
  if (!url) {
    return Promise.reject(new Error("ONLYOFFICE chưa được cấu hình"));
  }
  if (window.DocsAPI?.DocEditor) {
    return Promise.resolve();
  }
  if (
    myContractOnlyOfficeScriptPromise &&
    myContractOnlyOfficeScriptUrl === url
  ) {
    return myContractOnlyOfficeScriptPromise;
  }

  document
    .querySelectorAll("script[data-onlyoffice-api='true']")
    .forEach((element) => element.remove());
  myContractOnlyOfficeScriptUrl = url;
  const pending = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = url;
    script.async = true;
    script.dataset.onlyofficeApi = "true";
    let settled = false;
    const finish = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (error) {
        script.remove();
        reject(error);
        return;
      }
      if (!window.DocsAPI?.DocEditor) {
        script.remove();
        reject(new Error("ONLYOFFICE tải xong nhưng DocsAPI chưa sẵn sàng"));
        return;
      }
      resolve();
    };
    const timeout = setTimeout(() => {
      finish(
        new Error(
          "Không thể tải ONLYOFFICE. Kiểm tra Document Server đang chạy và địa chỉ ONLYOFFICE_PUBLIC_URL.",
        ),
      );
    }, 15000);

    script.onload = () => finish();
    script.onerror = () =>
      finish(
        new Error(
          "Không thể tải ONLYOFFICE. Kiểm tra Document Server đang chạy và địa chỉ ONLYOFFICE_PUBLIC_URL.",
        ),
      );
    document.head.appendChild(script);
  }).finally(() => {
    if (myContractOnlyOfficeScriptPromise === pending) {
      myContractOnlyOfficeScriptPromise = null;
    }
  });
  myContractOnlyOfficeScriptPromise = pending;
  return pending;
};

const initMyContractOnlyOffice = async (config) => {
  const container = document.getElementById("myContractOnlyOfficeViewer");
  if (!container) return;

  await loadOnlyOfficeScriptForMyContract(state.contractViewer.scriptUrl);
  if (!window.DocsAPI?.DocEditor) {
    throw new Error("ONLYOFFICE chưa sẵn sàng");
  }

  state.contractViewer.editor = new window.DocsAPI.DocEditor(
    container.id,
    config,
  );
};

const showMyContractModal = () => {
  const modal = document.getElementById("modal-my-contract-view");
  if (!modal) return;
  modal.classList.remove("hidden");
  modal.classList.add("flex");
};

const hideMyContractModal = () => {
  const modal = document.getElementById("modal-my-contract-view");
  if (!modal) return;
  modal.classList.add("hidden");
  modal.classList.remove("flex");
};

const loadGeneratedPreviewIntoViewer = async (contract, viewer) => {
  let response;
  let type = "pdf";
  try {
    response = await api.get(`/contracts/${contract.id}/export`, {
      params: { format: "pdf", disposition: "inline", _: Date.now() },
      responseType: "blob",
    });
  } catch (pdfError) {
    if (pdfError?.response?.status === 503) {
      response = await api.get(`/contracts/${contract.id}/export`, {
        params: { format: "html", disposition: "inline", _: Date.now() },
        responseType: "blob",
      });
      type = "html";
    } else {
      throw pdfError;
    }
  }
  if (state.contractViewer !== viewer) return;
  const contentType =
    response.headers?.["content-type"] ||
    (type === "html" ? "text/html; charset=utf-8" : "application/pdf");
  viewer.type = type;
  viewer.objectUrl = window.URL.createObjectURL(
    new Blob([response.data], { type: contentType }),
  );
  viewer.loading = false;
  renderMyContractViewer();
};

export const openMyContractViewer = async (contractId) => {
  const contract = state.myContracts.find(
    (item) => Number(item.id) === Number(contractId),
  );
  if (!contract) {
    showToast("Không tìm thấy hợp đồng trong phạm vi của bạn", "error");
    return;
  }

  destroyMyContractViewer();
  state.contractViewer = {
    contract,
    type: null,
    objectUrl: null,
    editor: null,
    scriptUrl: "",
    loading: true,
    error: "",
  };
  const viewer = state.contractViewer;
  const official = contract.official || {};
  const hasOfficialFile = Boolean(official.file_name);
  const isPdf =
    /\.pdf$/i.test(official.file_name || "") ||
    official.mime_type === "application/pdf";

  showMyContractModal();
  renderMyContractViewer();

  try {
    if (!hasOfficialFile) {
      await loadGeneratedPreviewIntoViewer(contract, viewer);
      return;
    }

    if (isPdf) {
      try {
        const response = await api.get(
          `/contracts/mine/${contract.id}/official-file`,
          { responseType: "blob", params: { _: Date.now() } },
        );
        if (state.contractViewer !== viewer) return;

        viewer.type = "pdf";
        viewer.objectUrl = window.URL.createObjectURL(
          new Blob([response.data], {
            type: response.headers?.["content-type"] || "application/pdf",
          }),
        );
        viewer.loading = false;
        renderMyContractViewer();
        return;
      } catch {
        await loadGeneratedPreviewIntoViewer(contract, viewer);
        return;
      }
    }

    try {
      const response = await api.get(
        `/contracts/mine/${contract.id}/editor-config`,
      );
      if (state.contractViewer !== viewer) return;

      const payload = response.data || {};
      viewer.type = "docx";
      viewer.scriptUrl = payload.editorScriptUrl || "";
      viewer.loading = false;
      renderMyContractViewer();
      await initMyContractOnlyOffice(payload.config);
    } catch {
      await loadGeneratedPreviewIntoViewer(contract, viewer);
    }
  } catch (error) {
    if (state.contractViewer !== viewer) return;
    viewer.loading = false;
    viewer.error =
      error.response?.data?.message ||
      error.message ||
      "Không thể mở trình xem tài liệu";
    renderMyContractViewer();
  }
};

export const closeMyContractViewer = () => {
  destroyMyContractViewer();
  hideMyContractModal();
};

const extractFileName = (headers, fallback) => {
  const disposition = String(headers?.["content-disposition"] || "");
  const utf8Match = disposition.match(/filename\*=UTF-8''([^;]+)/i);
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1].trim());
    } catch {
      // fallback below
    }
  }
  const plainMatch = disposition.match(/filename="?([^";]+)"?/i);
  return plainMatch?.[1]?.trim() || fallback;
};

export const downloadMyContractFile = async (
  contractId,
  format = "",
  button = null,
) => {
  const contract =
    state.myContracts.find((item) => Number(item.id) === Number(contractId)) ||
    state.contractViewer.contract;
  if (!contract) return;

  const normalizedFormat = String(format || "").trim().toLowerCase();
  const useOfficial =
    !normalizedFormat && Boolean(contract.official?.file_name);
  const originalHtml = button ? button.innerHTML : "";
  if (button) {
    button.disabled = true;
    button.textContent = "Đang tải...";
  }

  try {
    let response;
    let fallbackName;

    if (useOfficial) {
      try {
        response = await api.get(
          `/contracts/mine/${contract.id}/official-file/download`,
          { responseType: "blob", params: { _: Date.now() } },
        );
        fallbackName =
          contract.official?.file_name ||
          `Hop-dong-${contract.contract_code || contract.id}.pdf`;
      } catch {
        response = await api.get(`/contracts/${contract.id}/export`, {
          responseType: "blob",
          params: { format: "pdf", _: Date.now() },
        });
        fallbackName = `Hop-dong-${contract.contract_code || contract.id}.pdf`;
      }
    } else {
      const targetFormat = ["docx", "pdf"].includes(normalizedFormat)
        ? normalizedFormat
        : "pdf";
      response = await api.get(`/contracts/${contract.id}/export`, {
        responseType: "blob",
        params: { format: targetFormat, _: Date.now() },
      });
      fallbackName = `Hop-dong-${contract.contract_code || contract.id}.${targetFormat}`;
    }

    const fileName = extractFileName(response.headers, fallbackName);
    const url = window.URL.createObjectURL(new Blob([response.data]));
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => window.URL.revokeObjectURL(url), 1500);
  } catch (error) {
    let message =
      error.response?.data?.message || "Không thể tải file hợp đồng";
    if (error.response?.data instanceof Blob) {
      try {
        const parsed = JSON.parse(await error.response.data.text());
        if (parsed?.message) message = parsed.message;
      } catch {
        // ignore parse error
      }
    }
    showToast(message, "error");
  } finally {
    if (button) {
      button.disabled = false;
      button.innerHTML = originalHtml;
    }
  }
};
