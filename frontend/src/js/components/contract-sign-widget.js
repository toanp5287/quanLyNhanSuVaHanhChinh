import * as pdfjsLib from "pdfjs-dist";
import pdfjsWorker from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import api from "../../services/api.js";

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsWorker;

const SIGN_PREVIEW_MIN_WIDTH_PT = 60;
const SIGN_PREVIEW_MIN_HEIGHT_PT = 24;
const SIGN_PREVIEW_PAGE_GAP_PX = 18;
const clamp = (n, min, max) => Math.min(max, Math.max(min, n));

export const normalizeViSignText = (value) =>
  String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/gi, "d")
    .replace(/\s+/g, " ")
    .trim()
    .toUpperCase();

export const detectPartySignaturePlacement = async (pdf, party = "B") => {
  const isPartyB = String(party || "B").toUpperCase() === "B";
  const defaultW = 160;
  const defaultH = 68;
  const totalPages = pdf?.numPages || 1;
  let lastViewport = { width: 595.28, height: 841.89 };

  for (let pageNumber = totalPages; pageNumber >= 1; pageNumber -= 1) {
    const page = await pdf.getPage(pageNumber);
    const viewport = page.getViewport({ scale: 1 });
    if (pageNumber === totalPages) lastViewport = viewport;

    let textContent = null;
    try {
      textContent = await page.getTextContent();
    } catch {
      continue;
    }

    const items = (textContent?.items || [])
      .filter((item) => item && String(item.str || "").trim())
      .map((item) => {
        const tx = Array.isArray(item.transform) ? Number(item.transform[4] || 0) : 0;
        const ty = Array.isArray(item.transform) ? Number(item.transform[5] || 0) : 0;
        const fontH = Math.abs(Number(item.transform?.[3] || item.height || 12)) || 12;
        const width = Math.max(0, Number(item.width || 0));
        const topY = viewport.height - ty;
        return {
          str: String(item.str || ""),
          x: tx,
          right: tx + width,
          y: topY,
          height: fontH,
        };
      });

    if (!items.length) continue;

    const halfBoundary = viewport.width * 0.5;
    const lines = [];
    for (const item of items) {
      const col = item.x < halfBoundary ? "left" : "right";
      let line = lines.find((l) => l.col === col && Math.abs(l.y - item.y) <= 5);
      if (!line) {
        line = { col, y: item.y, height: item.height, items: [] };
        lines.push(line);
      }
      line.items.push(item);
      line.height = Math.max(line.height, item.height);
    }

    const parsedLines = lines
      .map((line) => {
        line.items.sort((a, b) => a.x - b.x);
        const rawText = line.items.map((i) => i.str).join(" ");
        const norm = normalizeViSignText(rawText);
        const minX = Math.min(...line.items.map((i) => i.x));
        const maxX = Math.max(...line.items.map((i) => i.right));
        return {
          col: line.col,
          y: line.y,
          height: line.height,
          minX,
          maxX,
          centerX: (minX + maxX) / 2,
          norm,
        };
      })
      .sort((a, b) => b.y - a.y);

    // Ưu tiên tìm đúng dòng placeholder "(Chờ phê duyệt / Ký xác nhận)" (Bên A) hoặc "(Chờ người lao động xác nhận)" (Bên B) để thay thế trực tiếp
    const placeholderMatch = parsedLines.find((line) => {
      if (isPartyB) {
        return (
          line.col === "right" &&
          (line.norm.includes("CHO NGUOI LAO DONG XAC NHAN") ||
            line.norm.includes("CHO KY XAC NHAN") ||
            line.norm.includes("CHO PHE DUYET"))
        );
      }
      return (
        line.col === "left" &&
        (line.norm.includes("CHO PHE DUYET") ||
          line.norm.includes("KY XAC NHAN"))
      );
    });

    if (placeholderMatch) {
      const lineWidth = Math.max(0, placeholderMatch.maxX - placeholderMatch.minX);
      const boxW = clamp(Math.max(defaultW, lineWidth + 24), defaultW, Math.max(defaultW, viewport.width * 0.44));
      const boxH = defaultH;
      const x = clamp(
        placeholderMatch.centerX - boxW / 2,
        16,
        Math.max(16, viewport.width - boxW - 16),
      );
      const y = clamp(
        placeholderMatch.y - placeholderMatch.height - 6,
        16,
        Math.max(16, viewport.height - boxH - 16),
      );
      return { page: pageNumber, x, y, width: boxW, height: boxH, found: true };
    }

    const primaryMatch = parsedLines.find((line) => {
      if (isPartyB) {
        return (
          line.col === "right" &&
          (line.norm.includes("DAI DIEN BEN B") ||
            line.norm.includes("NGUOI LAO DONG") ||
            /^BEN B\b/.test(line.norm))
        );
      }
      return (
        line.norm.includes("DAI DIEN BEN A") ||
        line.norm.includes("DAI DIEN NGUOI SU DUNG LAO DONG")
      );
    });

    const secondaryMatch =
      primaryMatch ||
      parsedLines.find((line) => {
        if (isPartyB) {
          if (line.col !== "right") return false;
          const looksLikePartyB =
            line.norm.includes("BEN B") ||
            line.norm.includes("NGUOI LAO DONG") ||
            line.norm.includes("NHAN VIEN") ||
            line.norm.includes("BEN NHAN KHOAN");
          if (!looksLikePartyB) return false;
          const hasLeftSibling = parsedLines.some(
            (other) =>
              other.col === "left" &&
              Math.abs(other.y - line.y) <= 18 &&
              (other.norm.includes("BEN A") || other.norm.includes("NGUOI SU DUNG")),
          );
          return hasLeftSibling || line.y > viewport.height * 0.45;
        }
        if (line.col !== "left") return false;
        const looksLikePartyA =
          /^BEN A\b/.test(line.norm) ||
          line.norm === "NGUOI SU DUNG LAO DONG" ||
          line.norm.includes("DAI DIEN CONG TY");
        if (!looksLikePartyA) return false;
        const hasRightSibling = parsedLines.some(
          (other) =>
            other.col === "right" &&
            Math.abs(other.y - line.y) <= 18 &&
            (other.norm.includes("BEN B") || other.norm.includes("NGUOI LAO DONG")),
        );
        return hasRightSibling || line.y > viewport.height * 0.45;
      });

    if (secondaryMatch) {
      const anchor = secondaryMatch;
      const subtitle = parsedLines.find(
        (line) =>
          line.col === anchor.col &&
          line.y > anchor.y + 4 &&
          line.y <= anchor.y + 36 &&
          (line.norm.includes("KY") || line.norm.includes("DONG DAU") || line.norm.includes("HO TEN")),
      );
      const targetTopY = subtitle ? subtitle.y + 8 : anchor.y + 20;
      const centerX = subtitle ? (anchor.centerX + subtitle.centerX) / 2 : anchor.centerX;
      const x = clamp(centerX - defaultW / 2, 16, Math.max(16, viewport.width - defaultW - 16));
      const y = clamp(targetTopY, 16, Math.max(16, viewport.height - defaultH - 16));
      return { page: pageNumber, x, y, width: defaultW, height: defaultH, found: true };
    }
  }

  const fallbackX = clamp(
    lastViewport.width * (isPartyB ? 0.74 : 0.25) - defaultW / 2,
    24,
    Math.max(24, lastViewport.width - defaultW - 16),
  );
  const fallbackY = clamp(
    lastViewport.height - defaultH - 120,
    48,
    Math.max(48, lastViewport.height - defaultH - 24),
  );
  return {
    page: totalPages,
    x: fallbackX,
    y: fallbackY,
    width: defaultW,
    height: defaultH,
    found: false,
  };
};

export const ensurePngSignatureDataUrl = (rawData) =>
  new Promise((resolve) => {
    const raw = String(rawData || "").trim();
    if (!raw) return resolve("");
    if (raw.startsWith("data:image/png;base64,")) return resolve(raw);
    const img = new Image();
    img.onload = () => {
      try {
        const w = Math.max(200, Math.min(800, img.naturalWidth || 400));
        const h = Math.max(80, Math.min(320, img.naturalHeight || 160));
        const offscreen = document.createElement("canvas");
        offscreen.width = w;
        offscreen.height = h;
        const ctx = offscreen.getContext("2d");
        ctx.clearRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        resolve(offscreen.toDataURL("image/png"));
      } catch {
        resolve("");
      }
    };
    img.onerror = () => resolve("");
    img.src = raw;
  });

export const getSignPreviewHeaders = (headers) => {
  const get = (k) => headers?.get?.(k) || headers?.[k] || headers?.[k.toLowerCase()] || "";
  const rawPath = String(get("x-sign-preview-path") || "");
  let previewPath = rawPath;
  try {
    previewPath = decodeURIComponent(rawPath);
  } catch {}
  return {
    sourceHash: String(get("x-sign-preview-hash") || ""),
    previewPath,
    previewToken: String(get("x-sign-preview-token") || ""),
  };
};

export const readSignApiErrorBody = async (error) => {
  const data = error?.response?.data;
  if (data instanceof Blob) {
    try {
      const text = await data.text();
      try {
        return JSON.parse(text);
      } catch {
        if (/<html|<!doctype/i.test(text)) {
          return {
            message: `Máy chủ trả về lỗi không hợp lệ (HTTP ${error.response?.status || 500}) khi tạo PDF xem trước. Vui lòng thử lại.`,
          };
        }
        const trimmed = text.trim().slice(0, 300);
        return {
          message:
            trimmed ||
            `Không thể tải bản xem trước PDF (HTTP ${error.response.status}${error.response.statusText ? ` ${error.response.statusText}` : ""}). Vui lòng bấm Thử lại.`,
        };
      }
    } catch {
      return error?.response?.status
        ? { message: `Không thể tải bản xem trước PDF (HTTP ${error.response.status}). Vui lòng bấm Thử lại.` }
        : null;
    }
  }
  if (data && (data.message || (Array.isArray(data.errors) && data.errors.length))) {
    return data;
  }
  if (error?.response) {
    return {
      message: `Không thể tải bản xem trước PDF (HTTP ${error.response.status}). Vui lòng bấm Thử lại.`,
    };
  }
  if (!error?.response) {
    if (error?.userMessage) {
      return { message: error.userMessage };
    }
    if (error?.code === "ECONNABORTED" || /timeout/i.test(String(error?.message || ""))) {
      return {
        message: "Hết thời gian chờ tạo bản xem trước PDF hợp đồng. Vui lòng bấm Thử lại.",
      };
    }
    if (error?.message === "Network Error") {
      return {
        message: "Không thể kết nối tới máy chủ để tải bản xem trước PDF hợp đồng.",
      };
    }
    if (error?.message) {
      return {
        message: `Không thể tải bản xem trước PDF hợp đồng (${error.message}).`,
      };
    }
  }
  return data || null;
};

export const fetchSavedUserSignature = async () => {
  try {
    const response = await api.get("/signatures/me");
    const rawData = response.data?.data?.signature_data || "";
    if (!rawData) return "";
    return await ensurePngSignatureDataUrl(rawData);
  } catch {
    return "";
  }
};

export const saveUserSignatureTemplate = async (signatureData) => {
  if (!signatureData) return;
  await api.put("/signatures/me", { signature_data: signatureData }).catch(() => {});
};

/**
 * Interactive PDF signing + signature pad controller shared for Employee & Company signing modals.
 */
export const createContractSignSession = ({
  party = "B",
  ids = {},
  onToast = () => {},
} = {}) => {
  const getEl = (id) => (id ? document.getElementById(id) : null);
  const setLabel = (id, value) => {
    const el = getEl(id);
    if (el) el.textContent = value;
  };

  const preview = {
    pdf: null,
    loadSeq: 0,
    page: 1,
    total: 0,
    scale: 1,
    fitWidth: true,
    pageWidthPt: 0,
    pageHeightPt: 0,
    renderTasks: [],
    renderComplete: false,
    pages: [],
    canvasCssWidth: 0,
    canvasCssHeight: 0,
    sourceHash: "",
    previewPath: "",
    previewToken: "",
    objectUrl: "",
    anchor: null,
    placement: { page: 1, x: 48, y: 48, width: 160, height: 68 },
    dragging: false,
    resizing: false,
    dragOffset: { x: 0, y: 0 },
  };

  const pad = {
    canvas: null,
    ctx: null,
    drawing: false,
    pointerId: null,
    hasInk: false,
    savedSignaturePng: "",
    usingSavedTemplate: false,
    applied: false,
    resizeHandler: null,
  };

  const getSignatureData = ({ requireApplied = false } = {}) => {
    if (requireApplied && !pad.applied) return "";
    if (pad.usingSavedTemplate && pad.savedSignaturePng) return pad.savedSignaturePng;
    const canvas = pad.canvas || getEl(ids.signatureCanvas);
    if (!canvas || !pad.hasInk) return "";
    return canvas.toDataURL("image/png");
  };

  const updateModeUI = (mode = "empty") => {
    const badge = getEl(ids.modeBadge);
    const hint = getEl(ids.modeHint);
    const useSavedBtn = getEl(ids.useSavedBtn);
    const saveWrap = getEl(ids.saveTemplateWrap);
    const partyLabel = party === "B" ? "BÊN B (Người lao động)" : "ĐẠI DIỆN BÊN A";

    if (useSavedBtn) {
      useSavedBtn.classList.toggle("hidden", !pad.savedSignaturePng);
      useSavedBtn.disabled = !pad.savedSignaturePng;
    }

    if (badge) {
      if (mode === "saved_applied") {
        badge.className = "inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 font-label-sm text-label-sm font-semibold text-emerald-800";
        badge.textContent = "Đang dùng chữ ký mẫu";
      } else if (mode === "manual_applied") {
        badge.className = "inline-flex items-center gap-1 rounded-full bg-sky-100 px-2.5 py-0.5 font-label-sm text-label-sm font-semibold text-sky-800";
        badge.textContent = `Đã chèn vào ${partyLabel}`;
      } else if (mode === "manual_drawing") {
        badge.className = "inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 font-label-sm text-label-sm font-semibold text-amber-800";
        badge.textContent = "Đang vẽ chữ ký tay";
      } else {
        badge.className = "inline-flex items-center gap-1 rounded-full bg-surface-container-high px-2.5 py-0.5 font-label-sm text-label-sm text-on-surface-variant";
        badge.textContent = pad.savedSignaturePng ? "Có chữ ký mẫu" : "Chưa có chữ ký";
      }
    }

    if (hint) {
      if (mode === "saved_applied") {
        hint.innerHTML = `Đang sử dụng <strong>chữ ký mẫu đã lưu</strong> tại vị trí dưới mục <strong>${partyLabel}</strong>. Bạn vẫn có thể vẽ trực tiếp vào khung bên trên để thay thế hoặc kéo chỉnh vị trí trên PDF.`;
      } else if (mode === "manual_applied") {
        hint.innerHTML = `Chữ ký tay đã được đặt dưới mục <strong>${partyLabel}</strong> trên file PDF. Bạn có thể kéo để tinh chỉnh vị trí hoặc đổi kích thước.`;
      } else if (mode === "manual_drawing") {
        hint.innerHTML = `Bấm <strong>Xác nhận chữ ký</strong> để chèn chữ ký tay vừa vẽ vào đúng phần <strong>${partyLabel}</strong> trên file PDF.`;
      } else {
        hint.innerHTML = `Ký trực tiếp vào khung rồi bấm <strong>Xác nhận chữ ký</strong> để chèn vào dưới mục <strong>${partyLabel}</strong> trong file PDF.`;
      }
    }

    if (saveWrap) {
      saveWrap.classList.toggle("hidden", mode === "saved_applied");
    }
  };

  const syncPlacementImage = () => {
    const img = getEl(ids.placementImg);
    const box = getEl(ids.placementBox);
    if (!img || !box) return;
    const data = getSignatureData({ requireApplied: true });
    if (data && preview.renderComplete && preview.placement.page === preview.page) {
      img.src = data;
      box.classList.remove("hidden");
    } else {
      img.removeAttribute("src");
      box.classList.add("hidden");
    }
  };

  const updatePlacementBox = () => {
    const box = getEl(ids.placementBox);
    const canvas = getEl(ids.pdfCanvas);
    const info = preview.pages[preview.page - 1];
    if (!box || !canvas || !info || !preview.canvasCssWidth || !preview.canvasCssHeight) return;
    if (preview.placement.page !== preview.page || !getSignatureData({ requireApplied: true })) {
      box.classList.add("hidden");
      return;
    }
    box.classList.remove("hidden");
    const sx = canvas.clientWidth / preview.canvasCssWidth;
    const sy = canvas.clientHeight / preview.canvasCssHeight;
    box.style.left = `${(info.left + preview.placement.x * preview.scale) * sx}px`;
    box.style.top = `${(info.top + preview.placement.y * preview.scale) * sy}px`;
    box.style.width = `${preview.placement.width * preview.scale * sx}px`;
    box.style.height = `${preview.placement.height * preview.scale * sy}px`;
  };

  const ensurePlacementBounds = () => {
    const pl = preview.placement;
    pl.page = preview.page;
    pl.width = clamp(Number(pl.width) || 180, SIGN_PREVIEW_MIN_WIDTH_PT, Math.max(SIGN_PREVIEW_MIN_WIDTH_PT, preview.pageWidthPt));
    pl.height = clamp(Number(pl.height) || 72, SIGN_PREVIEW_MIN_HEIGHT_PT, Math.max(SIGN_PREVIEW_MIN_HEIGHT_PT, preview.pageHeightPt));
    pl.x = clamp(Number(pl.x) || 0, 0, Math.max(0, preview.pageWidthPt - pl.width));
    pl.y = clamp(Number(pl.y) || 0, 0, Math.max(0, preview.pageHeightPt - pl.height));
  };

  const scrollToPlacement = () => {
    const viewportEl = getEl(ids.viewport);
    const info = preview.pages[preview.page - 1];
    if (!viewportEl || !info) return;
    viewportEl.scrollTop = Math.max(0, info.top + preview.placement.y * preview.scale - 120);
  };

  const snapToPartyAnchor = async ({ scroll = true } = {}) => {
    if (!preview.pdf || !preview.pages.length) return;
    const anchor = preview.anchor || (await detectPartySignaturePlacement(preview.pdf, party));
    preview.anchor = anchor;
    preview.page = clamp(anchor.page, 1, preview.total || preview.pages.length);
    const info = preview.pages[preview.page - 1];
    if (info) {
      preview.pageWidthPt = info.widthPt;
      preview.pageHeightPt = info.heightPt;
    }
    preview.placement = {
      page: preview.page,
      x: anchor.x,
      y: anchor.y,
      width: anchor.width,
      height: anchor.height,
    };
    ensurePlacementBounds();
    syncPlacementImage();
    updatePlacementBox();
    setLabel(ids.pageInfo, `Trang ${preview.page}/${preview.total}`);
    if (scroll) scrollToPlacement();
  };

  const resizePad = () => {
    const canvas = pad.canvas || getEl(ids.signatureCanvas);
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const rect = canvas.getBoundingClientRect();
    const ratio = window.devicePixelRatio || 1;
    const width = Math.max(300, Math.floor(rect.width * ratio));
    const height = Math.max(160, Math.floor(rect.height * ratio));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.lineWidth = 2;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#111827";
    ctx.clearRect(0, 0, rect.width, rect.height);
    pad.ctx = ctx;
    pad.hasInk = false;
  };

  const drawImageOnPad = (dataUrl) =>
    new Promise((resolve) => {
      resizePad();
      const canvas = pad.canvas || getEl(ids.signatureCanvas);
      const ctx = pad.ctx;
      if (!canvas || !ctx || !dataUrl) return resolve(false);
      const rect = canvas.getBoundingClientRect();
      const cssW = Math.max(300, rect.width || 400);
      const cssH = Math.max(160, rect.height || 160);
      const img = new Image();
      img.onload = () => {
        ctx.clearRect(0, 0, cssW, cssH);
        const p = 12;
        const maxW = Math.max(40, cssW - p * 2);
        const maxH = Math.max(40, cssH - p * 2);
        const scale = Math.min(maxW / (img.naturalWidth || maxW), maxH / (img.naturalHeight || maxH));
        const drawW = (img.naturalWidth || maxW) * scale;
        const drawH = (img.naturalHeight || maxH) * scale;
        ctx.drawImage(img, (cssW - drawW) / 2, (cssH - drawH) / 2, drawW, drawH);
        pad.hasInk = true;
        resolve(true);
      };
      img.onerror = () => resolve(false);
      img.src = dataUrl;
    });

  const clearPad = () => {
    pad.hasInk = false;
    pad.applied = false;
    pad.usingSavedTemplate = false;
    resizePad();
    syncPlacementImage();
    updateModeUI("empty");
  };

  const initPad = () => {
    const canvas = getEl(ids.signatureCanvas);
    if (!canvas || pad.canvas === canvas) return;
    pad.canvas = canvas;
    pad.ctx = canvas.getContext("2d");
    const getPoint = (event) => {
      const rect = canvas.getBoundingClientRect();
      return { x: event.clientX - rect.left, y: event.clientY - rect.top };
    };
    canvas.addEventListener("pointerdown", (event) => {
      if (!pad.ctx) return;
      if (pad.usingSavedTemplate) {
        pad.usingSavedTemplate = false;
        pad.applied = false;
        resizePad();
        syncPlacementImage();
      }
      pad.drawing = true;
      pad.pointerId = event.pointerId;
      canvas.setPointerCapture?.(event.pointerId);
      const pt = getPoint(event);
      pad.ctx.beginPath();
      pad.ctx.moveTo(pt.x, pt.y);
    });
    canvas.addEventListener("pointermove", (event) => {
      if (!pad.drawing || event.pointerId !== pad.pointerId) return;
      const pt = getPoint(event);
      pad.ctx.lineTo(pt.x, pt.y);
      pad.ctx.stroke();
      pad.hasInk = true;
      pad.usingSavedTemplate = false;
    });
    const stop = (event) => {
      if (event?.pointerId != null && event.pointerId !== pad.pointerId) return;
      if (!pad.drawing) return;
      pad.drawing = false;
      pad.pointerId = null;
      if (pad.hasInk) {
        pad.applied = false;
        updateModeUI("manual_drawing");
      }
    };
    canvas.addEventListener("pointerup", stop);
    canvas.addEventListener("pointercancel", stop);
    canvas.addEventListener("pointerleave", stop);
    pad.resizeHandler = () => {
      if (!pad.hasInk) resizePad();
    };
    window.addEventListener("resize", pad.resizeHandler);
  };

  const initPlacementInteractions = () => {
    const box = getEl(ids.placementBox);
    const handle = getEl(ids.placementHandle);
    if (!box || !handle || box.dataset.bound) return;
    box.dataset.bound = "1";
    const toPt = (clientX, clientY) => {
      const canvas = getEl(ids.pdfCanvas);
      const rect = canvas.getBoundingClientRect();
      const info = preview.pages[preview.page - 1];
      if (!info || !preview.canvasCssWidth || !preview.canvasCssHeight) return { x: 0, y: 0 };
      const sx = rect.width / preview.canvasCssWidth;
      const sy = rect.height / preview.canvasCssHeight;
      const canvasX = (clientX - rect.left) / sx;
      const canvasY = (clientY - rect.top) / sy;
      return {
        x: clamp((canvasX - info.left) / preview.scale, 0, info.widthPt),
        y: clamp((canvasY - info.top) / preview.scale, 0, info.heightPt),
      };
    };
    box.addEventListener("pointerdown", (e) => {
      if (e.target === handle) return;
      if (!preview.pdf || preview.placement.page !== preview.page) return;
      const pt = toPt(e.clientX, e.clientY);
      preview.dragging = true;
      preview.dragOffset = { x: pt.x - preview.placement.x, y: pt.y - preview.placement.y };
      box.setPointerCapture?.(e.pointerId);
      e.preventDefault();
    });
    handle.addEventListener("pointerdown", (e) => {
      if (!preview.pdf || preview.placement.page !== preview.page) return;
      preview.resizing = true;
      box.setPointerCapture?.(e.pointerId);
      e.stopPropagation();
      e.preventDefault();
    });
    box.addEventListener("pointermove", (e) => {
      if (!preview.dragging && !preview.resizing) return;
      const pt = toPt(e.clientX, e.clientY);
      if (preview.dragging) {
        preview.placement.x = clamp(pt.x - preview.dragOffset.x, 0, Math.max(0, preview.pageWidthPt - preview.placement.width));
        preview.placement.y = clamp(pt.y - preview.dragOffset.y, 0, Math.max(0, preview.pageHeightPt - preview.placement.height));
      } else if (preview.resizing) {
        const maxW = Math.max(SIGN_PREVIEW_MIN_WIDTH_PT, preview.pageWidthPt - preview.placement.x);
        const maxH = Math.max(SIGN_PREVIEW_MIN_HEIGHT_PT, preview.pageHeightPt - preview.placement.y);
        preview.placement.width = clamp(pt.x - preview.placement.x, SIGN_PREVIEW_MIN_WIDTH_PT, maxW);
        preview.placement.height = clamp(pt.y - preview.placement.y, SIGN_PREVIEW_MIN_HEIGHT_PT, maxH);
      }
      updatePlacementBox();
    });
    const stop = () => {
      preview.dragging = false;
      preview.resizing = false;
    };
    box.addEventListener("pointerup", stop);
    box.addEventListener("pointercancel", stop);
    window.addEventListener("resize", () => {
      const modal = getEl(ids.modal);
      if (modal && !modal.classList.contains("hidden") && preview.fitWidth && preview.pdf) {
        renderPages().catch(() => {});
      }
    });
  };

  const resetPreview = () => {
    preview.loadSeq += 1;
    for (const task of preview.renderTasks) {
      try {
        task.cancel();
      } catch {}
    }
    if (preview.pdf?.destroy) {
      try {
        preview.pdf.destroy().catch?.(() => {});
      } catch {}
    }
    if (preview.objectUrl) {
      try {
        URL.revokeObjectURL(preview.objectUrl);
      } catch {}
    }
    preview.pdf = null;
    preview.page = 1;
    preview.total = 0;
    preview.scale = 1;
    preview.fitWidth = true;
    preview.pageWidthPt = 0;
    preview.pageHeightPt = 0;
    preview.renderTasks = [];
    preview.renderComplete = false;
    preview.pages = [];
    preview.canvasCssWidth = 0;
    preview.canvasCssHeight = 0;
    preview.sourceHash = "";
    preview.previewPath = "";
    preview.previewToken = "";
    preview.objectUrl = "";
    preview.anchor = null;
    preview.placement = { page: 1, x: 48, y: 48, width: 160, height: 68 };
    preview.dragging = false;
    preview.resizing = false;
    const canvas = getEl(ids.pdfCanvas);
    if (canvas) {
      const ctx = canvas.getContext("2d");
      ctx?.clearRect(0, 0, canvas.width, canvas.height);
      canvas.width = 0;
      canvas.height = 0;
      canvas.style.width = "";
      canvas.style.height = "";
    }
    const box = getEl(ids.placementBox);
    if (box) box.classList.add("hidden");
    setLabel(ids.pageInfo, "Trang -/-");
    setLabel(ids.zoomInfo, "100%");
  };

  const renderPages = async () => {
    const canvas = getEl(ids.pdfCanvas);
    const viewportEl = getEl(ids.viewport);
    if (!preview.pdf || !canvas || !viewportEl) return;
    for (const task of preview.renderTasks) {
      try {
        task.cancel();
      } catch {}
    }
    preview.renderTasks = [];
    preview.renderComplete = false;
    viewportEl.style.maxHeight = "min(62vh, 680px)";
    const oldTotalHeight = preview.canvasCssHeight || 0;
    const oldScrollTop = viewportEl.scrollTop;
    const basePages = [];
    for (let pageNumber = 1; pageNumber <= preview.total; pageNumber += 1) {
      const page = await preview.pdf.getPage(pageNumber);
      basePages.push({ page, base: page.getViewport({ scale: 1 }) });
    }
    if (preview.fitWidth) {
      const available = Math.max(280, viewportEl.clientWidth - 24);
      const maxWidthPt = Math.max(1, ...basePages.map((item) => Number(item.base.width) || 0));
      preview.scale = clamp(available / maxWidthPt, 0.5, 2.5);
    }
    const ratio = window.devicePixelRatio || 1;
    const scaledPages = basePages.map((item) => {
      const vp = item.page.getViewport({ scale: preview.scale });
      return { ...item, viewport: vp, widthPx: Math.floor(vp.width), heightPx: Math.floor(vp.height) };
    });
    const cssWidth = Math.max(1, ...scaledPages.map((item) => item.widthPx));
    let cursor = 0;
    const pageInfos = scaledPages.map((item, index) => {
      const top = index === 0 ? 0 : cursor + SIGN_PREVIEW_PAGE_GAP_PX;
      const info = {
        pageNumber: index + 1,
        left: Math.floor((cssWidth - item.widthPx) / 2),
        top,
        widthPt: Number(item.base.width),
        heightPt: Number(item.base.height),
        widthPx: item.widthPx,
        heightPx: item.heightPx,
        viewport: item.viewport,
        page: item.page,
      };
      cursor = top + item.heightPx;
      return info;
    });
    const cssHeight = Math.max(1, cursor);
    canvas.width = Math.floor(cssWidth * ratio);
    canvas.height = Math.floor(cssHeight * ratio);
    canvas.style.width = `${cssWidth}px`;
    canvas.style.height = `${cssHeight}px`;
    preview.canvasCssWidth = cssWidth;
    preview.canvasCssHeight = cssHeight;
    const ctx = canvas.getContext("2d");
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    for (let index = 1; index < pageInfos.length; index += 1) {
      const gapTop = (pageInfos[index - 1].top + pageInfos[index - 1].heightPx) * ratio;
      ctx.fillStyle = "#e5e7eb";
      ctx.fillRect(0, gapTop, canvas.width, Math.max(1, SIGN_PREVIEW_PAGE_GAP_PX * ratio));
      ctx.fillStyle = "#cbd5e1";
      ctx.fillRect(
        Math.floor(canvas.width * 0.2),
        gapTop + Math.floor((SIGN_PREVIEW_PAGE_GAP_PX * ratio) / 2),
        Math.max(1, Math.floor(canvas.width * 0.6)),
        Math.max(1, ratio),
      );
    }
    preview.pages = pageInfos;
    const active = pageInfos[clamp(preview.page, 1, pageInfos.length) - 1];
    preview.pageWidthPt = active.widthPt;
    preview.pageHeightPt = active.heightPt;
    for (const info of pageInfos) {
      const pageCanvas = document.createElement("canvas");
      pageCanvas.width = Math.max(1, Math.floor(info.widthPx * ratio));
      pageCanvas.height = Math.max(1, Math.floor(info.heightPx * ratio));
      const pageCtx = pageCanvas.getContext("2d");
      pageCtx.setTransform(ratio, 0, 0, ratio, 0, 0);
      const task = info.page.render({ canvasContext: pageCtx, viewport: info.viewport });
      preview.renderTasks.push(task);
      try {
        await task.promise;
      } catch (e) {
        if (e?.name !== "RenderingCancelledException") throw e;
        return;
      }
      ctx.drawImage(pageCanvas, Math.floor(info.left * ratio), Math.floor(info.top * ratio));
    }
    ctx.strokeStyle = "#d4d4d8";
    ctx.lineWidth = Math.max(1, ratio);
    for (const info of pageInfos) {
      ctx.strokeRect(
        (info.left + 0.5) * ratio,
        (info.top + 0.5) * ratio,
        Math.max(1, (info.widthPx - 1) * ratio),
        Math.max(1, (info.heightPx - 1) * ratio),
      );
    }
    preview.renderTasks = [];
    preview.renderComplete = true;
    viewportEl.scrollTop = oldTotalHeight > 0 ? oldScrollTop * (cssHeight / oldTotalHeight) : 0;
    ensurePlacementBounds();
    syncPlacementImage();
    updatePlacementBox();
    setLabel(ids.pageInfo, `Trang ${preview.page}/${preview.total}`);
    setLabel(ids.zoomInfo, `${Math.round(preview.scale * 100)}%`);
  };

  const loadPreview = async (previewEndpoint) => {
    resetPreview();
    const seq = preview.loadSeq;
    const assertCurrent = () => {
      if (preview.loadSeq !== seq) {
        const err = new Error("PREVIEW_LOAD_CANCELLED");
        err.code = "PREVIEW_LOAD_CANCELLED";
        throw err;
      }
    };

    setLabel(ids.pageInfo, "Đang tải...");
    const fetchPreviewBlob = async () => {
      try {
        return await api.get(previewEndpoint, {
          responseType: "blob",
          timeout: 90000,
        });
      } catch (err) {
        const status = Number(err?.response?.status || 0);
        const isTransient = !err?.response || err?.code === "ECONNABORTED" || [500, 502, 503, 504].includes(status);
        if (!isTransient) throw err;
        assertCurrent();
        setLabel(ids.pageInfo, "Đang thử lại...");
        await new Promise((r) => setTimeout(r, 800));
        assertCurrent();
        return await api.get(previewEndpoint, {
          responseType: "blob",
          timeout: 90000,
        });
      }
    };
    const response = await fetchPreviewBlob();
    assertCurrent();

    const blob = response.data instanceof Blob
      ? response.data
      : new Blob([response.data], { type: "application/pdf" });
    const arrayBuffer = await blob.arrayBuffer();
    assertCurrent();

    const pdfBytes = new Uint8Array(arrayBuffer);
    const isPdf =
      pdfBytes.length >= 5 &&
      pdfBytes[0] === 0x25 &&
      pdfBytes[1] === 0x50 &&
      pdfBytes[2] === 0x44 &&
      pdfBytes[3] === 0x46 &&
      pdfBytes[4] === 0x2d;
    if (!isPdf) {
      const text = new TextDecoder("utf-8").decode(pdfBytes.subarray(0, 1024));
      let serverMsg = "";
      try {
        serverMsg = JSON.parse(text)?.message || "";
      } catch {}
      const err = new Error(serverMsg || "INVALID_PDF_RESPONSE");
      err.userMessage =
        serverMsg || "Dữ liệu xem trước trả về không phải định dạng PDF hợp lệ.";
      throw err;
    }

    const headers = getSignPreviewHeaders(response.headers);
    preview.sourceHash = headers.sourceHash;
    preview.previewPath = headers.previewPath;
    preview.previewToken = headers.previewToken;

    preview.pdf = await pdfjsLib.getDocument({ data: pdfBytes.slice() }).promise;
    assertCurrent();

    preview.total = preview.pdf.numPages || 1;
    const anchor = await detectPartySignaturePlacement(preview.pdf, party);
    assertCurrent();

    preview.anchor = anchor;
    preview.page = clamp(anchor.page, 1, preview.total);
    preview.placement = {
      page: preview.page,
      x: anchor.x,
      y: anchor.y,
      width: anchor.width,
      height: anchor.height,
    };
    await renderPages();
    assertCurrent();
    syncPlacementImage();
    updatePlacementBox();
    scrollToPlacement();
  };

  const applyDrawnSignature = async () => {
    if (!pad.hasInk && !pad.usingSavedTemplate) {
      onToast("Vui lòng ký trực tiếp vào khung chữ ký trước khi xác nhận.", "error");
      return false;
    }
    pad.applied = true;
    if (preview.pdf && preview.pages.length) {
      await snapToPartyAnchor({ scroll: true });
    } else {
      syncPlacementImage();
      updatePlacementBox();
    }
    updateModeUI(pad.usingSavedTemplate ? "saved_applied" : "manual_applied");
    onToast(party === "B" ? "Đã đặt chữ ký vào phần Bên B trong file PDF" : "Đã đặt chữ ký vào phần dưới Đại diện Bên A trong file PDF");
    return true;
  };

  const applySavedTemplate = async () => {
    if (!pad.savedSignaturePng) {
      onToast("Chưa có chữ ký mẫu được lưu.", "error");
      return false;
    }
    await drawImageOnPad(pad.savedSignaturePng);
    pad.usingSavedTemplate = true;
    pad.applied = true;
    if (preview.pdf && preview.pages.length) {
      await snapToPartyAnchor({ scroll: true });
    } else {
      syncPlacementImage();
      updatePlacementBox();
    }
    updateModeUI("saved_applied");
    return true;
  };

  const getPlacementPayload = () => {
    if (!preview.pdf || !preview.renderComplete || !preview.pages.length || !preview.pageWidthPt || !preview.pageHeightPt) {
      return null;
    }
    if (preview.placement.page !== preview.page) return null;
    ensurePlacementBounds();
    return {
      page: preview.page,
      x: Number(preview.placement.x.toFixed(2)),
      y: Number(preview.placement.y.toFixed(2)),
      width: Number(preview.placement.width.toFixed(2)),
      height: Number(preview.placement.height.toFixed(2)),
      pageWidth: Number(preview.pageWidthPt.toFixed(2)),
      pageHeight: Number(preview.pageHeightPt.toFixed(2)),
      unit: "pt",
      origin: "top-left",
    };
  };

  const setPage = (nextPage) => {
    if (!preview.pdf || !preview.pages.length) return;
    preview.page = clamp(Number(nextPage) || 1, 1, preview.total || preview.pages.length);
    const info = preview.pages[preview.page - 1];
    preview.pageWidthPt = info.widthPt;
    preview.pageHeightPt = info.heightPt;
    if (preview.placement.page !== preview.page) {
      preview.placement.page = preview.page;
      ensurePlacementBounds();
    }
    const viewportEl = getEl(ids.viewport);
    if (viewportEl) viewportEl.scrollTop = Math.max(0, info.top - 12);
    syncPlacementImage();
    updatePlacementBox();
    setLabel(ids.pageInfo, `Trang ${preview.page}/${preview.total}`);
  };

  const setZoom = async (nextScale) => {
    if (!preview.pdf) return;
    preview.fitWidth = false;
    preview.scale = clamp(Number(nextScale) || 1, 0.5, 2.5);
    await renderPages();
  };

  const fitWidth = async () => {
    if (!preview.pdf) return;
    preview.fitWidth = true;
    await renderPages();
  };

  const prepareModalOpen = async ({ previewEndpoint, savedSignaturePngPromise, onError }) => {
    pad.savedSignaturePng = "";
    pad.usingSavedTemplate = false;
    pad.applied = false;
    initPad();
    initPlacementInteractions();
    requestAnimationFrame(() => {
      clearPad();
      setLabel(ids.modeBadge, "Đang kiểm tra chữ ký mẫu...");
    });

    const sigPromise = savedSignaturePngPromise || fetchSavedUserSignature();
    let previewFailed = false;
    try {
      await loadPreview(previewEndpoint);
    } catch (error) {
      if (error?.code === "PREVIEW_LOAD_CANCELLED") return;
      previewFailed = true;
      console.error("[contract-sign-widget] Failed to load PDF sign preview:", error);
      setLabel(ids.pageInfo, "Lỗi tải PDF");
      const body = await readSignApiErrorBody(error);
      onError?.(body, error);
    }

    const savedPng = await sigPromise;
    pad.savedSignaturePng = savedPng || "";
    if (savedPng) {
      await drawImageOnPad(savedPng);
      pad.usingSavedTemplate = true;
      pad.applied = true;
      if (!previewFailed) {
        await snapToPartyAnchor({ scroll: true });
      }
      updateModeUI("saved_applied");
    } else {
      pad.usingSavedTemplate = false;
      pad.applied = false;
      syncPlacementImage();
      updateModeUI("empty");
    }
  };

  return {
    preview,
    pad,
    clearPad,
    resetPreview,
    prepareModalOpen,
    applyDrawnSignature,
    applySavedTemplate,
    snapToPartyAnchor,
    setPage,
    setZoom,
    fitWidth,
    getSignatureData,
    getPlacementPayload,
  };
};
