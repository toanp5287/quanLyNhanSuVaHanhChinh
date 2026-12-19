const pad2 = (value) => String(Math.max(0, Math.floor(value))).padStart(2, "0");

export const parseContractEndTimestamp = (endDate) => {
  if (!endDate) return null;
  const match = String(endDate).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) {
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const dt = new Date(year, month - 1, day, 23, 59, 59, 999);
    return Number.isNaN(dt.getTime()) ? null : dt.getTime();
  }
  const parsed = new Date(endDate);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.getTime();
};

export const computeContractCountdown = (endDate, nowMs = Date.now()) => {
  const targetMs = parseContractEndTimestamp(endDate);
  if (targetMs === null) {
    return {
      valid: false,
      expired: false,
      totalMs: 0,
      days: 0,
      hours: 0,
      minutes: 0,
      seconds: 0,
      compactText: "Không xác định ngày hết hạn",
    };
  }

  const diffMs = targetMs - nowMs;
  if (diffMs <= 0) {
    return {
      valid: true,
      expired: true,
      totalMs: 0,
      days: 0,
      hours: 0,
      minutes: 0,
      seconds: 0,
      compactText: "Đã hết hạn hợp đồng",
    };
  }

  const totalSeconds = Math.floor(diffMs / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  return {
    valid: true,
    expired: false,
    totalMs: diffMs,
    days,
    hours,
    minutes,
    seconds,
    compactText:
      days > 0
        ? `Còn ${days} ngày ${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}`
        : `Còn ${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}`,
  };
};

export const updateAllCountdownElements = (root = document) => {
  const nowMs = Date.now();
  const compactNodes = root.querySelectorAll("[data-expiry-countdown]");
  compactNodes.forEach((el) => {
    const endDate = el.getAttribute("data-expiry-countdown");
    const cd = computeContractCountdown(endDate, nowMs);
    el.textContent = cd.compactText;
    el.classList.toggle("text-red-700", cd.valid);
  });

  const clockNodes = root.querySelectorAll("[data-expiry-clock]");
  clockNodes.forEach((clock) => {
    const endDate = clock.getAttribute("data-expiry-clock");
    const cd = computeContractCountdown(endDate, nowMs);
    const daysEl = clock.querySelector("[data-cd-days]");
    const hoursEl = clock.querySelector("[data-cd-hours]");
    const minutesEl = clock.querySelector("[data-cd-minutes]");
    const secondsEl = clock.querySelector("[data-cd-seconds]");
    const expiredNote = clock.querySelector("[data-cd-expired]");
    const boxesWrap = clock.querySelector("[data-cd-boxes]");

    if (!cd.valid) {
      if (boxesWrap) boxesWrap.classList.add("hidden");
      if (expiredNote) {
        expiredNote.classList.remove("hidden");
        expiredNote.textContent = "Hợp đồng không có ngày kết thúc cụ thể.";
      }
      return;
    }

    if (cd.expired) {
      if (daysEl) daysEl.textContent = "00";
      if (hoursEl) hoursEl.textContent = "00";
      if (minutesEl) minutesEl.textContent = "00";
      if (secondsEl) secondsEl.textContent = "00";
      if (expiredNote) {
        expiredNote.classList.remove("hidden");
        expiredNote.textContent = "Hợp đồng đã hết hiệu lực!";
      }
      return;
    }

    if (boxesWrap) boxesWrap.classList.remove("hidden");
    if (expiredNote) expiredNote.classList.add("hidden");
    if (daysEl) daysEl.textContent = String(cd.days).padStart(2, "0");
    if (hoursEl) hoursEl.textContent = pad2(cd.hours);
    if (minutesEl) minutesEl.textContent = pad2(cd.minutes);
    if (secondsEl) secondsEl.textContent = pad2(cd.seconds);
  });

  return compactNodes.length + clockNodes.length;
};

let countdownIntervalId = null;

export const startCountdownTicker = () => {
  const count = updateAllCountdownElements(document);
  if (count === 0) {
    stopCountdownTicker();
    return;
  }
  if (countdownIntervalId !== null) return;
  countdownIntervalId = window.setInterval(() => {
    const remaining = updateAllCountdownElements(document);
    if (remaining === 0) {
      stopCountdownTicker();
    }
  }, 1000);
};

export const stopCountdownTicker = () => {
  if (countdownIntervalId !== null) {
    window.clearInterval(countdownIntervalId);
    countdownIntervalId = null;
  }
};
