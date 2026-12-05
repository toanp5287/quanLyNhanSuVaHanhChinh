import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, "../.env") });

const { db } = await import("../src/config/database.js");
const {
  ensureEmployeeRelatedDefaults,
  ensureUserAccountForEmployee,
} = await import("../src/services/hired-candidates/hiredCandidates.service.js");

const generateUniqueEmployeeCode = async (connection) => {
  const [[row]] = await connection.query(
    "SELECT COALESCE(MAX(id), 0) + 1 AS next_seq FROM employees",
  );
  let seq = Number(row?.next_seq || 1);
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const code = `NV${String(seq + attempt).padStart(4, "0")}`;
    const [exists] = await connection.query(
      "SELECT id FROM employees WHERE employee_code = ? LIMIT 1",
      [code],
    );
    if (!exists.length) return code;
  }
  return `NV${Date.now().toString().slice(-6)}`;
};

const run = async () => {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();

    const [candidates] = await connection.query(
      `SELECT hc.*,
              DATE_FORMAT(hc.dob, '%Y-%m-%d') AS dob_iso,
              DATE_FORMAT(hc.onboard_date, '%Y-%m-%d') AS onboard_date_iso,
              d.name AS department_name,
              p.title AS position_name
         FROM hired_candidates hc
         LEFT JOIN departments d ON d.id = hc.department_id
         LEFT JOIN positions p ON p.id = hc.position_id
        ORDER BY hc.id ASC`,
    );

    const provisioned = [];

    for (const c of candidates) {
      let employeeId = c.employee_id ? Number(c.employee_id) : null;
      let employeeCode = null;

      if (employeeId) {
        const [eRows] = await connection.query(
          "SELECT id, employee_code FROM employees WHERE id = ? LIMIT 1",
          [employeeId],
        );
        if (eRows.length) {
          employeeCode = eRows[0].employee_code;
        } else {
          employeeId = null;
        }
      }

      if (!employeeId) {
        const [byIden] = await connection.query(
          "SELECT id, employee_code FROM employees WHERE citizen_id = ? OR email = ? ORDER BY id ASC LIMIT 1",
          [c.cccd_number, c.email],
        );
        if (byIden.length) {
          employeeId = Number(byIden[0].id);
          employeeCode = byIden[0].employee_code;
        }
      }

      if (!employeeId) {
        employeeCode = await generateUniqueEmployeeCode(connection);
        const genderVal = ["MALE", "FEMALE", "OTHER"].includes(
          String(c.gender || "").toUpperCase(),
        )
          ? String(c.gender).toUpperCase()
          : "MALE";
        const addressVal = c.current_address || c.permanent_address || null;
        const meal = Number(c.allowance_meal || 0);
        const trans = Number(c.allowance_transport || 0);
        const other =
          Number(c.allowance_phone || 0) + Number(c.allowance_other || 0);

        const [ins] = await connection.query(
          `INSERT INTO employees
             (employee_code, department_id, position_id, full_name, gender, dob,
              phone, email, address, citizen_id, tax_code, bank_account, bank_name,
              base_salary, insurance_salary, meal_fuel_allowance,
              meal_cash_allowance, fuel_allowance, other_allowance,
              hire_date, work_status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE')`,
          [
            employeeCode,
            Number(c.department_id),
            Number(c.position_id),
            c.full_name,
            genderVal,
            c.dob_iso,
            c.phone,
            c.email,
            addressVal,
            c.cccd_number,
            c.tax_code || null,
            c.bank_account || null,
            c.bank_name || null,
            Number(c.signed_salary || 0),
            Number(c.insurance_salary || 0),
            meal + trans,
            meal,
            trans,
            other,
            c.onboard_date_iso,
          ],
        );
        employeeId = Number(ins.insertId);
      }

      if (Number(c.employee_id || 0) !== employeeId) {
        await connection.query(
          "UPDATE hired_candidates SET employee_id = ? WHERE id = ?",
          [employeeId, c.id],
        );
      }

      // Đảm bảo hồ sơ nhân viên mới có đầy đủ trường chuẩn như nhân viên đang làm việc
      const [mgrRows] = await connection.query(
        `SELECT e.id
           FROM employees e
           LEFT JOIN users u ON u.employee_id = e.id AND u.is_active = 1
           LEFT JOIN positions p ON p.id = e.position_id
          WHERE e.department_id = ?
            AND e.id <> ?
            AND COALESCE(e.work_status, 'WORKING') = 'WORKING'
            AND (u.role_id = 'MANAGER' OR p.title LIKE 'Trưởng phòng%')
          ORDER BY e.id ASC
          LIMIT 1`,
        [Number(c.department_id), employeeId],
      );
      const managerId = mgrRows[0]?.id ? Number(mgrRows[0].id) : 2;

      await connection.query(
        `UPDATE employees
            SET work_status = 'WORKING',
                insurance_region = COALESCE(NULLIF(insurance_region, ''), 'I'),
                data_scope = COALESCE(NULLIF(data_scope, ''), 'SELF'),
                dependents_count = COALESCE(dependents_count, 0),
                manager_id = COALESCE(manager_id, ?)
          WHERE id = ?`,
        [managerId, employeeId],
      );

      await ensureEmployeeRelatedDefaults(connection, {
        employeeId,
        departmentId: c.department_id,
        departmentName: c.department_name,
        positionTitle: c.position_name,
        onboardDate: c.onboard_date_iso,
        candidateCode: c.candidate_code,
      });

      const account = await ensureUserAccountForEmployee(connection, {
        employeeId,
        employeeCode,
        email: c.email,
        candidateCode: c.candidate_code,
      });

      provisioned.push({
        candidate_code: c.candidate_code,
        full_name: c.full_name,
        contract_status: c.contract_status,
        employee_id: employeeId,
        employee_code: employeeCode,
        manager_id: managerId,
        username: account.username,
        email: c.email,
        role_id: account.role_id,
      });
    }

    await connection.commit();
    console.log("✅ Đã cấp tài khoản hệ thống cho toàn bộ người trúng tuyển:");
    console.table(provisioned);
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
    await db.end();
  }
};

run().catch((err) => {
  console.error("❌ Lỗi cấp tài khoản người trúng tuyển:", err);
  process.exit(1);
});
