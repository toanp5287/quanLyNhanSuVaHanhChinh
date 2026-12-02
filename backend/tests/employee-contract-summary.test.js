import test from "node:test";
import assert from "node:assert/strict";
import {
  pickCurrentContract,
  sanitizeContractForUser,
} from "../src/utils/employeeContractSummary.js";

test("pickCurrentContract prioritizes ACTIVE over newer CANCELLED contract", () => {
  const contracts = [
    {
      id: 120007,
      contract_code: "HD-2027-120002-01",
      contract_type: "FIXED_TERM",
      status: "CANCELLED",
      start_date: "2027-01-01",
    },
    {
      id: 66,
      contract_code: "HD-2026-0066",
      contract_type: "FIXED_TERM",
      status: "ACTIVE",
      start_date: "2026-11-01",
    },
  ];

  const picked = pickCurrentContract(contracts);
  assert.equal(picked?.id, 66);
  assert.equal(picked?.contract_code, "HD-2026-0066");
});

test("pickCurrentContract selects EXPIRING_SOON when no ACTIVE contract exists", () => {
  const picked = pickCurrentContract([
    { id: 1, contract_code: "HD-01", status: "TERMINATED", start_date: "2024-01-01" },
    { id: 2, contract_code: "HD-02", status: "EXPIRING_SOON", start_date: "2025-01-01" },
    { id: 3, contract_code: "HD-03", status: "EXPIRED", start_date: "2025-06-01" },
  ]);

  assert.equal(picked?.id, 2);
});

test("pickCurrentContract falls back to TERMINATED and returns null for empty list", () => {
  assert.equal(pickCurrentContract([]), null);
  assert.equal(pickCurrentContract(null), null);

  const terminated = pickCurrentContract([
    { id: 10, contract_code: "HD-OLD", status: "TERMINATED", start_date: "2021-09-01" },
    { id: 11, contract_code: "HD-CANCEL", status: "CANCELLED", start_date: "2026-01-01" },
  ]);
  assert.equal(terminated?.id, 10);
});

test("sanitizeContractForUser hides salary fields for OFFICE_ADMIN and SUPER_ADMIN", () => {
  const contract = {
    id: 66,
    contract_code: "HD-2026-0066",
    signed_salary: "8000000.00",
    insurance_salary: "6000000.00",
  };

  for (const role_id of ["OFFICE_ADMIN", "SUPER_ADMIN"]) {
    const sanitized = sanitizeContractForUser(contract, { role_id });
    assert.equal(sanitized.signed_salary, null);
    assert.equal(sanitized.insurance_salary, null);
    assert.equal(sanitized.contract_code, "HD-2026-0066");
  }

  for (const role_id of ["HR_ADMIN", "DIRECTOR", "MANAGER", "EMPLOYEE"]) {
    const sanitized = sanitizeContractForUser(contract, { role_id });
    assert.equal(sanitized.signed_salary, "8000000.00");
    assert.equal(sanitized.insurance_salary, "6000000.00");
  }
});
