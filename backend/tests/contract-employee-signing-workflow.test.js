import assert from "node:assert/strict";
import test from "node:test";
import {
  CONTRACT_STATUS_SYNC,
  canEditByApproval,
  deriveApprovalState,
  getSendToEmployeeReadiness,
  getSubmitReadiness,
  hasFileUpdateSinceActions,
} from "../src/services/contracts/contract-workflow-helpers.js";

test("DRAFT contract allows HR to send to employee, blocks direct Director submit", () => {
  const approval = deriveApprovalState([{ action: "CREATE" }], "DRAFT", {
    approval_status: "DRAFT",
  });
  assert.equal(approval.state, "DRAFT");
  assert.equal(canEditByApproval(approval), true);
  assert.equal(getSendToEmployeeReadiness(approval, []).allowed, true);

  const submitReadiness = getSubmitReadiness(approval, []);
  assert.equal(submitReadiness.allowed, false);
  assert.match(submitReadiness.reason, /nhân viên/i);
});

test("PENDING_EMPLOYEE_SIGN locks editing and blocks HR resubmit until employee signs", () => {
  const history = [{ action: "SEND_TO_EMPLOYEE" }, { action: "CREATE" }];
  const approval = deriveApprovalState(history, "DRAFT", {
    approval_status: "PENDING_EMPLOYEE_SIGN",
  });
  assert.equal(approval.state, "PENDING_EMPLOYEE_SIGN");
  assert.equal(canEditByApproval(approval), false);
  assert.equal(getSendToEmployeeReadiness(approval, history).allowed, false);
  assert.equal(getSubmitReadiness(approval, history).allowed, false);
});

test("EMPLOYEE_REVISION_REQUESTED allows edit and blocks resend until file is updated", () => {
  const staleHistory = [
    { action: "EMPLOYEE_REVISION_REQUEST", note: "Sai số CCCD", created_at: "2026-12-01 09:00:00" },
    { action: "SEND_TO_EMPLOYEE", created_at: "2026-12-01 08:30:00" },
  ];
  const staleApproval = deriveApprovalState(staleHistory, "DRAFT", {
    approval_status: "EMPLOYEE_REVISION_REQUESTED",
    revision_request: "Sai số CCCD",
  });
  assert.equal(staleApproval.state, "EMPLOYEE_REVISION_REQUESTED");
  assert.equal(staleApproval.revisionRequest, "Sai số CCCD");
  assert.equal(canEditByApproval(staleApproval), true);
  assert.equal(hasFileUpdateSinceActions(staleHistory, ["EMPLOYEE_REVISION_REQUEST"]), false);
  assert.equal(getSendToEmployeeReadiness(staleApproval, staleHistory).allowed, false);
  assert.equal(getSubmitReadiness(staleApproval, staleHistory).allowed, false);

  const reworkedHistory = [
    { action: "FILE_REPLACE", created_at: "2026-12-01 10:00:00" },
    ...staleHistory,
  ];
  const reworkedApproval = deriveApprovalState(reworkedHistory, "DRAFT", {
    approval_status: "DRAFT",
    revision_request: "Sai số CCCD",
  });
  assert.equal(reworkedApproval.state, "DRAFT");
  assert.equal(reworkedApproval.reworkRequired, true);
  assert.equal(reworkedApproval.reworkFromEmployee, true);
  assert.equal(hasFileUpdateSinceActions(reworkedHistory, ["EMPLOYEE_REVISION_REQUEST"]), true);
  assert.equal(getSendToEmployeeReadiness(reworkedApproval, reworkedHistory).allowed, true);
  assert.equal(getSubmitReadiness(reworkedApproval, reworkedHistory).allowed, false);
});

test("EMPLOYEE_SIGN unlocks submit-to-director readiness while locking further file edits", () => {
  const history = [
    { action: "EMPLOYEE_SIGN" },
    { action: "SEND_TO_EMPLOYEE" },
    { action: "CREATE" },
  ];
  const approval = deriveApprovalState(history, "DRAFT", {
    approval_status: "EMPLOYEE_SIGNED",
  });
  assert.equal(approval.state, "EMPLOYEE_SIGNED");
  assert.equal(canEditByApproval(approval), false);
  assert.equal(getSendToEmployeeReadiness(approval, history).allowed, false);
  assert.equal(getSubmitReadiness(approval, history).allowed, true);
});

test("Full flow finishes with Director approve and SIGN_OFFICIAL", () => {
  const submitted = deriveApprovalState([{ action: "SUBMIT_APPROVAL" }], "PENDING_APPROVAL", {});
  assert.equal(submitted.state, "PENDING_APPROVAL");
  assert.equal(getSubmitReadiness(submitted).allowed, false);

  const approved = deriveApprovalState([{ action: "DIRECTOR_APPROVE" }], "APPROVED", {});
  assert.equal(approved.state, "APPROVED");

  const signed = deriveApprovalState([{ action: "SIGN_OFFICIAL" }], "ACTIVE", {});
  assert.equal(signed.state, "SIGNED");
});

test("DIRECTOR_REJECT requires file update and employee re-sign before resubmit", () => {
  const rejectedHistory = [{ action: "DIRECTOR_REJECT", note: "Cập nhật phụ cấp" }];
  const rejected = deriveApprovalState(rejectedHistory, "REJECTED", {
    approval_status: "REJECTED",
    rejection_reason: "Sai phụ cấp",
    revision_request: "Cập nhật phụ cấp",
  });
  assert.equal(rejected.state, "REJECTED");
  assert.equal(canEditByApproval(rejected), true);
  assert.equal(getSendToEmployeeReadiness(rejected, rejectedHistory).allowed, false);
  assert.equal(getSubmitReadiness(rejected, rejectedHistory).allowed, false);

  const editedHistory = [{ action: "EDIT_SAVE_DOCX" }, ...rejectedHistory];
  const edited = deriveApprovalState(editedHistory, "DRAFT", { approval_status: "DRAFT" });
  assert.equal(getSendToEmployeeReadiness(edited, editedHistory).allowed, true);
  assert.equal(getSubmitReadiness(edited, editedHistory).allowed, false);
});

test("CONTRACT_STATUS_SYNC defines safe legacy mapping for new employee signing states", () => {
  for (const key of [
    "PENDING_EMPLOYEE_SIGN",
    "EMPLOYEE_REVISION_REQUESTED",
    "EMPLOYEE_SIGNED",
  ]) {
    assert.ok(CONTRACT_STATUS_SYNC[key], `Missing ${key} in CONTRACT_STATUS_SYNC`);
    assert.equal(CONTRACT_STATUS_SYNC[key].approvalStatus, key);
    assert.equal(CONTRACT_STATUS_SYNC[key].legacyStatus, "DRAFT");
  }
});
