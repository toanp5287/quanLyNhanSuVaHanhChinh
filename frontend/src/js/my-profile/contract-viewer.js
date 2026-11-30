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
    ? `${contract.contract_type || "—"} • ${contract.official?.file_name || "—"} • Ký ngày ${formatDate(contract.official?.signed_at)}`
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

  if (viewer.type === "pdf") {
    body.innerHTML = `<iframe class="w-full h-full min-h-[420px] border-0" title="Xem hợp đồng chính thức" src="${escapeHtml(viewer.objectUrl || "")}"></iframe>`;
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
  const isPdf =
    /\.pdf$/i.test(official.file_name || "") ||
    official.mime_type === "application/pdf";

  showMyContractModal();
  renderMyContractViewer();

  try {
    if (isPdf) {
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
    }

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

export const downloadMyContractFile = async (contractId) => {
  const contract =
    state.contractViewer.contract ||
    state.myContracts.find((item) => Number(item.id) === Number(contractId));
  if (!contract) return;

  try {
    const response = await api.get(
      `/contracts/mine/${contract.id}/official-file/download`,
      { responseType: "blob", params: { _: Date.now() } },
    );
    const url = window.URL.createObjectURL(new Blob([response.data]));
    const link = document.createElement("a");
    link.href = url;
    link.download = contract.official?.file_name || "hop-dong.pdf";
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.URL.revokeObjectURL(url);
  } catch (error) {
    showToast(
      error.response?.data?.message || "Không thể tải file hợp đồng",
      "error",
    );
  }
};
