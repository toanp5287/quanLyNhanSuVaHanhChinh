import assert from "node:assert/strict";
import net from "node:net";
import test from "node:test";
import express from "express";
import jwt from "jsonwebtoken";
import { db } from "../src/config/database.js";
import routerRecruitment from "../src/routes/recruitment.router.js";

/**
 * Lightweight local SMTP server so Nodemailer executes a real SMTP handshake
 * and transmits real MIME messages without touching any external mail server.
 */
const startMockSmtpServer = ({ failAuth = false } = {}) =>
  new Promise((resolve, reject) => {
    const received = [];
    const server = net.createServer((socket) => {
      let buffer = "";
      let inData = false;
      let current = { from: "", to: [], raw: "" };

      const send = (line) => socket.write(`${line}\r\n`);
      send("220 localhost ESMTP MockSMTP");

      socket.on("data", (chunk) => {
        buffer += chunk.toString("utf8");
        while (true) {
          if (inData) {
            const endIdx = buffer.indexOf("\r\n.\r\n");
            if (endIdx === -1) break;
            current.raw += buffer.slice(0, endIdx);
            buffer = buffer.slice(endIdx + 5);
            inData = false;
            received.push({ ...current, to: [...current.to] });
            current = { from: "", to: [], raw: "" };
            send("250 2.0.0 OK queued");
            continue;
          }

          const lineEnd = buffer.indexOf("\r\n");
          if (lineEnd === -1) break;
          const line = buffer.slice(0, lineEnd);
          buffer = buffer.slice(lineEnd + 2);
          const upper = line.toUpperCase();

          if (upper.startsWith("EHLO") || upper.startsWith("HELO")) {
            send("250-localhost");
            send("250 AUTH PLAIN LOGIN");
          } else if (upper.startsWith("AUTH PLAIN")) {
            if (failAuth) {
              send("535 5.7.8 Username and Password not accepted");
            } else {
              send("235 2.7.0 Authentication successful");
            }
          } else if (upper.startsWith("AUTH LOGIN")) {
            send("334 VXNlcm5hbWU6");
          } else if (upper.startsWith("MAIL FROM:")) {
            current.from = line.slice(10).trim();
            send("250 2.1.0 OK");
          } else if (upper.startsWith("RCPT TO:")) {
            current.to.push(line.slice(8).trim().replace(/^<|>$/g, ""));
            send("250 2.1.5 OK");
          } else if (upper === "DATA") {
            inData = true;
            send("354 End data with <CR><LF>.<CR><LF>");
          } else if (upper === "RSET") {
            current = { from: "", to: [], raw: "" };
            send("250 OK");
          } else if (upper === "QUIT") {
            send("221 Bye");
            socket.end();
          } else if (failAuth) {
            send("535 5.7.8 Username and Password not accepted");
          } else {
            send("235 2.7.0 Authentication successful");
          }
        }
      });
    });

    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({
        port: addr.port,
        received,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });

const createFakeRecruitmentDb = (seedCandidates) => {
  const candidates = seedCandidates.map((c) => ({ ...c }));
  const queryStub = async (sql, params = []) => {
    const normalized = String(sql).replace(/\s+/g, " ").trim();

    if (/INFORMATION_SCHEMA\.(COLUMNS|STATISTICS|TABLE_CONSTRAINTS)/i.test(normalized)) {
      return [[{ total: 1 }], []];
    }
    if (/^(CREATE TABLE|ALTER TABLE)/i.test(normalized)) {
      return [{ affectedRows: 0 }, []];
    }

    if (/FROM attendance_network_settings/i.test(normalized)) {
      return [[], []];
    }

    // Auth middleware: users lookup
    if (/FROM users u/i.test(normalized)) {
      const uid = Number(params[0]);
      if (uid === 1) {
        return [[{ user_id: 1, employee_id: 1, role_id: "HR_ADMIN", is_active: 1, department_id: 1, data_scope: "ALL" }], []];
      }
      if (uid === 2) {
        return [[{ user_id: 2, employee_id: 2, role_id: "EMPLOYEE", is_active: 1, department_id: 1, data_scope: "SELF" }], []];
      }
      return [[], []];
    }

    // Auth middleware: permissions lookup
    if (/FROM role_permissions/i.test(normalized) || /permission/i.test(normalized)) {
      const roleId = String(params[0] || "").toUpperCase();
      if (roleId === "HR_ADMIN") {
        return [[{ code: "REC.MANAGE", permission_code: "REC.MANAGE" }], []];
      }
      return [[], []];
    }

    // SELECT candidates by IN (...)
    if (/^SELECT c\.id, c\.job_post_id.*FROM candidates c/i.test(normalized) && /WHERE c\.id IN/i.test(normalized)) {
      const idSet = new Set(params.map(Number));
      const matched = candidates
        .filter((c) => idSet.has(c.id))
        .sort((a, b) => (b.ai_score ?? -1) - (a.ai_score ?? -1) || a.id - b.id);
      return [matched.map((c) => ({ ...c })), []];
    }

    // SELECT candidates by screening & ai_score > ?
    if (/^SELECT c\.id, c\.job_post_id.*FROM candidates c/i.test(normalized) && /c\.ai_score > \?/i.test(normalized)) {
      const minScore = Number(params[0]);
      const jobPostId = params.length > 1 ? Number(params[1]) : null;
      const matched = candidates
        .filter(
          (c) =>
            c.status === "screening" &&
            c.ai_score !== null &&
            Number(c.ai_score) > minScore &&
            (!jobPostId || c.job_post_id === jobPostId),
        )
        .sort((a, b) => b.ai_score - a.ai_score || a.id - b.id);
      return [matched.map((c) => ({ ...c })), []];
    }

    // UPDATE candidates SET status = 'interviewing' ... WHERE id = ?
    if (/^UPDATE candidates SET status = 'interviewing'/i.test(normalized)) {
      const [interviewAt, interviewMode, interviewLocation, interviewer, note, id] = params;
      const target = candidates.find((c) => c.id === Number(id));
      if (target) {
        target.status = "interviewing";
        target.interview_at = interviewAt;
        target.interview_mode = interviewMode;
        target.interview_location = interviewLocation;
        target.interview_interviewer = interviewer;
        target.interview_note = note;
        target.interview_invited_at = "2026-12-12 09:00:00";
      }
      return [{ affectedRows: target ? 1 : 0 }, []];
    }

    throw new Error(`Unexpected SQL in test stub: ${normalized}`);
  };

  return { candidates, queryStub };
};

test("Recruitment Bulk Interview Email E2E (Express + JWT + Service + Real Nodemailer SMTP)", async (t) => {
  const originalQuery = db.query.bind(db);
  const originalEnv = {
    JWT_SECRET: process.env.JWT_SECRET,
    MAIL_HOST: process.env.MAIL_HOST,
    MAIL_PORT: process.env.MAIL_PORT,
    MAIL_SECURE: process.env.MAIL_SECURE,
    MAIL_USER: process.env.MAIL_USER,
    MAIL_PASS: process.env.MAIL_PASS,
    MAIL_FROM_NAME: process.env.MAIL_FROM_NAME,
  };

  const smtp = await startMockSmtpServer();
  process.env.JWT_SECRET = "test-jwt-secret-e2e";
  process.env.MAIL_HOST = "127.0.0.1";
  process.env.MAIL_PORT = String(smtp.port);
  process.env.MAIL_SECURE = "false";
  process.env.MAIL_USER = "tuyendung@company.test";
  process.env.MAIL_PASS = "test-app-password";
  process.env.MAIL_FROM_NAME = "Phòng Tuyển Dụng Test";

  const seed = [
    {
      id: 101,
      job_post_id: 1,
      full_name: "Nguyễn Minh Anh",
      email: "minhanh@example.com",
      ai_score: 92,
      status: "screening",
      job_title: "Senior Node.js Engineer",
      job_department: "Phòng Kỹ thuật",
    },
    {
      id: 102,
      job_post_id: 1,
      full_name: "Trần Bảo Long",
      email: "baolong@example.com",
      ai_score: 85,
      status: "screening",
      job_title: "Senior Node.js Engineer",
      job_department: "Phòng Kỹ thuật",
    },
    {
      id: 103,
      job_post_id: 1,
      full_name: "Lê Thu Hà",
      email: "",
      ai_score: 88,
      status: "screening",
      job_title: "Senior Node.js Engineer",
      job_department: "Phòng Kỹ thuật",
    },
    {
      id: 104,
      job_post_id: 1,
      full_name: "Phạm Quốc Khánh",
      email: "quockhanh@example.com",
      ai_score: 80,
      status: "screening",
      job_title: "Senior Node.js Engineer",
      job_department: "Phòng Kỹ thuật",
    },
    {
      id: 105,
      job_post_id: 1,
      full_name: "Đỗ Lan Chi",
      email: "lanchi@example.com",
      ai_score: 74,
      status: "screening",
      job_title: "Senior Node.js Engineer",
      job_department: "Phòng Kỹ thuật",
    },
    {
      id: 106,
      job_post_id: 1,
      full_name: "Võ Hoàng Nam",
      email: "hoangnam@example.com",
      ai_score: 95,
      status: "interviewing",
      job_title: "Senior Node.js Engineer",
      job_department: "Phòng Kỹ thuật",
    },
  ];

  const fakeDb = createFakeRecruitmentDb(seed);
  db.query = fakeDb.queryStub;

  const app = express();
  app.use(express.json());
  app.use("/api/recruitment", routerRecruitment);

  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const hrToken = jwt.sign(
    { user_id: 1, employee_id: 1, role_id: "HR_ADMIN", permissions: ["REC.MANAGE"] },
    process.env.JWT_SECRET,
  );
  const employeeToken = jwt.sign(
    { user_id: 2, employee_id: 2, role_id: "EMPLOYEE", permissions: [] },
    process.env.JWT_SECRET,
  );

  t.after(async () => {
    db.query = originalQuery;
    Object.entries(originalEnv).forEach(([k, v]) => {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    });
    await new Promise((r) => server.close(r));
    await smtp.close();
  });

  // 1. Authorization: EMPLOYEE cannot access bulk invite
  {
    const res = await fetch(`${baseUrl}/api/recruitment/candidates/bulk-invite-interview`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${employeeToken}`,
      },
      body: JSON.stringify({}),
    });
    assert.equal(res.status, 403);
  }

  // 2. Validation: missing required interview location returns 400
  {
    const res = await fetch(`${baseUrl}/api/recruitment/candidates/bulk-invite-interview`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${hrToken}`,
      },
      body: JSON.stringify({
        interview_date: "2026-12-15",
        interview_time: "09:30",
        interview_mode: "online",
        interview_location: "",
      }),
    });
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.success, false);
    assert.match(body.message, /Link/i);
  }

  // 3. Default AI > 80 bulk send (no candidate_ids):
  // Should send to 101 (92) & 102 (85), skip 103 (88, missing email),
  // ignore 104 (score=80), 105 (score=74), and 106 (already interviewing).
  {
    const res = await fetch(`${baseUrl}/api/recruitment/candidates/bulk-invite-interview`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${hrToken}`,
      },
      body: JSON.stringify({
        interview_date: "2026-12-15",
        interview_time: "09:30",
        interview_mode: "online",
        interview_location: "https://meet.google.com/abc-defg-hij",
        interviewer: "Chị Lan - HR",
        note: "Vui lòng vào sớm 5 phút",
      }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.success, true);
    assert.equal(body.summary.sent_count, 2);
    assert.equal(body.summary.skipped_count, 1);
    assert.equal(body.summary.failed_count, 0);
    assert.deepEqual(
      body.sent.map((x) => x.id),
      [101, 102],
    );
    assert.equal(body.skipped[0].id, 103);

    // Verify real SMTP received 2 personalized emails
    assert.equal(smtp.received.length, 2);
    assert.deepEqual(
      smtp.received.map((m) => m.to[0]),
      ["minhanh@example.com", "baolong@example.com"],
    );
    const unfoldedRaw = smtp.received[0].raw.replace(/=\r?\n/g, "");
    assert.match(unfoldedRaw, /https:\/\/meet\.google\.com\/abc-defg-hij/);

    // Verify DB state transitioned to interviewing for 101 & 102 only
    const c101 = fakeDb.candidates.find((c) => c.id === 101);
    const c102 = fakeDb.candidates.find((c) => c.id === 102);
    const c103 = fakeDb.candidates.find((c) => c.id === 103);
    const c104 = fakeDb.candidates.find((c) => c.id === 104);
    assert.equal(c101.status, "interviewing");
    assert.equal(c101.interview_at, "2026-12-15 09:30:00");
    assert.equal(c102.status, "interviewing");
    assert.equal(c103.status, "screening");
    assert.equal(c104.status, "screening");
  }

  // 4. Unified queue with skip_score_filter: true (manually added <= 80 candidates 104 & 105 + already-interviewing 106)
  {
    const res = await fetch(`${baseUrl}/api/recruitment/candidates/bulk-invite-interview`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${hrToken}`,
      },
      body: JSON.stringify({
        skip_score_filter: true,
        candidate_ids: [104, 105, 106],
        interview_date: "2026-12-16",
        interview_time: "14:00",
        interview_mode: "offline",
        interview_location: "Phòng họp tầng 5, Tòa nhà ABC",
        interviewer: "Anh Hùng - Tech Lead",
      }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.success, true);
    assert.equal(body.summary.sent_count, 2);
    assert.equal(body.summary.skipped_count, 1);
    assert.deepEqual(
      body.sent.map((x) => x.id),
      [104, 105],
    );
    assert.equal(body.skipped[0].id, 106);

    // Total SMTP emails received should now be 4
    assert.equal(smtp.received.length, 4);
    assert.deepEqual(
      smtp.received.slice(2).map((m) => m.to[0]),
      ["quockhanh@example.com", "lanchi@example.com"],
    );
    assert.equal(fakeDb.candidates.find((c) => c.id === 104).status, "interviewing");
    assert.equal(fakeDb.candidates.find((c) => c.id === 105).status, "interviewing");
  }

  // 5. SMTP Auth failure aborts cleanly with 502
  {
    const badSmtp = await startMockSmtpServer({ failAuth: true });
    process.env.MAIL_PORT = String(badSmtp.port);
    fakeDb.candidates.push({
      id: 107,
      job_post_id: 1,
      full_name: "Bùi Thanh Tùng",
      email: "thanhtung@example.com",
      ai_score: 91,
      status: "screening",
      job_title: "Senior Node.js Engineer",
      job_department: "Phòng Kỹ thuật",
    });

    try {
      const res = await fetch(`${baseUrl}/api/recruitment/candidates/bulk-invite-interview`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${hrToken}`,
        },
        body: JSON.stringify({
          candidate_ids: [107],
          skip_score_filter: true,
          interview_date: "2026-12-17",
          interview_time: "10:00",
          interview_mode: "offline",
          interview_location: "Văn phòng công ty",
        }),
      });
      assert.equal(res.status, 502);
      const body = await res.json();
      assert.equal(body.success, false);
      assert.match(body.message, /App Password|SMTP/i);
      assert.equal(fakeDb.candidates.find((c) => c.id === 107).status, "screening");
    } finally {
      await badSmtp.close();
    }
  }
});
