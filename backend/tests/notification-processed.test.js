import test from "node:test";
import assert from "node:assert/strict";
import {
  findMissingReadyForLiquidationRequests,
  findStaleProcessedNotificationIds,
  isActiveBootstrapNotification,
  normalizeNotification,
  PROCESSED_INBOX_ONLY_TYPES,
  selectBootstrapPopups,
} from "../src/services/notifications/notification.service.js";

test("normalizeNotification forces processed/result types to INBOX_ONLY display_mode", () => {
  for (const type of PROCESSED_INBOX_ONLY_TYPES) {
    const normalized = normalizeNotification({
      id: 1,
      title: "Kết quả xử lý",
      message: "Đơn đã được xử lý",
      type,
      priority: "HIGH",
      display_mode: "MODAL",
      payload: JSON.stringify({ request_id: 99 }),
      is_read: 0,
      is_resolved: 0,
    });
    assert.equal(normalized.display_mode, "INBOX_ONLY");
    assert.deepEqual(normalized.payload, { request_id: 99 });
  }

  const actionable = normalizeNotification({
    id: 2,
    title: "Chờ duyệt",
    message: "Đơn chờ duyệt",
    type: "EMPLOYEE_REQUEST_PENDING_DIRECTOR",
    priority: "CRITICAL",
    display_mode: "MODAL",
    payload: { request_id: 100 },
    is_read: 0,
    is_resolved: 0,
  });
  assert.equal(actionable.display_mode, "MODAL");
});

test("findStaleProcessedNotificationIds detects already-processed employee requests", () => {
  const notifications = [
    {
      id: 10,
      type: "EMPLOYEE_REQUEST_PENDING",
      is_resolved: false,
      payload: { request_id: 1 },
    },
    {
      id: 11,
      type: "EMPLOYEE_REQUEST_PENDING_HR",
      is_resolved: false,
      payload: { request_id: 2 },
    },
    {
      id: 12,
      type: "EMPLOYEE_REQUEST_PENDING_DIRECTOR",
      is_resolved: false,
      payload: { request_id: 3 },
    },
    {
      id: 13,
      type: "EMPLOYEE_REQUEST_PENDING_DIRECTOR",
      is_resolved: false,
      payload: { request_id: 4 },
    },
    {
      id: 14,
      type: "EMPLOYEE_REQUEST_READY_FOR_LIQUIDATION",
      is_resolved: false,
      payload: { request_id: 5 },
    },
    {
      id: 15,
      type: "EMPLOYEE_REQUEST_READY_FOR_LIQUIDATION",
      is_resolved: false,
      payload: { request_id: 6 },
    },
  ];

  const requestsById = new Map([
    [1, { id: 1, status: "PENDING_HR", has_liquidation: false }],
    [2, { id: 2, status: "APPROVED", has_liquidation: false }],
    [3, { id: 3, status: "REJECTED", has_liquidation: false }],
    [4, { id: 4, status: "PENDING_DIRECTOR", has_liquidation: false }],
    [5, { id: 5, status: "APPROVED", has_liquidation: true }],
    [6, { id: 6, status: "APPROVED", has_liquidation: false }],
  ]);

  const stale = findStaleProcessedNotificationIds(
    notifications,
    { user_id: 1, role_id: "HR_ADMIN" },
    { requestsById },
  );

  assert.deepEqual(stale, [10, 11, 12, 14]);
});

test("findStaleProcessedNotificationIds handles liquidation role-specific HR_CHECK and ADMIN_CHECK", () => {
  const notifications = [
    {
      id: 20,
      type: "LIQUIDATION_PENDING_EMPLOYEE_HANDOVER",
      is_resolved: false,
      payload: { liquidation_id: 1 },
    },
    {
      id: 21,
      type: "LIQUIDATION_PENDING_HR",
      is_resolved: false,
      payload: { liquidation_id: 2 },
    },
    {
      id: 22,
      type: "LIQUIDATION_PENDING_HR",
      is_resolved: false,
      payload: { liquidation_id: 3 },
    },
    {
      id: 23,
      type: "LIQUIDATION_PENDING_DIRECTOR",
      is_resolved: false,
      payload: { liquidation_id: 4 },
    },
    {
      id: 24,
      type: "LIQUIDATION_PENDING_DIRECTOR",
      is_resolved: false,
      payload: { liquidation_id: 5 },
    },
  ];

  const liquidationsById = new Map([
    [1, { id: 1, status: "PENDING_HR", hr_checked: false, admin_checked: false }],
    [2, { id: 2, status: "PENDING_HR", hr_checked: true, admin_checked: false }],
    [3, { id: 3, status: "PENDING_HR", hr_checked: false, admin_checked: true }],
    [4, { id: 4, status: "COMPLETED", hr_checked: true, admin_checked: true }],
    [5, { id: 5, status: "PENDING_DIRECTOR", hr_checked: true, admin_checked: true }],
  ]);

  const staleForHr = findStaleProcessedNotificationIds(
    notifications,
    { user_id: 2, role_id: "HR_ADMIN" },
    { liquidationsById },
  );
  assert.deepEqual(staleForHr, [20, 21, 23]);

  const staleForOfficeAdmin = findStaleProcessedNotificationIds(
    notifications,
    { user_id: 3, role_id: "OFFICE_ADMIN" },
    { liquidationsById },
  );
  assert.deepEqual(staleForOfficeAdmin, [20, 22, 23]);
});

test("findStaleProcessedNotificationIds handles leave and overtime requests", () => {
  const notifications = [
    { id: 30, type: "LEAVE_PENDING", is_resolved: false, payload: { leave_request_id: 1 } },
    { id: 31, type: "LEAVE_PENDING", is_resolved: false, payload: { leave_request_id: 2 } },
    { id: 32, type: "OVERTIME_PENDING", is_resolved: false, payload: { overtime_request_id: 3 } },
    { id: 33, type: "OVERTIME_PENDING", is_resolved: false, payload: { overtime_request_id: 4 } },
    { id: 34, type: "OVERTIME_PENDING", is_resolved: true, payload: { overtime_request_id: 5 } },
  ];

  const leavesById = new Map([
    [1, { id: 1, status: "APPROVED" }],
    [2, { id: 2, status: "PENDING" }],
  ]);
  const overtimesById = new Map([
    [3, { id: 3, status: "REJECTED" }],
    [4, { id: 4, status: "PENDING" }],
    [5, { id: 5, status: "APPROVED" }],
  ]);

  const stale = findStaleProcessedNotificationIds(
    notifications,
    { user_id: 4, role_id: "MANAGER" },
    { leavesById, overtimesById },
  );
  assert.deepEqual(stale, [30, 32]);
});

test("isActiveBootstrapNotification keeps unresolved require_action items active even when read", () => {
  assert.equal(
    isActiveBootstrapNotification({
      id: 1,
      type: "EMPLOYEE_REQUEST_READY_FOR_LIQUIDATION",
      display_mode: "MODAL",
      require_action: true,
      is_read: true,
      is_resolved: false,
    }),
    true,
  );
  assert.equal(
    isActiveBootstrapNotification({
      id: 2,
      type: "EMPLOYEE_REQUEST_READY_FOR_LIQUIDATION",
      display_mode: "MODAL",
      require_action: true,
      is_read: true,
      is_resolved: true,
    }),
    false,
  );
  assert.equal(
    isActiveBootstrapNotification({
      id: 3,
      type: "GENERAL",
      display_mode: "TOAST",
      require_action: false,
      is_read: true,
      is_resolved: false,
    }),
    false,
  );
  assert.equal(
    isActiveBootstrapNotification({
      id: 4,
      type: "EMPLOYEE_REQUEST_RESULT",
      display_mode: "INBOX_ONLY",
      require_action: true,
      is_read: false,
      is_resolved: false,
    }),
    false,
  );
});

test("selectBootstrapPopups returns read-but-unresolved ready-for-liquidation alerts on login", () => {
  const notifications = [
    {
      id: 101,
      type: "EMPLOYEE_REQUEST_READY_FOR_LIQUIDATION",
      priority: "CRITICAL",
      display_mode: "MODAL",
      require_action: true,
      is_read: true,
      is_resolved: false,
    },
    {
      id: 102,
      type: "EMPLOYEE_REQUEST_READY_FOR_LIQUIDATION",
      priority: "CRITICAL",
      display_mode: "MODAL",
      require_action: true,
      is_read: true,
      is_resolved: true,
    },
    {
      id: 103,
      type: "EMPLOYEE_REQUEST_PENDING",
      priority: "HIGH",
      display_mode: "TOAST_STICKY",
      require_action: true,
      is_read: true,
      is_resolved: false,
    },
  ];

  const popups = selectBootstrapPopups(notifications);
  assert.equal(popups.startup_popup?.id, 101);
  assert.deepEqual(
    popups.blocking_alerts.map((item) => item.id),
    [101],
  );
  assert.deepEqual(
    popups.pending_actions.map((item) => item.id),
    [101, 103],
  );
});

test("findMissingReadyForLiquidationRequests detects approved resignations without unresolved HR notifications", () => {
  const pendingResignations = [
    { id: 60002, employee_name: "Hoàng Ngọc Trang" },
    { id: 30007, employee_name: "Nguyễn Quang Cường" },
    { id: 150003, employee_name: "Lê Ngọc Mai" },
  ];
  const existingNotifications = [
    {
      id: 1,
      type: "EMPLOYEE_REQUEST_READY_FOR_LIQUIDATION",
      is_resolved: 0,
      payload: { request_id: 30007 },
    },
    {
      id: 2,
      type: "EMPLOYEE_REQUEST_READY_FOR_LIQUIDATION",
      is_resolved: 1,
      payload: { request_id: 60002 },
    },
  ];

  const missing = findMissingReadyForLiquidationRequests(
    pendingResignations,
    existingNotifications,
  );
  assert.deepEqual(
    missing.map((item) => item.id),
    [60002, 150003],
  );
});
