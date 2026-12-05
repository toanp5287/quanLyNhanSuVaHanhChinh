import bcrypt from "bcrypt";
import { db } from "../../config/database.js";

const DEFAULT_CANDIDATE_PASSWORD =
  process.env.DEFAULT_USER_PASSWORD || "123456";

const CANDIDATE_SELECT = `
  hc.id,
  hc.candidate_code,
  hc.full_name,
  hc.gender,
  DATE_FORMAT(hc.dob, '%Y-%m-%d') AS dob,
  hc.phone,
  hc.email,
  hc.cccd_number,
  DATE_FORMAT(hc.cccd_issue_date, '%Y-%m-%d') AS cccd_issue_date,
  hc.cccd_issue_place,
  hc.permanent_address,
  hc.current_address,
  hc.tax_code,
  hc.bank_account,
  hc.bank_name,
  hc.department_id,
  d.name AS department_name,
  hc.position_id,
  p.title AS position_name,
  hc.work_location,
  DATE_FORMAT(hc.onboard_date, '%Y-%m-%d') AS onboard_date,
  hc.contract_type,
  DATE_FORMAT(hc.start_date, '%Y-%m-%d') AS start_date,
  DATE_FORMAT(hc.end_date, '%Y-%m-%d') AS end_date,
  hc.signed_salary,
  hc.insurance_salary,
  hc.probation_rate,
  hc.allowance_meal,
  hc.allowance_transport,
  hc.allowance_phone,
  hc.allowance_other,
  hc.offer_notes,
  hc.contract_status,
  hc.employee_id,
  hc.contract_id,
  u.username,
  DATE_FORMAT(hc.created_at, '%Y-%m-%d %H:%i:%s') AS created_at,
  DATE_FORMAT(hc.updated_at, '%Y-%m-%d %H:%i:%s') AS updated_at
`;

const ALLOWED_STATUSES = new Set(["PENDING", "CONTRACT_CREATED", "CANCELLED", "ALL"]);

export const listHiredCandidates = async (query = {}) => {
  const rawStatus = String(query.status || "PENDING").trim().toUpperCase();
  const status = ALLOWED_STATUSES.has(rawStatus) ? rawStatus : "PENDING";
  const search = String(query.search || "").trim().slice(0, 150);

  const conditions = [];
  const params = [];

  if (status !== "ALL") {
    conditions.push("hc.contract_status = ?");
    params.push(status);
  }

  if (search) {
    const like = `%${search}%`;
    conditions.push(
      "(hc.full_name LIKE ? OR hc.candidate_code LIKE ? OR hc.phone LIKE ? OR hc.email LIKE ? OR hc.cccd_number LIKE ?)",
    );
    params.push(like, like, like, like, like);
  }

  const whereSql = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const [rows] = await db.query(
    `SELECT ${CANDIDATE_SELECT}
       FROM hired_candidates hc
       LEFT JOIN departments d ON d.id = hc.department_id
       LEFT JOIN positions p ON p.id = hc.position_id
       LEFT JOIN users u ON u.employee_id = hc.employee_id
      ${whereSql}
      ORDER BY hc.onboard_date ASC, hc.id DESC`,
    params,
  );

  return rows;
};

export const getHiredCandidateById = async (id) => {
  const candidateId = Number(id);
  if (!Number.isInteger(candidateId) || candidateId <= 0) return null;

  const [rows] = await db.query(
    `SELECT ${CANDIDATE_SELECT}
       FROM hired_candidates hc
       LEFT JOIN departments d ON d.id = hc.department_id
       LEFT JOIN positions p ON p.id = hc.position_id
       LEFT JOIN users u ON u.employee_id = hc.employee_id
      WHERE hc.id = ?
      LIMIT 1`,
    [candidateId],
  );
  return rows[0] || null;
};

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

const generateUniqueUsername = async (connection, { email, candidateCode, employeeCode }) => {
  const emailPrefix = String(email || "").split("@")[0] || "";
  const rawBase = (emailPrefix || candidateCode || employeeCode || "user")
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, "")
    .slice(0, 40) || "nv";

  for (let i = 0; i < 50; i += 1) {
    const candidateUsername = i === 0 ? rawBase : `${rawBase}${i}`;
    const [exists] = await connection.query(
      "SELECT id FROM users WHERE username = ? LIMIT 1",
      [candidateUsername],
    );
    if (!exists.length) return candidateUsername;
  }
  return `${rawBase.slice(0, 30)}_${Date.now().toString().slice(-5)}`;
};

export const ensureUserAccountForEmployee = async (
  connection,
  { employeeId, employeeCode, email, candidateCode },
) => {
  const [existing] = await connection.query(
    "SELECT id, username, role_id, is_active FROM users WHERE employee_id = ? ORDER BY id ASC LIMIT 1",
    [Number(employeeId)],
  );
  if (existing.length) {
    return {
      user_id: Number(existing[0].id),
      username: existing[0].username,
      role_id: existing[0].role_id,
      created: false,
    };
  }

  const username = await generateUniqueUsername(connection, {
    email,
    candidateCode,
    employeeCode,
  });
  const passwordHash = await bcrypt.hash(DEFAULT_CANDIDATE_PASSWORD, 10);
  const [ins] = await connection.query(
    `INSERT INTO users (employee_id, role_id, username, password_hash, is_active)
     VALUES (?, 'EMPLOYEE', ?, ?, 1)`,
    [Number(employeeId), username, passwordHash],
  );
  return {
    user_id: Number(ins.insertId),
    username,
    role_id: "EMPLOYEE",
    created: true,
  };
};

const resolveDepartmentManagerId = async (connection, departmentId, excludeEmployeeId = null) => {
  const [mgrRows] = await connection.query(
    `SELECT e.id
       FROM employees e
       LEFT JOIN users u ON u.employee_id = e.id AND u.is_active = 1
       LEFT JOIN positions p ON p.id = e.position_id
      WHERE e.department_id = ?
        AND (? IS NULL OR e.id <> ?)
        AND COALESCE(e.work_status, 'WORKING') = 'WORKING'
        AND (u.role_id = 'MANAGER' OR p.title LIKE 'Trưởng phòng%')
      ORDER BY e.id ASC
      LIMIT 1`,
    [Number(departmentId), excludeEmployeeId, excludeEmployeeId],
  );
  if (mgrRows[0]?.id) return Number(mgrRows[0].id);

  const [dirRows] = await connection.query(
    `SELECT e.id
       FROM employees e
       INNER JOIN users u ON u.employee_id = e.id AND u.is_active = 1
      WHERE u.role_id = 'DIRECTOR'
      ORDER BY e.id ASC
      LIMIT 1`,
  );
  return dirRows[0]?.id ? Number(dirRows[0].id) : null;
};

export const ensureEmployeeRelatedDefaults = async (
  connection,
  { employeeId, departmentId, departmentName, positionTitle, onboardDate, candidateCode },
) => {
  const year = new Date().getFullYear();

  // 1. Quỹ phép năm (leave_balances)
  try {
    const [existingLb] = await connection.query(
      "SELECT id FROM leave_balances WHERE employee_id = ? AND year = ? LIMIT 1",
      [Number(employeeId), year],
    );
    if (!existingLb.length) {
      await connection.query(
        `INSERT INTO leave_balances
           (year, employee_id, annual_quota, carried_over, seniority_bonus, used_days, pending_days, remaining_days)
         VALUES (?, ?, 12.0, 0.0, 0.0, 0.0, 0.0, 12.0)`,
        [year, Number(employeeId)],
      );
    }
  } catch {
    // Ignore if leave_balances schema differs
  }

  // 2. Ca làm việc mặc định (employee_shifts)
  try {
    const [existingShift] = await connection.query(
      "SELECT id FROM employee_shifts WHERE employee_id = ? LIMIT 1",
      [Number(employeeId)],
    );
    if (!existingShift.length) {
      const [shifts] = await connection.query(
        "SELECT id FROM work_shifts ORDER BY id ASC LIMIT 1",
      );
      if (shifts[0]?.id) {
        await connection.query(
          `INSERT INTO employee_shifts (employee_id, shift_id, effective_from)
           VALUES (?, ?, ?)`,
          [Number(employeeId), Number(shifts[0].id), onboardDate || new Date().toISOString().slice(0, 10)],
        );
      }
    }
  } catch {
    // Ignore if employee_shifts schema differs
  }

  // 3. Quá trình công tác ban đầu (work_histories - JOINED)
  try {
    const decisionCode = `WH-JOIN-${employeeId}`;
    const [existingWh] = await connection.query(
      "SELECT id FROM work_histories WHERE employee_id = ? LIMIT 1",
      [Number(employeeId)],
    );
    if (!existingWh.length) {
      await connection.query(
        `INSERT INTO work_histories
           (decision_code, employee_id, action_type, event_type,
            to_department_id, department_name, position_title,
            effective_date, start_date, note)
         VALUES (?, ?, 'JOINED', 'JOINED', ?, ?, ?, ?, ?, ?)`,
        [
          decisionCode,
          Number(employeeId),
          Number(departmentId) || null,
          departmentName || null,
          positionTitle || null,
          onboardDate || new Date().toISOString().slice(0, 10),
          onboardDate || new Date().toISOString().slice(0, 10),
          `Nhân viên mới gia nhập công ty từ danh sách trúng tuyển (${candidateCode || ""}).`,
        ],
      );
    }
  } catch {
    // Ignore if work_histories insert fails
  }
};

export const lockAndResolveCandidateEmployee = async (connection, candidateId) => {
  const [rows] = await connection.query(
    `SELECT hc.*,
            DATE_FORMAT(hc.dob, '%Y-%m-%d') AS dob_iso,
            DATE_FORMAT(hc.onboard_date, '%Y-%m-%d') AS onboard_date_iso,
            d.name AS department_name,
            p.title AS position_name
       FROM hired_candidates hc
       LEFT JOIN departments d ON d.id = hc.department_id
       LEFT JOIN positions p ON p.id = hc.position_id
       LEFT JOIN users u ON u.employee_id = hc.employee_id
      WHERE hc.id = ?
      LIMIT 1
      FOR UPDATE`,
    [candidateId],
  );

  if (!rows.length) {
    return { candidateNotFound: true };
  }

  const candidate = rows[0];
  if (String(candidate.contract_status || "").toUpperCase() !== "PENDING") {
    return { candidateAlreadyContracted: true };
  }

  let employee = null;

  if (candidate.employee_id) {
    const [existingById] = await connection.query(
      `SELECT e.id, e.employee_code, e.full_name, e.dob, e.gender, e.address,
              e.phone, e.email, d.name AS department_name, p.title AS position_name
         FROM employees e
         LEFT JOIN departments d ON d.id = e.department_id
         LEFT JOIN positions p ON p.id = e.position_id
        WHERE e.id = ?
        LIMIT 1`,
      [candidate.employee_id],
    );
    employee = existingById[0] || null;
  }

  if (!employee) {
    const [existingByIdentity] = await connection.query(
      `SELECT e.id, e.employee_code, e.full_name, e.dob, e.gender, e.address,
              e.phone, e.email, d.name AS department_name, p.title AS position_name
         FROM employees e
         LEFT JOIN departments d ON d.id = e.department_id
         LEFT JOIN positions p ON p.id = e.position_id
        WHERE e.citizen_id = ? OR e.email = ?
        ORDER BY e.id ASC
        LIMIT 1`,
      [candidate.cccd_number, candidate.email],
    );
    employee = existingByIdentity[0] || null;
  }

  if (!employee) {
    const employeeCode = await generateUniqueEmployeeCode(connection);
    const genderVal = ["MALE", "FEMALE", "OTHER"].includes(
      String(candidate.gender || "").toUpperCase(),
    )
      ? String(candidate.gender).toUpperCase()
      : "MALE";
    const addressVal =
      candidate.current_address || candidate.permanent_address || "";
    const mealAllowance = Number(candidate.allowance_meal || 0);
    const transportAllowance = Number(candidate.allowance_transport || 0);
    const otherAllowance =
      Number(candidate.allowance_phone || 0) +
      Number(candidate.allowance_other || 0);

    const managerId = await resolveDepartmentManagerId(
      connection,
      Number(candidate.department_id),
    );

    const [ins] = await connection.query(
      `INSERT INTO employees
         (employee_code, department_id, position_id, manager_id, data_scope,
          insurance_region, dependents_count, full_name, gender, dob,
          phone, email, address, citizen_id, tax_code, bank_account, bank_name,
          base_salary, insurance_salary, meal_fuel_allowance,
          meal_cash_allowance, fuel_allowance, other_allowance,
          hire_date, work_status)
       VALUES (?, ?, ?, ?, 'SELF', 'I', 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'WORKING')`,
      [
        employeeCode,
        Number(candidate.department_id),
        Number(candidate.position_id),
        managerId,
        candidate.full_name,
        genderVal,
        candidate.dob_iso,
        candidate.phone,
        candidate.email,
        addressVal || null,
        candidate.cccd_number,
        candidate.tax_code || null,
        candidate.bank_account || null,
        candidate.bank_name || null,
        Number(candidate.signed_salary || 0),
        Number(candidate.insurance_salary || 0),
        mealAllowance + transportAllowance,
        mealAllowance,
        transportAllowance,
        otherAllowance,
        candidate.onboard_date_iso,
      ],
    );

    employee = {
      id: Number(ins.insertId),
      employee_code: employeeCode,
      full_name: candidate.full_name,
      dob: candidate.dob_iso,
      gender: genderVal,
      address: addressVal,
      phone: candidate.phone,
      email: candidate.email,
      department_name: candidate.department_name || "",
      position_name: candidate.position_name || "",
    };
  }

  const userAccount = await ensureUserAccountForEmployee(connection, {
    employeeId: employee.id,
    employeeCode: employee.employee_code,
    email: employee.email || candidate.email,
    candidateCode: candidate.candidate_code,
  });

  await ensureEmployeeRelatedDefaults(connection, {
    employeeId: employee.id,
    departmentId: candidate.department_id,
    departmentName: candidate.department_name,
    positionTitle: candidate.position_name,
    onboardDate: candidate.onboard_date_iso,
    candidateCode: candidate.candidate_code,
  });

  return { candidate, employee, userAccount };
};

export const markCandidateContractCreated = async (
  connection,
  { candidateId, contractId, employeeId },
) => {
  await connection.query(
    `UPDATE hired_candidates
        SET contract_status = 'CONTRACT_CREATED',
            contract_id = ?,
            employee_id = ?
      WHERE id = ?`,
    [Number(contractId), Number(employeeId), Number(candidateId)],
  );
};
