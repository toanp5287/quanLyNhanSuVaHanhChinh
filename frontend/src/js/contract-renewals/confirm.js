let dialog = null;

const ensureDialog = () => {
  if (dialog?.isConnected) return dialog;
  const node = document.createElement("dialog");
  node.id = "hrmConfirmDialog";
  node.className = "rounded-lg border border-surface-variant bg-surface-container-lowest p-5 shadow-xl text-on-surface";
  node.innerHTML = `
    <div id="hrmConfirmTitle" class="font-headline-sm text-headline-sm font-bold">Xác nhận</div>
    <div id="hrmConfirmMessage" class="mt-2 font-body-sm text-body-sm text-on-surface-variant"></div>
    <div class="mt-4 flex justify-end gap-2">
      <button type="button" value="cancel" class="h-9 px-4 rounded border border-surface-variant">Hủy</button>
      <button type="button" value="confirm" class="h-9 px-4 rounded bg-primary text-on-primary">Xác nhận</button>
    </div>`;
  document.body.appendChild(node);
  node.addEventListener("click", (event) => {
    const button = event.target.closest("button[value]");
    if (!button) return;
    node.returnValue = button.getAttribute("value");
    node.close();
  });
  dialog = node;
  return node;
};

export const confirmAction = async (
  message,
  title = "Xác nhận",
) => {
  const node = ensureDialog();
  node.querySelector("#hrmConfirmTitle").textContent = title;
  node.querySelector("#hrmConfirmMessage").textContent = message || "";
  node.returnValue = "cancel";
  return new Promise((resolve) => {
    node.addEventListener(
      "close",
      () => resolve(node.returnValue === "confirm"),
      { once: true },
    );
    node.showModal();
  });
};
