let dialog = null;

const ensureDialog = () => {
  if (dialog?.isConnected) return dialog;
  const node = document.createElement("dialog");
  node.id = "hrmConfirmDialog";
  node.className = "m-auto rounded-lg border border-surface-variant bg-surface-container-lowest p-5 shadow-xl text-on-surface max-w-md w-[calc(100vw-2rem)]";
  node.innerHTML = `
    <div id="hrmConfirmTitle" class="font-headline-sm text-headline-sm font-bold">Xác nhận</div>
    <div id="hrmConfirmMessage" class="mt-2 font-body-sm text-body-sm text-on-surface-variant"></div>
    <div class="mt-4 flex justify-end gap-2">
      <button type="button" value="cancel" class="h-9 px-4 rounded border border-surface-variant">Hủy</button>
      <button type="button" value="confirm" class="h-9 px-4 rounded bg-primary text-on-primary">Xác nhận</button>
    </div>`;
  document.body.appendChild(node);
  node.addEventListener("click", (event) => {
    if (event.target === node) {
      node.returnValue = "cancel";
      node.close("cancel");
      return;
    }
    const button = event.target.closest("button[value]");
    if (!button) return;
    const val = button.getAttribute("value") || "cancel";
    node.returnValue = val;
    node.close(val);
  });
  node.addEventListener("cancel", (event) => {
    event.preventDefault();
    node.returnValue = "cancel";
    node.close("cancel");
  });
  dialog = node;
  return node;
};

export const confirmAction = async (
  message,
  title = "Xác nhận",
) => {
  const node = ensureDialog();
  if (node.open) {
    try {
      node.close("cancel");
    } catch {
      // ignore
    }
  }
  node.querySelector("#hrmConfirmTitle").textContent = title;
  node.querySelector("#hrmConfirmMessage").textContent = message || "";
  node.returnValue = "cancel";
  return new Promise((resolve) => {
    let settled = false;
    const finish = (confirmed) => {
      if (settled) return;
      settled = true;
      resolve(Boolean(confirmed));
    };
    node.addEventListener(
      "close",
      () => finish(node.returnValue === "confirm"),
      { once: true },
    );
    try {
      node.showModal();
    } catch {
      finish(window.confirm(message || title));
    }
  });
};
