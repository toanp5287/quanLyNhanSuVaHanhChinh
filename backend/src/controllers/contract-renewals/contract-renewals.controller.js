import {
  getContractRenewalCandidates,
  getContractRenewalHistoryDetail,
  getEmployeeRenewalRequests,
  listContractRenewalHistory,
  sendContractRenewalIntentRequest,
  startRenewalFromContract,
  submitEmployeeRenewalResponse,
  validateCandidateFilters,
} from "../../services/contract-renewals/contract-renewals.service.js";

export const listContractRenewalCandidates = async (req, res) => {
  const { filters, error } = validateCandidateFilters(req.query);

  if (error) {
    return res.status(400).json({ success: false, message: error });
  }

  try {
    const user = req.user;
    const result = await getContractRenewalCandidates(user, filters);

    return res.status(200).json({
      success: true,
      data_scope: user.data_scope,
      read_only: true,
      filters: {
        keyword: filters.keyword || null,
        department_id: filters.departmentId,
        contract_type: filters.contractType || null,
        status: filters.status,
        expiring_within_days: filters.expiringWithinDays,
        as_of_date: filters.asOfDate,
      },
      pagination: {
        page: result.page,
        limit: result.limit,
        total: result.total,
        total_pages: result.total_pages,
      },
      total: result.total,
      candidates: result.candidates,
      limitations: [
        "Endpoint này chỉ đọc dữ liệu hiện có; việc ghi yêu cầu bước 3 được thực hiện qua POST /contract-renewals/intent-requests.",
        "Thông tin hồ sơ tái ký sẽ là null nếu bảng migration chưa tồn tại; các endpoint tạo hồ sơ/gửi yêu cầu sẽ báo lỗi nếu thiếu schema.",
        "Số lần ký HĐ xác định thời hạn là số liệu tham khảo đếm từ contract_type hiện có; chưa kiểm tra ngoại lệ pháp lý, phụ lục/thỏa thuận, hoặc dữ liệu lịch sử ngoài bảng contracts.",
        "Trạng thái hiển thị được suy từ end_date so với ngày hiện tại và khoảng lọc; không cập nhật trạng thái trong database.",
        "Không tự kết luận hợp đồng đủ/không đủ điều kiện tái ký; HR phải xem xét các trường hợp đặc biệt theo taiKyHopDong1.md.",
      ],
    });
  } catch (error) {
    console.error("Lỗi lấy danh sách ứng viên tái ký hợp đồng:", error);
    return res.status(500).json({
      success: false,
      message: "Có lỗi xảy ra khi lấy danh sách hợp đồng cần xem xét tái ký",
    });
  }
};

export const listEmployeeRenewalRequests = async (req, res) => {
  try {
    const requests = await getEmployeeRenewalRequests(req.user);
    return res.status(200).json({
      success: true,
      requests,
      limitations: [
        "Chỉ gồm hồ sơ có yêu cầu xác nhận nguyện vọng đã được gửi cho nhân viên đang đăng nhập.",
        "Trạng thái phản hồi được suy từ thời điểm phản hồi; không dùng result_code hoặc status mới.",
      ],
    });
  } catch (error) {
    if (!error.status) {
      console.error("Lỗi lấy yêu cầu tái ký của nhân viên:", error);
    }
    return res.status(error.status || 500).json({
      success: false,
      message: error.status
        ? error.message
        : "Có lỗi xảy ra khi lấy yêu cầu tái ký của nhân viên",
    });
  }
};

export const submitEmployeeResponse = async (req, res) => {
  try {
    const result = await submitEmployeeRenewalResponse(req.user, {
      ...(req.body || {}),
      case_id: req.params.caseId,
    });
    const limitations = [
      "Không tự cập nhật status/current_stage/result_code của hồ sơ.",
    ];
    if (!result.notification?.sent) {
      limitations.unshift(
        result.notification?.reason ||
          "Không gửi được thông báo cho HR phụ trách hồ sơ.",
      );
    }
    return res.status(200).json({
      success: true,
      message: "Đã lưu phản hồi nguyện vọng tái ký.",
      data: result,
      limitations,
    });
  } catch (error) {
    if (!error.status) {
      console.error("Lỗi lưu phản hồi nguyện vọng tái ký:", error);
    }
    return res.status(error.status || 500).json({
      success: false,
      message: error.status
        ? error.message
        : "Có lỗi xảy ra khi lưu phản hồi nguyện vọng tái ký",
    });
  }
};

export const createRenewalCase = async (req, res) => {
  try {
    const result = await startRenewalFromContract(req.user, req.body || {});

    return res.status(201).json({
      success: true,
      message: "Đã bắt đầu tái ký và tạo bản dự thảo hợp đồng mới.",
      data: result,
      limitations: [
        "Hợp đồng gốc giữ nguyên; bản dự thảo mới liên kết trực tiếp với hợp đồng gốc.",
        "Lương mới chỉ có hiệu lực khi dự thảo được phê duyệt, ký hợp lệ và kích hoạt.",
        "Nếu schema migration chưa được triển khai, API trả 503 kèm migration cần bổ sung thay vì giả lập thành công.",
      ],
    });
  } catch (error) {
    if (!error.status) {
      console.error("Lỗi bắt đầu tái ký từ hợp đồng cũ:", error);
    }
    return res.status(error.status || 500).json({
      success: false,
      message: error.status
        ? error.message
        : "Có lỗi xảy ra khi bắt đầu tái ký từ hợp đồng cũ",
      ...(error.existing_case ? { existing_case: error.existing_case } : {}),
      ...(error.existing_draft_contract
        ? { existing_draft_contract: error.existing_draft_contract }
        : {}),
      ...(error.required_migration
        ? { required_migration: error.required_migration }
        : {}),
      ...(error.missing_schema ? { missing_schema: error.missing_schema } : {}),
    });
  }
};

export const startRenewal = createRenewalCase;

export const sendIntentRequest = async (req, res) => {
  try {
    const result = await sendContractRenewalIntentRequest(
      req.user,
      req.body || {},
    );

    const limitations = [
      "Chưa cập nhật status/current_stage của hồ sơ; trạng thái chờ phản hồi được hiển thị từ log yêu cầu.",
      "Chưa sinh hợp đồng mới hoặc thay đổi luồng hợp đồng cũ.",
    ];
    if (!result.notification_sent) {
      limitations.unshift(
        result.notification_reason || "Không gửi được thông báo cho nhân viên.",
      );
    }
    return res.status(200).json({
      success: true,
      message: result.notification_sent
        ? "Đã gửi thông báo xác nhận tái ký cho đúng nhân viên của hồ sơ."
        : "Đã lưu yêu cầu xác nhận tái ký nhưng chưa gửi được thông báo cho nhân viên.",
      data: result,
      limitations,
    });
  } catch (error) {
    if (!error.status) {
      console.error("Lỗi gửi yêu cầu xác nhận tái ký:", error);
    }
    return res.status(error.status || 500).json({
      success: false,
      message: error.status
        ? error.message
        : "Có lỗi xảy ra khi gửi yêu cầu xác nhận tái ký",
    });
  }
};

export const listRenewalHistory = async (req, res) => {
  try {
    const result = await listContractRenewalHistory(req.user, req.query || {});
    return res.status(200).json({
      success: true,
      ...result,
    });
  } catch (error) {
    if (!error.status) {
      console.error("Lỗi lấy lịch sử hồ sơ tái ký:", error);
    }
    return res.status(error.status || 500).json({
      success: false,
      message: error.status
        ? error.message
        : "Có lỗi xảy ra khi tải lịch sử tái ký / từ chối",
    });
  }
};

export const getRenewalHistoryDetail = async (req, res) => {
  try {
    const data = await getContractRenewalHistoryDetail(
      req.user,
      req.params.caseId,
    );
    return res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    if (!error.status) {
      console.error("Lỗi lấy chi tiết lịch sử tái ký:", error);
    }
    return res.status(error.status || 500).json({
      success: false,
      message: error.status
        ? error.message
        : "Có lỗi xảy ra khi tải chi tiết hồ sơ tái ký",
    });
  }
};
