import test from "node:test";
import assert from "node:assert/strict";
import { buildAttachmentResponseHeaders } from "../src/controllers/employee-requests/employeeRequests.controller.js";

test("buildAttachmentResponseHeaders sets attachment disposition and metadata for download mode", () => {
  const headers = buildAttachmentResponseHeaders(
    {
      file_name: "don-xin-nghi-viec.docx",
      mime_type:
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    },
    "download",
    10224,
  );

  assert.equal(
    headers["Content-Type"],
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  );
  assert.equal(headers["Content-Length"], "10224");
  assert.equal(headers["Cache-Control"], "no-store");
  assert.equal(
    headers["Content-Disposition"],
    `attachment; filename="don-xin-nghi-viec.docx"; filename*=UTF-8''don-xin-nghi-viec.docx`,
  );
});

test("buildAttachmentResponseHeaders uses inline disposition when disposition is omitted or inline", () => {
  const headersDefault = buildAttachmentResponseHeaders(
    { file_name: "ho-so.pdf", mime_type: "application/pdf" },
    undefined,
    512,
  );
  const headersInline = buildAttachmentResponseHeaders(
    { file_name: "ho-so.pdf", mime_type: "application/pdf" },
    "inline",
    512,
  );

  assert.match(headersDefault["Content-Disposition"], /^inline;/);
  assert.match(headersInline["Content-Disposition"], /^inline;/);
});

test("buildAttachmentResponseHeaders percent-encodes parentheses in RFC 5987 filename*", () => {
  const headers = buildAttachmentResponseHeaders(
    { file_name: "HRM (1).docx", mime_type: "application/octet-stream" },
    "download",
    22488,
  );

  assert.equal(
    headers["Content-Disposition"],
    `attachment; filename="HRM (1).docx"; filename*=UTF-8''HRM%20%281%29.docx`,
  );
});

test("buildAttachmentResponseHeaders sanitizes ASCII fallback and encodes Vietnamese UTF-8 filenames", () => {
  const headers = buildAttachmentResponseHeaders(
    {
      file_name: "Đơn xin nghỉ việc.docx",
      mime_type: "application/octet-stream",
    },
    "download",
    2048,
  );

  assert.equal(
    headers["Content-Disposition"],
    `attachment; filename="__n xin ngh_ vi_c.docx"; filename*=UTF-8''%C4%90%C6%A1n%20xin%20ngh%E1%BB%89%20vi%E1%BB%87c.docx`,
  );
});

test("buildAttachmentResponseHeaders falls back to application/octet-stream and safe default name", () => {
  const headers = buildAttachmentResponseHeaders(
    { file_name: "", mime_type: "" },
    "download",
    0,
  );

  assert.equal(headers["Content-Type"], "application/octet-stream");
  assert.equal(headers["Content-Length"], "0");
  assert.equal(headers["Cache-Control"], "no-store");
  assert.equal(
    headers["Content-Disposition"],
    `attachment; filename="file"; filename*=UTF-8''file`,
  );
});
