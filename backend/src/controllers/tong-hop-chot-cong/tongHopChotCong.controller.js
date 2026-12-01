import {
  calculateTimesheets,
  confirmTimesheet,
  disputeTimesheet,
  getMySalaryDetail,
  getMyTimesheet,
  getSalaryDetail,
  listMonthlyTimesheets,
  lockTimesheets,
  preCheckTimesheets,
  reopenTimesheet,
  sendTimesheetsForReview,
  updateMonth,
} from "../../services/tong-hop-chot-cong/tongHopChotCong.service.js";

const respond = (res, error, fallback) => {
  if (!error.status) console.error(fallback, error);
  return res.status(error.status || 500).json({
    success: false,
    message: error.status ? error.message : fallback,
    ...(error.code ? { code: error.code } : {}),
  });
};

export const listTimesheets = async (req, res) => {
  try {
    const month = req.query?.month || req.body?.month;
    return res
      .status(200)
      .json({ success: true, data: await listMonthlyTimesheets(month, req.user) });
  } catch (error) {
    return respond(res, error, "Không thể tải bảng công tháng");
  }
};

export const recalculateTimesheets = async (req, res) => {
  try {
    const data = await updateMonth(
      req.body?.month,
      req.user,
      false,
      req.body?.department_id || null,
    );
    return res
      .status(200)
      .json({ success: true, message: "Đã tổng hợp công tháng", data });
  } catch (error) {
    return respond(res, error, "Không thể tổng hợp công tháng");
  }
};

export const preCheckHandler = async (req, res) => {
  try {
    return res
      .status(200)
      .json({ success: true, data: await preCheckTimesheets(req.query?.month, req.user) });
  } catch (error) {
    return respond(res, error, "Không thể kiểm tra dữ liệu trước khi chốt công");
  }
};

export const calculateHandler = async (req, res) => {
  try {
    const data = await calculateTimesheets(req.body?.month, req.user);
    return res.status(200).json({
      success: true,
      message: "Đã tính lại bảng công và lương dự kiến",
      data,
    });
  } catch (error) {
    return respond(res, error, "Không thể tính bảng công tháng");
  }
};

export const sendReviewHandler = async (req, res) => {
  try {
    const data = await sendTimesheetsForReview(
      req.body?.month,
      req.body?.deadline_hours,
      req.user,
    );
    return res.status(200).json({
      success: true,
      message: "Đã gửi bảng công cho nhân viên đối chiếu",
      data,
    });
  } catch (error) {
    return respond(res, error, "Không thể gửi đối chiếu bảng công");
  }
};

export const myTimesheetHandler = async (req, res) => {
  try {
    const data = await getMyTimesheet(
      req.user?.employee_id,
      req.query?.month || req.body?.month,
    );
    return res.status(200).json({ success: true, data });
  } catch (error) {
    return respond(res, error, "Không thể tải bảng công của bạn");
  }
};

export const mySalaryDetailHandler = async (req, res) => {
  try {
    const data = await getMySalaryDetail(
      req.user?.employee_id,
      req.query?.month || req.body?.month,
    );
    return res.status(200).json({ success: true, data });
  } catch (error) {
    return respond(res, error, "Không thể tải đối phiếu lương của bạn");
  }
};

export const confirmHandler = async (req, res) => {
  try {
    const data = await confirmTimesheet(req.params.id, req.user);
    return res
      .status(200)
      .json({ success: true, message: "Đã xác nhận bảng công", data });
  } catch (error) {
    return respond(res, error, "Không thể xác nhận bảng công");
  }
};

export const disputeHandler = async (req, res) => {
  try {
    const data = await disputeTimesheet(
      req.params.id,
      req.body?.note,
      req.user,
    );
    return res
      .status(200)
      .json({ success: true, message: "Đã gửi khiếu nại bảng công", data });
  } catch (error) {
    return respond(res, error, "Không thể gửi khiếu nại bảng công");
  }
};

export const lockTimesheetsHandler = async (req, res) => {
  try {
    const data = await lockTimesheets(
      req.body?.month,
      req.user,
      Boolean(req.body?.force),
    );
    return res
      .status(200)
      .json({ success: true, message: "Đã chốt cứng bảng công", data });
  } catch (error) {
    return respond(res, error, "Không thể chốt cứng bảng công");
  }
};

export const reopenHandler = async (req, res) => {
  try {
    const data = await reopenTimesheet(
      req.params.id,
      req.body?.reason,
      req.user,
    );
    return res
      .status(200)
      .json({ success: true, message: "Đã mở khóa kỳ công", data });
  } catch (error) {
    return respond(res, error, "Không thể mở khóa kỳ công");
  }
};

export const salaryDetailHandler = async (req, res) => {
  try {
    return res
      .status(200)
      .json({ success: true, data: await getSalaryDetail(req.params.id, req.user) });
  } catch (error) {
    return respond(res, error, "Không thể tải chi tiết lương");
  }
};
