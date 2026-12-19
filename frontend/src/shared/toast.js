const TOAST_ROOT_ID = "hrm-global-toast-root";
const TOAST_STYLE_ID = "hrm-global-toast-styles";
const DEFAULT_DURATION = 3500;

const TYPE_META = {
  success: {
    icon: "check_circle",
    accent: "#047857",
    border: "rgba(4, 120, 87, 0.25)",
    bgIcon: "#d1fae5",
  },
  error: {
    icon: "error",
    accent: "#ba1a1a",
    border: "rgba(186, 26, 26, 0.28)",
    bgIcon: "#ffdad6",
  },
  warning: {
    icon: "warning",
    accent: "#b45309",
    border: "rgba(180, 83, 9, 0.28)",
    bgIcon: "#fef3c7",
  },
  info: {
    icon: "info",
    accent: "#003877",
    border: "rgba(0, 56, 119, 0.24)",
    bgIcon: "#d7e3ff",
  },
};

const ensureToastStyles = () => {
  if (typeof document === "undefined") return;
  if (document.getElementById(TOAST_STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = TOAST_STYLE_ID;
  style.textContent = `
    @keyframes hrmToastSlideIn {
      from { opacity: 0; transform: translateX(18px) scale(0.98); }
      to { opacity: 1; transform: translateX(0) scale(1); }
    }
    @keyframes hrmToastFadeOut {
      from { opacity: 1; transform: translateX(0) scale(1); }
      to { opacity: 0; transform: translateX(14px) scale(0.98); }
    }
    .hrm-toast-card {
      pointer-events: auto;
      display: flex;
      align-items: flex-start;
      gap: 10px;
      padding: 11px 13px;
      border-radius: 10px;
      background: rgba(255, 255, 255, 0.95);
      backdrop-filter: blur(10px);
      -webkit-backdrop-filter: blur(10px);
      color: #1a1b1e;
      box-shadow: 0 8px 24px rgba(0, 56, 119, 0.10), 0 2px 6px rgba(26, 27, 30, 0.06);
      font-family: Inter, system-ui, -apple-system, sans-serif;
      font-size: 13px;
      font-weight: 500;
      line-height: 1.45;
      animation: hrmToastSlideIn 190ms cubic-bezier(0.16, 1, 0.3, 1) both;
    }
    .dark .hrm-toast-card {
      background: rgba(30, 41, 59, 0.92);
      color: #f1f5f9;
      box-shadow: 0 10px 28px rgba(2, 6, 23, 0.40);
    }
    .hrm-toast-close {
      background: transparent;
      border: none;
      color: #737783;
      cursor: pointer;
      padding: 2px;
      border-radius: 6px;
      display: inline-flex;
      align-items: center;
      transition: color 120ms ease, background 120ms ease;
    }
    .hrm-toast-close:hover {
      color: #1a1b1e;
      background: rgba(0, 56, 119, 0.06);
    }
    .dark .hrm-toast-close:hover {
      color: #f8fafc;
      background: rgba(255, 255, 255, 0.10);
    }
    .hrm-toast-card.hrm-toast-leaving {
      animation: hrmToastFadeOut 160ms ease forwards;
    }
  `;
  document.head.appendChild(style);
};

export const getToastContainer = () => {
  if (typeof document === "undefined") return null;
  ensureToastStyles();
  let root = document.getElementById(TOAST_ROOT_ID);
  if (!root) {
    root = document.createElement("div");
    root.id = TOAST_ROOT_ID;
    root.className =
      "fixed top-[108px] right-5 z-[9999] flex flex-col gap-2.5 w-[360px] max-w-[calc(100vw-2rem)] pointer-events-none";
    root.style.position = "fixed";
    root.style.top = "108px";
    root.style.right = "20px";
    root.style.zIndex = "190";
    root.style.pointerEvents = "none";
    document.body.appendChild(root);
  }
  return root;
};

const normalizeType = (typeOrOpts) => {
  if (typeof typeOrOpts === "boolean") {
    return typeOrOpts ? "error" : "success";
  }
  const raw = String(
    typeof typeOrOpts === "object" && typeOrOpts !== null
      ? typeOrOpts.type || (typeOrOpts.isError ? "error" : "info")
      : typeOrOpts || "info",
  )
    .trim()
    .toLowerCase();
  if (raw === "danger" || raw === "fail") return "error";
  if (raw === "warn") return "warning";
  return TYPE_META[raw] ? raw : "info";
};

export const showToast = (message, typeOrOptions = "info", extraOptions = {}) => {
  const text = String(message ?? "").trim();
  if (!text) return null;

  const container = getToastContainer();
  if (!container) return null;

  const opts =
    typeof typeOrOptions === "object" && typeOrOptions !== null
      ? { ...typeOrOptions, ...extraOptions }
      : { ...extraOptions };

  const type = normalizeType(typeOrOptions);
  const meta = TYPE_META[type] || TYPE_META.info;
  const duration =
    opts.persistent === true
      ? 0
      : Number(opts.duration) > 0
        ? Number(opts.duration)
        : DEFAULT_DURATION;

  if (opts.id) {
    container.querySelector(`[data-toast-id="${CSS.escape(String(opts.id))}"]`)?.remove();
  }

  // Giữ tối đa 5 toast cùng lúc để không tràn màn hình
  while (container.children.length >= 5) {
    container.firstElementChild?.remove();
  }

  const card = document.createElement("div");
  card.className = "hrm-toast-card";
  card.style.border = `1px solid ${meta.border}`;
  card.style.borderLeft = `3.5px solid ${meta.accent}`;
  card.setAttribute("role", type === "error" ? "alert" : "status");
  if (opts.id) card.dataset.toastId = String(opts.id);

  const iconWrap = document.createElement("span");
  iconWrap.className = "material-symbols-outlined shrink-0";
  iconWrap.textContent = meta.icon;
  iconWrap.style.fontSize = "18px";
  iconWrap.style.width = "26px";
  iconWrap.style.height = "26px";
  iconWrap.style.borderRadius = "8px";
  iconWrap.style.display = "inline-flex";
  iconWrap.style.alignItems = "center";
  iconWrap.style.justifyContent = "center";
  iconWrap.style.color = meta.accent;
  iconWrap.style.background = meta.bgIcon;

  const body = document.createElement("div");
  body.style.flex = "1";
  body.style.minWidth = "0";
  body.style.wordBreak = "break-word";
  body.textContent = text;

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "hrm-toast-close";
  closeBtn.setAttribute("aria-label", "Đóng thông báo");
  closeBtn.innerHTML = `<span class="material-symbols-outlined" style="font-size:17px;">close</span>`;

  let removed = false;
  let timer = null;
  const dismiss = () => {
    if (removed) return;
    removed = true;
    if (timer) window.clearTimeout(timer);
    card.classList.add("hrm-toast-leaving");
    window.setTimeout(() => card.remove(), 170);
  };

  closeBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    dismiss();
  });

  card.appendChild(iconWrap);
  card.appendChild(body);
  card.appendChild(closeBtn);
  container.appendChild(card);

  if (duration > 0) {
    timer = window.setTimeout(dismiss, duration);
  }

  return card;
};

if (typeof window !== "undefined") {
  window.showToast = showToast;
}

export default showToast;
