import assert from "node:assert/strict";
import test, { after } from "node:test";
import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { db } from "../src/config/database.js";
import * as evalSvc from "../src/services/evaluation/evaluation.service.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, "../.env") });

// Người dùng thật từ DB:
// - HR/Admin: user_id=1, employee_id=7 (SUPER_ADMIN)
// - Manager Phòng 3: user_id=6, employee_id=5, department_id=3 (MANAGER)
// - Employee Phòng 3: user_id=7, employee_id=6, department_id=3 (EMPLOYEE)
// - Employee 2 Phòng 3: user_id=10, employee_id=10, department_id=3 (EMPLOYEE)
const ADMIN_USER = { user_id: 1, employee_id: 7, department_id: 3, role_id: "SUPER_ADMIN", data_scope: "ALL" };
const MANAGER_USER = { user_id: 6, employee_id: 5, department_id: 3, role_id: "MANAGER", data_scope: "DEPARTMENT" };
const EMP_USER = { user_id: 7, employee_id: 6, department_id: 3, role_id: "EMPLOYEE", data_scope: "SELF" };

const SUFFIX = Date.now().toString().slice(-6);
const created = {
  templateId: null,
  cycleId: null,
  disciplineId: null,
  recordIds: [],
};

after(async () => {
  try {
    if (created.disciplineId) {
      await db.query("DELETE FROM rewards_disciplines WHERE id = ?", [created.disciplineId]);
    }
    if (created.cycleId) {
      await db.query("DELETE FROM evaluation_cycles WHERE id = ?", [created.cycleId]);
    }
    if (created.templateId) {
      await db.query("DELETE FROM evaluation_templates WHERE id = ?", [created.templateId]);
    }
  } finally {
    await db.end();
  }
});

test("Anti-Gaming Engine E2E — Thiết lập kỳ & kiểm chứng đủ 6 kịch bản chống lách", async (t) => {
  // Chuẩn bị Template + Cycle + 2 phiếu đánh giá (NV 6 và NV 10 thuộc Phòng 3)
  const tpl = await evalSvc.createTemplate(ADMIN_USER, {
    template_code: `TEST_TPL_${SUFFIX}`,
    name: `Template Test Chống Lách ${SUFFIX}`,
    department_id: 3,
    hard_gate_min_discipline: 75,
    evidence_score_threshold: 85,
    weights: [
      { pillar_type: "BAU", weight_percent: 25 },
      { pillar_type: "PROJECT_OKR", weight_percent: 25 },
      { pillar_type: "BUSINESS_OUTPUT", weight_percent: 20 },
      { pillar_type: "DISCIPLINE", weight_percent: 15 },
      { pillar_type: "COMPETENCY", weight_percent: 15 },
    ],
  });
  created.templateId = tpl.id;

  const cyc = await evalSvc.createCycle(ADMIN_USER, {
    cycle_code: `TEST_CYC_${SUFFIX}`,
    name: `Kỳ Test Chống Lách ${SUFFIX}`,
    cycle_type: "QUARTERLY",
    start_date: "2026-07-01",
    end_date: "2026-09-30",
    department_kpis: [
      // Kịch bản 4: Phòng 3 chỉ đạt KPI 75%
      { department_id: 3, kpi_target_percent: 100, kpi_achieved_percent: 75 },
    ],
  });
  created.cycleId = cyc.id;

  const insertRecord = async (employeeId) => {
    const [ins] = await db.query(
      `INSERT INTO evaluation_records
         (cycle_id, employee_id, department_id, template_id, reviewer_id, status)
       VALUES (?, ?, 3, ?, 5, 'GOAL_SETTING')`,
      [cyc.id, employeeId, tpl.id],
    );
    const recId = ins.insertId;
    created.recordIds.push(recId);
    await db.query(
      `INSERT INTO evaluation_items (record_id, pillar_type, title, difficulty_weight, is_system_pulled)
       VALUES
         (?, 'BAU', 'Vận hành hệ thống ổn định', 1.00, 0),
         (?, 'PROJECT_OKR', 'Hoàn thành dự án trọng điểm', 1.00, 0),
         (?, 'BUSINESS_OUTPUT', 'Tối ưu chi phí hạ tầng', 1.00, 0),
         (?, 'COMPETENCY', 'Năng lực kiến trúc & mentoring', 1.00, 0)`,
      [recId, recId, recId, recId],
    );
    await evalSvc.syncRecordSystemData(recId);
    return recId;
  };

  const recEmp6Id = await insertRecord(6);
  const recEmp10Id = await insertRecord(10);

  // KỊCH BẢN 1: Chấm điểm >= 85 không có bằng chứng -> Bị chặn 400
  await t.test("1. Evidence Guard: Chấm điểm >= 85 không có evidence_urls -> Bị chặn 400", async () => {
    const detail = await evalSvc.getRecordDetail(EMP_USER, recEmp6Id);
    const editable = detail.items.filter((i) => !i.is_system_pulled);

    await assert.rejects(
      () =>
        evalSvc.submitSelfAssessment(EMP_USER, recEmp6Id, {
          items: editable.map((i) => ({
            id: i.id,
            self_score: 92,
            evidence_urls: [],
          })),
          self_summary: "Tự chấm cao không đính kèm bằng chứng",
        }),
      (err) => err.status === 400 && err.code === "EVIDENCE_REQUIRED",
    );

    // Khi đính kèm đầy đủ bằng chứng -> nộp thành công
    const submitted = await evalSvc.submitSelfAssessment(EMP_USER, recEmp6Id, {
      items: editable.map((i) => ({
        id: i.id,
        self_score: 94,
        evidence_urls: [`https://jira.company.vn/browse/HRM-${i.id}`],
      })),
      self_summary: "Đã đính kèm đầy đủ bằng chứng nghiệm thu",
    });
    assert.equal(submitted.record.status, "SELF_SUBMITTED");
  });

  // KỊCH BẢN 3: Blind Review — Quản lý xem phiếu trước khi chấm nháp -> KHÔNG thấy self_score
  await t.test("3. Blind Review: Quản lý xem phiếu trước khi nộp MANAGER_DRAFT -> Ẩn self_score & 360°", async () => {
    const blindView = await evalSvc.getRecordDetail(MANAGER_USER, recEmp6Id);
    assert.equal(blindView.blind_review_active, true);
    assert.equal(blindView.record.self_total_score, null);
    assert.equal(blindView.feedback360.hidden, true);
    for (const item of blindView.items) {
      assert.equal(item.self_score, null);
    }

    // Quản lý nộp bản chấm nháp (kèm bằng chứng) -> Mở khóa đối chiếu
    const editable = blindView.items.filter((i) => !i.is_system_pulled);
    const afterDraft = await evalSvc.submitManagerDraft(MANAGER_USER, recEmp6Id, {
      items: editable.map((i) => ({
        id: i.id,
        manager_score: 95,
        evidence_urls: [`https://jira.company.vn/browse/HRM-${i.id}`],
      })),
      manager_summary: "Chấm nháp độc lập đạt 95đ",
    });
    assert.equal(afterDraft.blind_review_active, false);
    assert.equal(afterDraft.record.status, "MANAGER_DRAFT");
    assert.ok(afterDraft.record.self_total_score > 0);
  });

  // KỊCH BẢN 2: Hard Knock-out Gate — Vi phạm kỷ luật nặng dù chuyên môn 95 -> Khóa trần hạng B
  await t.test("2. Hard Knock-out Gate: Kỷ luật nặng dù chuyên môn 95đ -> Khóa trần hạng B & loại khỏi khen thưởng", async () => {
    const [discIns] = await db.query(
      `INSERT INTO rewards_disciplines
         (decision_code, employee_id, record_type, title, reason, amount, applied_month, decision_date, status)
       VALUES (?, 10, 'DISCIPLINE', 'Kỷ luật cảnh cáo nặng vi phạm bảo mật', 'Vi phạm quy chế vận hành trong kỳ test', 2000000, '2026-08', '2026-08-15', 'APPROVED')`,
      [`KL-TEST-${SUFFIX}`],
    );
    created.disciplineId = discIns.insertId;

    await evalSvc.syncRecordSystemData(recEmp10Id);
    const detail = await evalSvc.getRecordDetail(ADMIN_USER, recEmp10Id);
    const editable = detail.items.filter((i) => !i.is_system_pulled);

    // Chấm chuyên môn 95đ cho cả 4 trụ cột
    const afterDraft = await evalSvc.submitManagerDraft(MANAGER_USER, recEmp10Id, {
      items: editable.map((i) => ({
        id: i.id,
        manager_score: 95,
        evidence_urls: [`https://jira.company.vn/browse/TEST-${i.id}`],
      })),
      manager_summary: "Chuyên môn rất tốt 95đ",
    });

    assert.ok(afterDraft.record.discipline_score < 75, "Điểm kỷ luật phải < 75");
    assert.equal(afterDraft.record.hard_gate_capped_grade, "B");
    assert.equal(afterDraft.record.final_grade, "B");

    // Kiểm tra luồng Khen thưởng: NV 10 bị chặn do Hard Gate
    const rewards = await evalSvc.getRewardProposals(cyc.id);
    const emp10Reward = rewards.find((r) => Number(r.employee_id) === 10);
    assert.equal(emp10Reward.blocked_by_hard_gate, true);
    assert.equal(emp10Reward.eligible_for_reward, false);
  });

  // KỊCH BẢN 4: Anomaly Flags — Phòng đạt KPI 75% nhưng điểm TB phòng >= 92 -> Tự động bật DEPT_SCORE_INFLATION
  await t.test("4. Anomaly Flags: Phòng KPI 75% nhưng điểm TB > 90 -> Tự động bật cờ DEPT_SCORE_INFLATION", async () => {
    // Hiệu chuẩn tạm hoặc đảm bảo điểm TB phòng > 90 (recEmp6 ~ 95.75, recEmp10 ~ 90.5 => TB ~ 93.1 > 75 + 15)
    const board = await evalSvc.getCalibrationBoard(ADMIN_USER, { cycle_id: cyc.id, department_id: 3 });
    const dept3 = board.department_summaries.find((d) => Number(d.department_id) === 3);
    assert.ok(dept3.deptAvgScore - dept3.kpiAchieved > 15, `Expected gap > 15, got ${dept3.deptAvgScore} vs ${dept3.kpiAchieved}`);
    assert.equal(dept3.inflated, true);

    const rec6 = board.records.find((r) => Number(r.id) === recEmp6Id);
    assert.ok(
      rec6.anomaly_flags.some((f) => f.code === "DEPT_SCORE_INFLATION"),
      "Phải có cờ DEPT_SCORE_INFLATION trong anomaly_flags",
    );
  });

  // KỊCH BẢN 5: Calibration Audit Log — Lý do < 50 ký tự bị chặn 400; đủ >= 50 ký tự ghi vào evaluation_calibration_logs
  await t.test("5. Calibration Audit Log: Lý do < 50 ký tự -> 400; đủ >= 50 ký tự -> Ghi log truy vết", async () => {
    await assert.rejects(
      () =>
        evalSvc.calibrateRecord(ADMIN_USER, recEmp6Id, {
          calibrated_score: 88,
          reason: "Lý do quá ngắn",
        }),
      (err) => err.status === 400 && err.code === "CALIBRATION_REASON_TOO_SHORT",
    );

    const validReason =
      "Hội đồng hiệu chuẩn điều chỉnh giảm nhẹ do KPI chung toàn phòng đạt 75%, căn cứ đối chiếu sản lượng thực tế và biên bản họp ngày 30/09.";
    const calRes = await evalSvc.calibrateRecord(ADMIN_USER, recEmp6Id, {
      calibrated_score: 88,
      reason: validReason,
    });
    assert.equal(calRes.new_score, 88);
    assert.equal(calRes.new_grade, "A");

    const [[logRow]] = await db.query(
      "SELECT * FROM evaluation_calibration_logs WHERE id = ?",
      [calRes.calibration_log_id],
    );
    assert.ok(logRow, "Bản ghi log hiệu chuẩn phải tồn tại trong DB");
    assert.equal(Number(logRow.new_score), 88);
    assert.equal(logRow.reason, validReason);
  });

  // KỊCH BẢN 6: Immutability — Sửa phiếu sau khi FINALIZED -> Bị chặn 409 Conflict
  await t.test("6. Immutability: Sửa phiếu sau khi FINALIZED -> Bị chặn 409 Conflict", async () => {
    const fin = await evalSvc.finalizeRecord(ADMIN_USER, recEmp6Id);
    assert.equal(fin.status, "FINALIZED");
    assert.equal(fin.is_payout_locked, true);

    const [[row]] = await db.query(
      "SELECT status, is_payout_locked, snapshot_json FROM evaluation_records WHERE id = ?",
      [recEmp6Id],
    );
    assert.equal(row.status, "FINALIZED");
    assert.equal(Number(row.is_payout_locked), 1);
    assert.ok(row.snapshot_json && row.snapshot_json.length > 50, "snapshot_json phải được đóng băng");

    await assert.rejects(
      () =>
        evalSvc.calibrateRecord(ADMIN_USER, recEmp6Id, {
          calibrated_score: 99,
          reason: "Cố tình sửa phiếu đã chốt sổ với lý do dài hơn 50 ký tự để kiểm tra khóa bất biến.",
        }),
      (err) => err.status === 409 && err.code === "RECORD_IMMUTABLE",
    );

    await assert.rejects(
      () =>
        evalSvc.submitManagerDraft(MANAGER_USER, recEmp6Id, {
          items: [{ id: 1, manager_score: 80 }],
        }),
      (err) => err.status === 409 && err.code === "RECORD_IMMUTABLE",
    );
  });
});
