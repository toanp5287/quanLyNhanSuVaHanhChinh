import myProfileHtml from "../../pages/my-profile.html?raw";

export const ensureViewMounted = () => {
  if (document.getElementById("myProfileRoot")) return true;

  const main = document.querySelector("main");
  if (!main) return false;

  const doc = new DOMParser().parseFromString(myProfileHtml, "text/html");
  const workspace = doc.querySelector("main > div");
  const contractViewerModal = doc.querySelector("#modal-my-contract-view");
  const modal = doc.querySelector("#modal-self-update");

  if (!workspace) return false;
  const faceModal = document.querySelector("#app #modal-faceid-enroll");
  if (faceModal) {
    document.querySelectorAll("body > #modal-faceid-enroll").forEach((modal) => modal.remove());
    document.body.appendChild(faceModal);
  }

  main.innerHTML = "";
  main.appendChild(document.importNode(workspace, true));
  if (contractViewerModal) {
    main.appendChild(document.importNode(contractViewerModal, true));
  }

  if (modal) {
    document.getElementById("modal-self-update")?.remove();
    document.body.appendChild(document.importNode(modal, true));
  }

  return true;
};
