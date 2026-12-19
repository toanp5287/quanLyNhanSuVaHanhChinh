import {
  fetchSavedUserSignature,
  saveUserSignatureTemplate,
} from "../components/contract-sign-widget.js";
import { esc } from "./format.js";

const drawDataUrlOnCanvas = (canvas, dataUrl) =>
  new Promise((resolve) => {
    if (!canvas || !dataUrl) return resolve(false);
    const ctx = canvas.getContext("2d");
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(240, Math.round(rect.width || canvas.width || 420));
    const h = Math.max(120, Math.round(rect.height || canvas.height || 150));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const img = new Image();
    img.onload = () => {
      const pad = 10;
      const maxW = Math.max(1, w - pad * 2);
      const maxH = Math.max(1, h - pad * 2);
      const ratio = Math.min(maxW / img.width, maxH / img.height, 1);
      const drawW = img.width * ratio;
      const drawH = img.height * ratio;
      const dx = (w - drawW) / 2;
      const dy = (h - drawH) / 2;
      ctx.drawImage(img, dx, dy, drawW, drawH);
      resolve(true);
    };
    img.onerror = () => resolve(false);
    img.src = dataUrl;
  });

const setupCanvasController = (root) => {
  const canvas = root.querySelector("[data-dir-sig-canvas]");
  const badge = root.querySelector("[data-dir-sig-badge]");
  const useSavedBtn = root.querySelector("[data-dir-sig-use-saved]");
  const clearBtn = root.querySelector("[data-dir-sig-clear]");
  const saveCheck = root.querySelector("[data-dir-sig-save-tpl]");
  const saveWrap = root.querySelector("[data-dir-sig-save-wrap]");

  const state = {
    drawing: false,
    hasInk: false,
    savedPng: "",
    usingSaved: false,
    dpr: Math.min(window.devicePixelRatio || 1, 2),
  };

  const resetCanvasSize = () => {
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(240, Math.round(rect.width || 420));
    const h = Math.max(120, Math.round(rect.height || 150));
    state.dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(w * state.dpr);
    canvas.height = Math.round(h * state.dpr);
    const ctx = canvas.getContext("2d");
    ctx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.lineWidth = 2.4;
    ctx.strokeStyle = "#0f172a";
  };

  const updateBadge = () => {
    if (useSavedBtn) {
      useSavedBtn.classList.toggle("hidden", !state.savedPng);
    }
    if (saveWrap) {
      saveWrap.classList.toggle("hidden", state.usingSaved);
    }
    if (!badge) return;
    if (state.usingSaved && state.savedPng) {
      badge.textContent = "Đang dùng chữ ký mẫu đã lưu";
      badge.className = "text-xs font-medium text-emerald-700";
    } else if (state.hasInk) {
      badge.textContent = "Đã ký tay trực tiếp";
      badge.className = "text-xs font-medium text-primary";
    } else {
      badge.textContent = "Chưa có chữ ký (vui lòng ký vào khung bên dưới)";
      badge.className = "text-xs text-on-surface-variant";
    }
  };

  const clear = () => {
    if (!canvas) return;
    resetCanvasSize();
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    state.hasInk = false;
    state.usingSaved = false;
    updateBadge();
  };

  const applySaved = async () => {
    if (!state.savedPng || !canvas) return false;
    const ok = await drawDataUrlOnCanvas(canvas, state.savedPng);
    if (ok) {
      state.hasInk = true;
      state.usingSaved = true;
      updateBadge();
    }
    return ok;
  };

  const pointOf = (event) => {
    const rect = canvas.getBoundingClientRect();
    return {
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
    };
  };

  if (canvas) {
    resetCanvasSize();
    canvas.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      if (state.usingSaved) {
        clear();
      }
      const ctx = canvas.getContext("2d");
      ctx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = "#0f172a";
      const pt = pointOf(event);
      ctx.beginPath();
      ctx.moveTo(pt.x, pt.y);
      state.drawing = true;
      state.hasInk = true;
      state.usingSaved = false;
      canvas.setPointerCapture?.(event.pointerId);
      updateBadge();
    });
    canvas.addEventListener("pointermove", (event) => {
      if (!state.drawing) return;
      event.preventDefault();
      const ctx = canvas.getContext("2d");
      const pt = pointOf(event);
      ctx.lineTo(pt.x, pt.y);
      ctx.stroke();
    });
    const stop = (event) => {
      if (!state.drawing) return;
      state.drawing = false;
      try {
        canvas.releasePointerCapture?.(event.pointerId);
      } catch {
        // ignore
      }
    };
    canvas.addEventListener("pointerup", stop);
    canvas.addEventListener("pointercancel", stop);
    canvas.addEventListener("pointerleave", stop);
  }

  clearBtn?.addEventListener("click", clear);
  useSavedBtn?.addEventListener("click", () => {
    void applySaved();
  });

  const loadSaved = async () => {
    if (badge) badge.textContent = "Đang kiểm tra chữ ký mẫu...";
    const saved = await fetchSavedUserSignature().catch(() => "");
    state.savedPng = saved || "";
    if (saved) {
      await applySaved();
    } else {
      updateBadge();
    }
  };

  const getSignatureData = () => {
    if (state.usingSaved && state.savedPng) return state.savedPng;
    if (!canvas || !state.hasInk) return "";
    return canvas.toDataURL("image/png");
  };

  const maybeSaveTemplate = async () => {
    if (saveCheck?.checked && !state.usingSaved) {
      const data = getSignatureData();
      if (data) await saveUserSignatureTemplate(data).catch(() => {});
    }
  };

  return {
    clear,
    loadSaved,
    getSignatureData,
    maybeSaveTemplate,
    resetCanvasSize,
  };
};

const padMarkup = (signerLabel = "Chữ ký điện tử Giám đốc") => `
  <div class="rounded-lg border border-surface-variant bg-surface-container-low p-3">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div>
        <div class="font-label-md text-label-md text-on-surface">${esc(signerLabel)} <span class="text-error">*</span></div>
        <div data-dir-sig-badge class="text-xs text-on-surface-variant">Vui lòng ký vào khung bên dưới</div>
      </div>
      <div class="flex flex-wrap gap-2">
        <button type="button" data-dir-sig-use-saved class="hidden h-8 px-2.5 rounded border border-primary text-primary text-xs font-medium hover:bg-primary/5">Dùng chữ ký mẫu</button>
        <button type="button" data-dir-sig-clear class="h-8 px-2.5 rounded border border-surface-variant bg-surface-container-lowest text-xs hover:bg-surface-container">Xóa / Ký lại</button>
      </div>
    </div>
    <div class="mt-2 rounded border border-dashed border-surface-variant bg-white overflow-hidden">
      <canvas data-dir-sig-canvas class="block w-full h-36 touch-none cursor-crosshair" style="touch-action: none;"></canvas>
    </div>
    <label data-dir-sig-save-wrap class="mt-2 inline-flex items-center gap-2 text-xs text-on-surface-variant cursor-pointer">
      <input type="checkbox" data-dir-sig-save-tpl class="rounded border-surface-variant">
      <span>Lưu chữ ký này làm chữ ký mẫu cho các lần ký sau</span>
    </label>
  </div>`;

export const mountInlineSignaturePad = (container, signerLabel) => {
  if (!container) return null;
  container.innerHTML = padMarkup(signerLabel);
  const ctrl = setupCanvasController(container);
  void ctrl.loadSaved();
  return ctrl;
};

const MODAL_ID = "crDirectorSignModal";

export const openDirectorSignModal = ({
  title = "Giám đốc duyệt & ký chốt",
  subtitle = "Vui lòng kiểm tra thông tin và ký chữ ký điện tử để hoàn tất phê duyệt.",
  badgeText = "Ký điện tử phê duyệt",
  signerLabel = "Chữ ký điện tử Giám đốc",
  summaryRows = [],
  confirmLabel = "Xác nhận duyệt & ký",
  checkboxLabel = "Tôi xác nhận đã kiểm tra đầy đủ nội dung và đồng ý duyệt & ký chính thức.",
} = {}) =>
  new Promise((resolve) => {
    document.getElementById(MODAL_ID)?.remove();
    const overlay = document.createElement("div");
    overlay.id = MODAL_ID;
    overlay.className =
      "fixed inset-0 z-[260] flex items-center justify-center bg-black/50 backdrop-blur-sm p-3 sm:p-4";
    overlay.style.zIndex = "260";

    const summaryHtml = summaryRows.length
      ? `<div class="mt-3 rounded-lg bg-surface-container-low px-3 py-2.5 grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5 text-sm">
          ${summaryRows
            .map(
              ([label, value]) =>
                `<div><span class="text-xs text-on-surface-variant">${esc(label)}:</span> <strong class="text-on-surface">${esc(value || "-")}</strong></div>`,
            )
            .join("")}
        </div>`
      : "";

    overlay.innerHTML = `
      <div class="w-full max-w-xl rounded-lg bg-surface-container-lowest shadow-2xl p-5 max-h-[calc(100vh-2rem)] overflow-y-auto">
        <div class="flex items-start justify-between gap-3 border-b border-surface-variant pb-3">
          <div>
            <div class="text-xs font-bold uppercase tracking-wide text-primary">${esc(badgeText)}</div>
            <h3 class="mt-0.5 text-lg font-bold text-on-surface">${esc(title)}</h3>
            <p class="mt-0.5 text-xs text-on-surface-variant">${esc(subtitle)}</p>
          </div>
          <button type="button" data-dir-modal-close class="h-8 w-8 rounded hover:bg-surface-container-high text-on-surface-variant" aria-label="Đóng">✕</button>
        </div>
        ${summaryHtml}
        <div class="mt-3" data-dir-modal-pad>
          ${padMarkup(signerLabel)}
        </div>
        <label class="mt-3 flex items-start gap-2 text-sm text-on-surface cursor-pointer">
          <input type="checkbox" data-dir-modal-confirm-check class="mt-1 rounded border-surface-variant">
          <span>${esc(checkboxLabel)}</span>
        </label>
        <div data-dir-modal-error class="hidden mt-2 text-sm font-medium text-error"></div>
        <div class="mt-4 flex justify-end gap-2 border-t border-surface-variant pt-3">
          <button type="button" data-dir-modal-close class="h-9 px-4 rounded border border-surface-variant text-sm">Hủy</button>
          <button type="button" data-dir-modal-submit class="h-9 px-4 rounded bg-emerald-700 text-white text-sm font-medium hover:bg-emerald-800">${esc(confirmLabel)}</button>
        </div>
      </div>`;

    document.body.appendChild(overlay);
    const padHost = overlay.querySelector("[data-dir-modal-pad]");
    const ctrl = setupCanvasController(padHost);
    requestAnimationFrame(() => {
      ctrl.resetCanvasSize();
      void ctrl.loadSaved();
    });

    const errorEl = overlay.querySelector("[data-dir-modal-error]");
    const confirmCheck = overlay.querySelector("[data-dir-modal-confirm-check]");
    const submitBtn = overlay.querySelector("[data-dir-modal-submit]");

    const showErr = (msg) => {
      if (!errorEl) return;
      errorEl.textContent = msg || "";
      errorEl.classList.toggle("hidden", !msg);
    };

    const cleanup = (result) => {
      document.removeEventListener("keydown", onKeyDown);
      overlay.remove();
      resolve(result);
    };

    const onKeyDown = (event) => {
      if (event.key === "Escape") cleanup(null);
    };
    document.addEventListener("keydown", onKeyDown);

    overlay.addEventListener("click", (event) => {
      if (event.target === overlay || event.target.closest("[data-dir-modal-close]")) {
        cleanup(null);
      }
    });

    submitBtn?.addEventListener("click", async () => {
      const signatureData = ctrl.getSignatureData();
      if (!signatureData) {
        showErr("Vui lòng ký chữ ký điện tử vào khung trước khi xác nhận.");
        return;
      }
      if (!confirmCheck?.checked) {
        showErr("Vui lòng tích chọn xác nhận nội dung trước khi ký.");
        return;
      }
      showErr("");
      submitBtn.disabled = true;
      await ctrl.maybeSaveTemplate();
      cleanup({ signatureData });
    });
  });
