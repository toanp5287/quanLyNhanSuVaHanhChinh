import api from "../services/api.js";

const OVERLAY_ID = "contractGeneratedPreviewModal";

let previewState = {
  contractId: null,
  contractCode: "",
  title: "",
  subtitle: "",
  objectUrl: null,
  loading: false,
  error: "",
  seq: 0,
  customFetch: null,
};

const esc = (value) =>
  String(value ?? "").replace(/[&<>"']/g, (ch) => {
    const map = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return map[ch];
  });

const parseBlobErrorMessage = async (error, fallback) => {
  const data = error?.response?.data;
  if (data instanceof Blob) {
    try {
      const parsed = JSON.parse(await data.text());
      if (parsed?.message) return parsed.message;
    } catch {
      // ignore
    }
  }
  return error?.response?.data?.message || error?.message || fallback;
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

const revokePreviewUrl = () => {
  if (previewState.objectUrl) {
    window.URL.revokeObjectURL(previewState.objectUrl);
    previewState.objectUrl = null;
  }
};

const onKeydown = (event) => {
  if (event.key !== "Escape") return;
  if (!document.getElementById(OVERLAY_ID)) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  closeContractPreviewModal();
};

export const closeContractPreviewModal = () => {
  previewState.seq += 1;
  revokePreviewUrl();
  document.removeEventListener("keydown", onKeydown, true);
  document.getElementById(OVERLAY_ID)?.remove();
};

const downloadExportFromPreview = async (format, button) => {
  if (!previewState.contractId) return;
  const normalizedFormat = String(format || "docx").toLowerCase();
  const originalHtml = button ? button.innerHTML : "";
  if (button) {
    button.disabled = true;
    button.textContent = "Đang tải...";
  }
  try {
    const response = await api.get(
      `/contracts/${previewState.contractId}/export`,
      {
        params: { format: normalizedFormat, _: Date.now() },
        responseType: "blob",
      },
    );
    const fallbackName = `Hop-dong-${previewState.contractCode || previewState.contractId}.${normalizedFormat}`;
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
    const message = await parseBlobErrorMessage(
      error,
      "Không thể tải file hợp đồng này.",
    );
    window.showToast?.(message, "error");
  } finally {
    if (button) {
      button.disabled = false;
      button.innerHTML = originalHtml;
    }
  }
};

const ensureOverlay = () => {
  let overlay = document.getElementById(OVERLAY_ID);
  if (overlay) return overlay;

  overlay = document.createElement("div");
  overlay.id = OVERLAY_ID;
  overlay.className =
    "fixed inset-0 z-[260] flex items-center justify-center bg-black/55 backdrop-blur-sm p-2 sm:p-4";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-label", "Xem hợp đồng");

  document.body.appendChild(overlay);
  document.addEventListener("keydown", onKeydown, true);

  overlay.addEventListener("click", (event) => {
    if (event.target === overlay || event.target.closest("[data-cp-close]")) {
      event.preventDefault();
      event.stopPropagation();
      closeContractPreviewModal();
      return;
    }
    if (event.target.closest("[data-cp-retry]")) {
      void loadPreviewContent();
      return;
    }
    const exportBtn = event.target.closest("[data-cp-export]");
    if (exportBtn) {
      const format = exportBtn.getAttribute("data-cp-export") || "docx";
      void downloadExportFromPreview(format, exportBtn);
    }
  });

  return overlay;
};

const render = () => {
  const overlay = ensureOverlay();
  const title =
    previewState.title ||
    (previewState.contractCode
      ? `Hợp đồng ${previewState.contractCode}`
      : "Xem hợp đồng");
  const subtitle =
    previewState.subtitle || "Bản hợp đồng chi tiết từ hồ sơ nhân viên";

  let bodyHtml;
  if (previewState.loading) {
    bodyHtml = `
      <div class="flex h-[68vh] min-h-[420px] items-center justify-center gap-2 text-on-surface-variant text-sm">
        <span class="material-symbols-outlined animate-spin text-[22px]">progress_activity</span>
        <span>Đang tải trình xem hợp đồng...</span>
      </div>`;
  } else if (previewState.error) {
    bodyHtml = `
      <div class="flex h-[68vh] min-h-[420px] flex-col items-center justify-center gap-3 p-6 text-center">
        <span class="material-symbols-outlined text-[34px] text-outline">error</span>
        <p class="text-sm text-error">${esc(previewState.error)}</p>
        <button type="button" data-cp-retry class="h-9 px-4 rounded bg-primary text-on-primary text-sm font-medium">Thử lại</button>
      </div>`;
  } else {
    bodyHtml = `<iframe class="w-full h-[70vh] min-h-[460px] border-0 rounded bg-white" title="${esc(title)}" src="${esc(previewState.objectUrl || "")}"></iframe>`;
  }

  overlay.innerHTML = `
    <div class="w-full max-w-5xl rounded-xl bg-surface-container-lowest shadow-2xl flex flex-col max-h-[92vh] overflow-hidden">
      <div class="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-surface-variant shrink-0">
        <div class="min-w-0">
          <h3 class="truncate text-base font-bold text-on-surface">${esc(title)}</h3>
          <p class="truncate text-xs text-on-surface-variant mt-0.5">${esc(subtitle)}</p>
        </div>
        <button type="button" data-cp-close class="w-9 h-9 rounded-full hover:bg-surface-container-high text-on-surface-variant flex items-center justify-center shrink-0" title="Đóng">
          <span class="material-symbols-outlined text-[20px]">close</span>
        </button>
      </div>
      <div class="flex-1 min-h-0 p-3 bg-surface-container-low/60 overflow-hidden">
        ${bodyHtml}
      </div>
      <div class="flex flex-wrap items-center justify-end gap-2 px-5 py-3 border-t border-surface-variant shrink-0 bg-surface-container-lowest">
        <button type="button" data-cp-close class="h-9 px-4 rounded border border-surface-variant text-on-surface hover:bg-surface-container-low text-xs font-semibold">Đóng</button>
        ${
          previewState.contractId
            ? `
              <button type="button" data-cp-export="docx" class="h-9 px-3.5 rounded border border-primary/30 bg-primary/5 text-primary hover:bg-primary/10 text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50">
                <span class="material-symbols-outlined text-[16px]">description</span>
                <span>Tải Word (.docx)</span>
              </button>
              <button type="button" data-cp-export="pdf" class="h-9 px-3.5 rounded bg-primary text-on-primary hover:opacity-90 text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50">
                <span class="material-symbols-outlined text-[16px]">picture_as_pdf</span>
                <span>Tải PDF</span>
              </button>`
            : ""
        }
      </div>
    </div>`;
};

const loadPreviewContent = async () => {
  const seq = ++previewState.seq;
  revokePreviewUrl();
  previewState.loading = true;
  previewState.error = "";
  render();

  try {
    let response;
    if (typeof previewState.customFetch === "function") {
      response = await previewState.customFetch();
    } else {
      try {
        response = await api.get(
          `/contracts/${previewState.contractId}/export`,
          {
            params: { format: "pdf", disposition: "inline", _: Date.now() },
            responseType: "blob",
          },
        );
      } catch (pdfError) {
        if (pdfError?.response?.status === 503) {
          response = await api.get(
            `/contracts/${previewState.contractId}/export`,
            {
              params: { format: "html", disposition: "inline", _: Date.now() },
              responseType: "blob",
            },
          );
        } else {
          throw pdfError;
        }
      }
    }

    if (seq !== previewState.seq) return;
    const contentType =
      response.headers?.["content-type"] ||
      response.data?.type ||
      "application/pdf";
    previewState.objectUrl = window.URL.createObjectURL(
      new Blob([response.data], { type: contentType }),
    );
    previewState.loading = false;
    render();
  } catch (error) {
    if (seq !== previewState.seq) return;
    previewState.loading = false;
    previewState.error = await parseBlobErrorMessage(
      error,
      "Không thể mở xem tệp hợp đồng này.",
    );
    render();
  }
};

export const openContractPreviewModal = async ({
  contractId,
  contractCode = "",
  title = "",
  subtitle = "",
  customFetch = null,
} = {}) => {
  previewState = {
    contractId: contractId ? Number(contractId) : null,
    contractCode: String(contractCode || "").trim(),
    title: String(title || "").trim(),
    subtitle: String(subtitle || "").trim(),
    objectUrl: null,
    loading: true,
    error: "",
    seq: previewState.seq,
    customFetch,
  };
  await loadPreviewContent();
};
