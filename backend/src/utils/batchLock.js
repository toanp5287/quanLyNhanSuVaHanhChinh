import { randomUUID } from "node:crypto";
import { db } from "../config/database.js";

const DEFAULT_TTL_SECONDS = 600;
let schemaPromise = null;

const ttlSeconds = () => {
  const parsed = Number(process.env.BATCH_LOCK_TTL_SECONDS);
  return Number.isFinite(parsed) && parsed >= 30 ? Math.floor(parsed) : DEFAULT_TTL_SECONDS;
};

export const ensureBatchLockSchema = () => {
  if (!schemaPromise) {
    schemaPromise = (async () => {
      await db.query(
        `CREATE TABLE IF NOT EXISTS batch_action_locks (
          month_year CHAR(7) NOT NULL,
          action_type VARCHAR(32) NOT NULL,
          request_id CHAR(36) NOT NULL,
          locked_by BIGINT UNSIGNED NULL,
          locked_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          expires_at DATETIME NOT NULL,
          PRIMARY KEY (month_year, action_type),
          KEY idx_batch_lock_expiry (expires_at)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
      );
      await db.query("DELETE FROM batch_action_locks WHERE expires_at < NOW()");
    })().catch((error) => {
      schemaPromise = null;
      throw error;
    });
  }
  return schemaPromise;
};

export const acquireBatchLock = async (monthYear, actionType, actorId = null) => {
  await ensureBatchLockSchema();
  const requestId = randomUUID();
  const connection = await db.getConnection();
  try {
    await connection.query("DELETE FROM batch_action_locks WHERE expires_at < NOW()");
    await connection.query(
      `INSERT INTO batch_action_locks
        (month_year, action_type, request_id, locked_by, expires_at)
       VALUES (?, ?, ?, ?, DATE_ADD(NOW(), INTERVAL ? SECOND))`,
      [monthYear, actionType, requestId, actorId ?? null, ttlSeconds()],
    );
  } catch (error) {
    if (error?.code === "ER_DUP_ENTRY") {
      throw Object.assign(
        new Error(
          `Tháng ${monthYear} đang có tác vụ ${actionType} chạy song song. Vui lòng đợi hoàn tất rồi thử lại.`,
        ),
        { status: 409, code: "BATCH_ALREADY_RUNNING" },
      );
    }
    throw error;
  } finally {
    connection.release();
  }

  let released = false;
  return {
    month_year: monthYear,
    action_type: actionType,
    request_id: requestId,
    release: async () => {
      if (released) return;
      released = true;
      await db.query(
        `DELETE FROM batch_action_locks
          WHERE month_year = ? AND action_type = ? AND request_id = ?`,
        [monthYear, actionType, requestId],
      );
    },
  };
};
