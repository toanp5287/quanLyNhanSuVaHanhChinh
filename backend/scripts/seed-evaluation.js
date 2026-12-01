import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { db } from "../src/config/database.js";
import {
  createCycle,
  createTemplate,
  initializeCycleRecords,
  syncRecordSystemData,
} from "../src/services/evaluation/evaluation.service.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, "../.env") });

const ADMIN_ACTOR = {
  user_id: 1,
  employee_id: 7,
  role_id: "SUPER_ADMIN",
  data_scope: "ALL",
};

const run = async () => {
  console.log("=== Bắt đầu Seed dữ liệu mẫu Module Đánh giá nhân sự (Anti-Gaming) ===");

  // 1. Seed 3 Template theo phòng ban (Kỹ thuật, Hành chính - Nhân sự, Kinh doanh)
  const templatesToSeed = [
    {
      template_code: "TPL_TECH_2026",
      name: "Khung đánh giá Khối Kỹ thuật & Phần mềm 2026",
      description: "Trọng tâm Dự án OKR (40%) và Năng lực chuyên môn, kỷ luật kéo tự động.",
      department_id: 3,
      hard_gate_min_discipline: 75,
      evidence_score_threshold: 85,
      weights: [
        { pillar_type: "BAU", weight_percent: 20, description: "Vận hành hệ thống, xử lý sự cố" },
        { pillar_type: "PROJECT_OKR", weight_percent: 40, description: "Dự án & Sprint VERIFIED_DONE" },
        { pillar_type: "BUSINESS_OUTPUT", weight_percent: 10, description: "Hiệu quả tối ưu chi phí/hệ thống" },
        { pillar_type: "DISCIPLINE", weight_percent: 15, description: "Chuyên cần & Kỷ luật (Read-only)" },
        { pillar_type: "COMPETENCY", weight_percent: 15, description: "Năng lực kỹ thuật BARS & Sáng kiến" },
      ],
    },
    {
      template_code: "TPL_HR_ADMIN_2026",
      name: "Khung đánh giá Khối Hành chính – Nhân sự 2026",
      description: "Trọng tâm vận hành chuẩn xác (BAU 40%) và kỷ luật tuân thủ quy trình (20%).",
      department_id: 2,
      hard_gate_min_discipline: 75,
      evidence_score_threshold: 85,
      weights: [
        { pillar_type: "BAU", weight_percent: 40, description: "Vận hành nhân sự, hồ sơ, hành chính" },
        { pillar_type: "PROJECT_OKR", weight_percent: 20, description: "Dự án cải tiến quy trình nội bộ" },
        { pillar_type: "BUSINESS_OUTPUT", weight_percent: 5, description: "Tối ưu ngân sách hành chính" },
        { pillar_type: "DISCIPLINE", weight_percent: 20, description: "Chuyên cần & Kỷ luật (Read-only)" },
        { pillar_type: "COMPETENCY", weight_percent: 15, description: "Năng lực dịch vụ nội bộ & Sáng kiến" },
      ],
    },
    {
      template_code: "TPL_SALES_2026",
      name: "Khung đánh giá Khối Kinh doanh & Thương mại 2026",
      description: "Trọng tâm đầu ra doanh số (45%) kết hợp kỷ luật và chăm sóc khách hàng.",
      department_id: 4,
      hard_gate_min_discipline: 75,
      evidence_score_threshold: 85,
      weights: [
        { pillar_type: "BAU", weight_percent: 15, description: "Chăm sóc khách hàng & CRM" },
        { pillar_type: "PROJECT_OKR", weight_percent: 15, description: "Mở rộng thị trường & Chiến dịch" },
        { pillar_type: "BUSINESS_OUTPUT", weight_percent: 45, description: "Doanh số & Hợp đồng ký mới" },
        { pillar_type: "DISCIPLINE", weight_percent: 10, description: "Chuyên cần & Kỷ luật (Read-only)" },
        { pillar_type: "COMPETENCY", weight_percent: 15, description: "Kỹ năng đàm phán & Hợp tác" },
      ],
    },
  ];

  for (const tpl of templatesToSeed) {
    const [[exists]] = await db.query(
      "SELECT id FROM evaluation_templates WHERE template_code = ? LIMIT 1",
      [tpl.template_code],
    );
    if (!exists) {
      const created = await createTemplate(ADMIN_ACTOR, tpl);
      console.log(`  + Đã tạo template ${tpl.template_code} (id=${created.id})`);
    } else {
      console.log(`  = Template ${tpl.template_code} đã tồn tại (id=${exists.id})`);
    }
  }

  // 2. Seed 1 Dự án mẫu & các Task VERIFIED_DONE
  await db.query(
    `INSERT IGNORE INTO projects (project_code, name, department_id, owner_id, start_date, end_date, status, description)
     VALUES ('PRJ-HRM-2026', 'Nâng cấp Hệ thống Quản trị Nhân sự & Anti-Gaming Evaluation', 3, 5, '2026-10-01', '2026-12-31', 'ACTIVE', 'Dự án trọng điểm Quý 4/2026')`,
  );
  const [[proj]] = await db.query(
    "SELECT id FROM projects WHERE project_code = 'PRJ-HRM-2026' LIMIT 1",
  );

  if (proj) {
    const sampleTasks = [
      ["HRM-101", "Xây dựng Engine tính lương 7 bậc chuẩn luật VN", 6, 8, "2026-11-15", "2026-11-15", 0, "VERIFIED_DONE", 5, "2026-11-14 16:30:00"],
      ["HRM-102", "Chuẩn hóa phân quyền RBAC & Scope Filter", 6, 5, "2026-11-25", "2026-11-25", 0, "VERIFIED_DONE", 5, "2026-11-24 17:00:00"],
      ["HRM-103", "Tối ưu giao diện phiếu lương cá nhân", 10, 3, "2026-11-20", "2026-11-25", 1, "VERIFIED_DONE", 5, "2026-11-24 10:00:00"],
    ];
    for (const t of sampleTasks) {
      await db.query(
        `INSERT IGNORE INTO project_tasks
           (project_id, task_code, title, assignee_id, difficulty_points, original_due_date, current_due_date, rework_count, status, verified_by, verified_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [proj.id, ...t],
      );
    }
    console.log(`  + Đã seed dự án PRJ-HRM-2026 và ${sampleTasks.length} project_tasks mẫu.`);
  }

  // 3. Seed 1 Kỳ đánh giá mẫu Quý 4/2026
  const cycleCode = "EVAL-2026-Q4";
  let [[cycle]] = await db.query(
    "SELECT id FROM evaluation_cycles WHERE cycle_code = ? LIMIT 1",
    [cycleCode],
  );
  if (!cycle) {
    const created = await createCycle(ADMIN_ACTOR, {
      cycle_code: cycleCode,
      name: "Kỳ đánh giá hiệu suất Quý 4/2026",
      cycle_type: "QUARTERLY",
      start_date: "2026-10-01",
      end_date: "2026-12-31",
      goal_lock_at: "2026-10-15 17:00:00",
      description: "Kỳ đánh giá mẫu áp dụng Anti-Gaming Engine (5 trụ cột, Blind Review, Hard Gate)",
      department_kpis: [
        { department_id: 2, kpi_target_percent: 100, kpi_achieved_percent: 88, note: "Hoàn thành tốt các đầu việc HC-NS" },
        { department_id: 3, kpi_target_percent: 100, kpi_achieved_percent: 92, note: "Go-live đúng tiến độ 2 module trọng điểm" },
        { department_id: 4, kpi_target_percent: 100, kpi_achieved_percent: 75, note: "Đạt 75% chỉ tiêu doanh thu quý" },
      ],
    });
    cycle = { id: created.id };
    console.log(`  + Đã tạo kỳ đánh giá ${cycleCode} (id=${cycle.id})`);
  } else {
    console.log(`  = Kỳ đánh giá ${cycleCode} đã tồn tại (id=${cycle.id})`);
  }

  // 4. Khởi tạo phiếu đánh giá & đầu mục mẫu cho nhân sự active
  const initRes = await initializeCycleRecords(ADMIN_ACTOR, cycle.id);
  console.log(`  + Khởi tạo phiếu kỳ ${cycleCode}: mới tạo ${initRes.newly_created}/${initRes.total_employees} nhân sự.`);

  const [records] = await db.query(
    "SELECT id FROM evaluation_records WHERE cycle_id = ?",
    [cycle.id],
  );
  for (const r of records) {
    const [[cntRow]] = await db.query(
      "SELECT COUNT(*) AS cnt FROM evaluation_items WHERE record_id = ? AND is_system_pulled = 0",
      [r.id],
    );
    if (Number(cntRow.cnt) === 0) {
      await db.query(
        `INSERT INTO evaluation_items (record_id, pillar_type, title, description, difficulty_weight, is_system_pulled)
         VALUES
           (?, 'BAU', 'Hoàn thành công việc vận hành định kỳ đúng SLA', 'Đảm bảo chất lượng và tiến độ công việc hàng ngày', 1.00, 0),
           (?, 'PROJECT_OKR', 'Hoàn thành mục tiêu dự án / OKR trọng điểm quý', 'Đối chiếu kết quả task VERIFIED_DONE và tài liệu bàn giao', 1.10, 0),
           (?, 'BUSINESS_OUTPUT', 'Đóng góp chỉ tiêu đầu ra / tối ưu hiệu quả đơn vị', 'Gắn kết quả định lượng theo phòng ban', 1.00, 0),
           (?, 'COMPETENCY', 'Năng lực cốt lõi (BARS), phối hợp và sáng kiến cải tiến', 'Đánh giá theo hành vi quan sát được và bằng chứng cụ thể', 1.00, 0)`,
        [r.id, r.id, r.id, r.id],
      );
    }
    await syncRecordSystemData(r.id);
  }

  console.log("✅ Hoàn tất seed dữ liệu mẫu Evaluation Engine!");
  await db.end();
};

run().catch((err) => {
  console.error("❌ Lỗi seed dữ liệu đánh giá:", err);
  process.exit(1);
});
