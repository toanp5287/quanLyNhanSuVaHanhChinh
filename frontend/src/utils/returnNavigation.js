const RETURN_MAP_KEY = "hrm.nav.returnTargets";

const DETAIL_ROUTE_REGEX =
  /^#\/(?:(?:don-tu|duyet-don|hr-don-tu|giam-doc-don-tu)\/\d+|chi-tiet-thanh-ly\/\d+)$/;
const EDITOR_ROUTE_REGEX = /^#\/soan-van-ban(?:\/|$)/;
const IGNORED_ORIGIN_REGEX = /^#\/(?:login|login-ip-blocked|face-id)(?:\/|$|\?)/;

const stripQuery = (hash) => String(hash || "").split("?")[0];

const readReturnMap = () => {
  try {
    const raw = sessionStorage.getItem(RETURN_MAP_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
};

const writeReturnMap = (map) => {
  try {
    sessionStorage.setItem(RETURN_MAP_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
};

export const sanitizeReturnHash = (hash) => {
  const value = String(hash || "").trim();
  if (!value || value === "#") return "#/trang-chu";
  if (value.startsWith("#/thanh-ly-hop-dong?")) return "#/thanh-ly-hop-dong";
  return value;
};

export const getLabelForHash = (hash, fallbackLabel = "Quay lại") => {
  const clean = stripQuery(hash);
  if (/^#\/chi-tiet-thanh-ly\/\d+$/.test(clean)) return "Chi tiết đề xuất thanh lý";
  if (/^#\/thanh-ly-hop-dong(?:\/|$)/.test(clean)) return "Danh sách đề xuất thanh lý";
  if (/^#\/(?:don-tu|duyet-don|hr-don-tu|giam-doc-don-tu)\/\d+$/.test(clean)) {
    return "Chi tiết đơn từ";
  }
  if (/^#\/giam-doc-don-tu(?:\/|$)/.test(clean)) return "Đơn chờ Giám đốc duyệt";
  if (/^#\/hr-don-tu(?:\/|$)/.test(clean)) return "Đơn chờ HR xử lý";
  if (/^#\/duyet-don(?:\/|$)/.test(clean)) return "Trung tâm phê duyệt";
  if (/^#\/don-tu(?:\/|$)/.test(clean)) return "Danh sách đơn từ";
  if (/^#\/hop-dong(?:\/|$)/.test(clean)) return "Quản lý hợp đồng";
  if (/^#\/nhan-vien(?:\/|$)/.test(clean)) return "Hồ sơ nhân sự";
  if (/^#\/bang-luong(?:\/|$)/.test(clean)) return "Bảng lương";
  if (/^#\/ho-so-ca-nhan(?:\/|$)/.test(clean)) return "Hồ sơ cá nhân";
  if (!clean || clean === "#" || clean === "#/trang-chu") return "Trang chủ";
  return fallbackLabel || "Quay lại";
};

export const recordRouteTransition = (prevHash, nextHash) => {
  const prevKey = stripQuery(prevHash);
  const nextKey = stripQuery(nextHash);
  if (!nextKey || prevKey === nextKey) return;

  const map = readReturnMap();
  if (map[prevKey] && stripQuery(map[prevKey]) === nextKey) {
    delete map[prevKey];
    writeReturnMap(map);
    return;
  }

  if (EDITOR_ROUTE_REGEX.test(prevKey) || IGNORED_ORIGIN_REGEX.test(prevKey)) {
    return;
  }

  if (DETAIL_ROUTE_REGEX.test(nextKey)) {
    map[nextKey] = sanitizeReturnHash(prevHash);
    writeReturnMap(map);
  }
};

export const resolveReturnTarget = (
  currentHash,
  fallbackHash,
  fallbackLabel = "Quay lại",
) => {
  const currentKey = stripQuery(currentHash);
  const map = readReturnMap();
  const saved = map[currentKey];
  if (saved && stripQuery(saved) !== currentKey) {
    return {
      hash: saved,
      label: getLabelForHash(saved, fallbackLabel),
    };
  }
  return {
    hash: fallbackHash,
    label: fallbackLabel,
  };
};

export const consumeReturnTarget = (currentHash) => {
  const currentKey = stripQuery(currentHash);
  if (!currentKey) return;
  const map = readReturnMap();
  if (Object.prototype.hasOwnProperty.call(map, currentKey)) {
    delete map[currentKey];
    writeReturnMap(map);
  }
};
