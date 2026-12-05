import mysql from "mysql2/promise";
import dotenv from "dotenv";
dotenv.config();

const dbTimezone = process.env.DB_TIMEZONE || "+07:00";

const db = mysql.createPool({
  host: process.env.DB_HOST,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  port: Number(process.env.DB_PORT),

  ssl: {
    minVersion: "TLSv1.2",
  },

  timezone: dbTimezone,
  waitForConnections: true,
  connectionLimit: 25,
  queueLimit: 0,
  enableKeepAlive: true,
  keepAliveInitialDelay: 10000,
  connectTimeout: 20000,
});

db.on("connection", (connection) => {
  connection.query("SET time_zone = ?", [dbTimezone]);
});

export { db };

export const connectMysql = async () => {
  try {
    const conn = await db.getConnection();
    console.log("Kết nối mysql thành công");
    conn.release();
  } catch (error) {
    console.log("kết nối mysql thất bại" + error);
  }
};
export default connectMysql;
