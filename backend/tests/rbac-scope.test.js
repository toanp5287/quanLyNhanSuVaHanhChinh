import assert from "node:assert/strict";
import test from "node:test";
import {
  buildScopeFilter,
  hasMinScope,
  requireMinScope,
  requirePermission,
} from "../src/middlewares/auth.middleware.js";

const mockRes = () => {
  const res = { statusCode: 200, body: null };
  res.status = (code) => {
    res.statusCode = code;
    return res;
  };
  res.json = (payload) => {
    res.body = payload;
    return res;
  };
  return res;
};

test("hasMinScope enforces SELF < DEPARTMENT < ALL hierarchy", () => {
  assert.equal(hasMinScope("SELF", "SELF"), true);
  assert.equal(hasMinScope("SELF", "DEPARTMENT"), false);
  assert.equal(hasMinScope("SELF", "ALL"), false);
  assert.equal(hasMinScope("DEPARTMENT", "SELF"), true);
  assert.equal(hasMinScope("DEPARTMENT", "DEPARTMENT"), true);
  assert.equal(hasMinScope("DEPARTMENT", "ALL"), false);
  assert.equal(hasMinScope("ALL", "DEPARTMENT"), true);
  assert.equal(hasMinScope("ALL", "ALL"), true);
});

test("buildScopeFilter maps SELF / DEPARTMENT / ALL cleanly", () => {
  assert.deepEqual(buildScopeFilter({ data_scope: "SELF", employee_id: 42 }), {
    scope: "SELF",
    employee_id: 42,
  });
  assert.deepEqual(
    buildScopeFilter({ data_scope: "DEPARTMENT", department_id: 7, employee_id: 42 }),
    {
      scope: "DEPARTMENT",
      department_id: 7,
      employee_id: 42,
    },
  );
  assert.deepEqual(buildScopeFilter({ data_scope: "ALL", employee_id: 1 }), {
    scope: "ALL",
  });
});

test("requirePermission with minScope blocks SELF even if permission exists", () => {
  const mw = requirePermission("ATT.VIEW", { minScope: "DEPARTMENT" });
  const req = {
    user: { data_scope: "SELF", permissions: ["ATT.VIEW"] },
  };
  const res = mockRes();
  let nextCalled = false;
  mw(req, res, () => {
    nextCalled = true;
  });
  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 403);
  assert.equal(res.body?.code, "INSUFFICIENT_SCOPE");
});

test("requireMinScope allows DEPARTMENT and blocks SELF", () => {
  const mw = requireMinScope("DEPARTMENT");
  const resBlocked = mockRes();
  let blockedNext = false;
  mw({ user: { data_scope: "SELF" } }, resBlocked, () => {
    blockedNext = true;
  });
  assert.equal(blockedNext, false);
  assert.equal(resBlocked.statusCode, 403);

  const resAllowed = mockRes();
  let allowedNext = false;
  mw({ user: { data_scope: "DEPARTMENT" } }, resAllowed, () => {
    allowedNext = true;
  });
  assert.equal(allowedNext, true);
});
