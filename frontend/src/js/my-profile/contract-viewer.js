import api from "../../services/api.js";
import { state } from "./constants.js";
import { escapeHtml, formatDate, showToast } from "./format.js";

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

  if (viewer.loading) {
    body.innerHTML = `<div class="flex h-full min-h-[320px] items-center justify-center gap-2 text-on-surface-variant font-body-sm text-body-sm"><span class="material-symbols-outlined animate-spin text-[20px]">progress_activity</span>Đang tải trình xem tài liệu...</div>`;
    return;
  }

  if (viewer.error) {
    body.innerHTML = `<div class="flex h-full min-h-[320px] flex-col items-center justify-center gap-2 p-space-md text-center"><span class="material-symbols-outlined text-[30px] text-outline">error</span><p class="font-body-sm text-body-sm text-error">${escapeHtml(viewer.error)}</p><button class="h-9 px-space-md rounded bg-primary text-on-primary font-label-md text-label-md" type="button" data-retry-my-contract-view>Thử lại</button></div>`;
    return;
  }

  if (viewer.type === "pdf" || viewer.type === "html") {
    body.innerHTML = `<iframe class="w-full h-[68vh] min-h-[460px] border-0 rounded" title="Xem hợp đồng" src="${escapeHtml(viewer.objectUrl || "")}"></iframe>`;
    return;
  }

  body.innerHTML = `<div id="myContractOnlyOfficeViewer" class="w-full h-full min-h-[420px]"></div>`;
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
