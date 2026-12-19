import {
  directorSignAuditProposal,
  getAuditContractDetail,
  listAuditContracts,
  listMyAuditProposals,
  respondToAuditProposalAsEmployee,
  saveContractAuditRevision,
  scanBatchContractAudit,
  scanContractAudit,
  sendAuditProposalToEmployee,
} from "../../services/contract-audit/contractAudit.service.js";

export const listAuditContractsHandler = async (req, res) => {
  try {
    const data = await listAuditContracts(req.user, req.query || {});
    return res.status(200).json({ success: true, data });
  } catch (error) {
    console.error("[contract-audit] list error:", error);
    return res.status(500).json({
      success: false,
      message: "Không thể tải danh sách hợp đồng để rà soát",
    });
  }
};

export const getAuditContractDetailHandler = async (req, res) => {
  try {
    const result = await getAuditContractDetail(req.user, req.params.contractId);
    if (result.badRequest) {
      return res.status(400).json({ success: false, message: result.badRequest });
    }
    if (result.notFound) {
      return res.status(404).json({ success: false, message: "Không tìm thấy hợp đồng" });
    }
    if (result.forbidden) {
      return res.status(403).json({ success: false, message: "Bạn không có quyền truy cập hợp đồng này" });
    }
    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    console.error("[contract-audit] detail error:", error);
    return res.status(500).json({
      success: false,
      message: "Không thể tải nội dung hợp đồng",
    });
  }
};

export const scanContractAuditHandler = async (req, res) => {
  try {
    const result = await scanContractAudit(req.user, req.params.contractId, req.body || {});
    if (result.badRequest) {
      return res.status(400).json({ success: false, message: result.badRequest });
    }
    if (result.notFound) {
      return res.status(404).json({ success: false, message: "Không tìm thấy hợp đồng" });
    }
    if (result.forbidden) {
      return res.status(403).json({ success: false, message: "Bạn không có quyền rà soát hợp đồng này" });
    }
    return res.status(200).json({
      success: true,
      message: "Đã hoàn tất rà soát hợp đồng theo Bộ luật Lao động 2019",
      data: result,
    });
  } catch (error) {
    console.error("[contract-audit] scan error:", error);
    return res.status(500).json({
      success: false,
      message: "Có lỗi xảy ra khi rà soát hợp đồng bằng AI",
    });
  }
};

export const scanBatchContractAuditHandler = async (req, res) => {
  try {
    const result = await scanBatchContractAudit(req.user, req.body || {});
    return res.status(200).json({
      success: true,
      message: `Đã quét ${result.scanned_count} hợp đồng, phát hiện ${result.flagged_count} hợp đồng có lỗi`,
      data: result,
    });
  } catch (error) {
    console.error("[contract-audit] batch scan error:", error);
    return res.status(500).json({
      success: false,
      message: "Có lỗi xảy ra khi quét hàng loạt hợp đồng",
    });
  }
};

export const saveContractAuditRevisionHandler = async (req, res) => {
  try {
    const result = await saveContractAuditRevision(
      req.user,
      req.params.contractId,
      req.body || {},
    );
    if (result.badRequest) {
      return res.status(400).json({ success: false, message: result.badRequest });
    }
    if (result.notFound) {
      return res.status(404).json({ success: false, message: "Không tìm thấy hợp đồng" });
    }
    return res.status(200).json({
      success: true,
      message: "Đã lưu nội dung hợp đồng sau chỉnh sửa",
      data: result,
    });
  } catch (error) {
    console.error("[contract-audit] save error:", error);
    return res.status(500).json({
      success: false,
      message: "Không thể lưu thay đổi hợp đồng",
    });
  }
};

export const sendAuditProposalHandler = async (req, res) => {
  try {
    const result = await sendAuditProposalToEmployee(
      req.user,
      req.params.contractId,
      req.body || {},
    );
    if (result.badRequest) {
      return res.status(400).json({ success: false, message: result.badRequest });
    }
    if (result.notFound) {
      return res.status(404).json({ success: false, message: "Không tìm thấy hợp đồng" });
    }
    return res.status(200).json({
      success: true,
      message: `Đã gửi thông báo thay đổi hợp đồng cho nhân viên ${result.employee_name}`,
      data: result,
    });
  } catch (error) {
    console.error("[contract-audit] send-to-employee error:", error);
    return res.status(500).json({
      success: false,
      message: "Không thể gửi đề xuất sửa đổi cho nhân viên",
    });
  }
};

export const listMyAuditProposalsHandler = async (req, res) => {
  try {
    const data = await listMyAuditProposals(req.user);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    console.error("[contract-audit] my-proposals error:", error);
    return res.status(500).json({
      success: false,
      message: "Không thể tải danh sách đề xuất sửa đổi hợp đồng",
    });
  }
};

export const employeeRespondAuditHandler = async (req, res) => {
  try {
    const result = await respondToAuditProposalAsEmployee(
      req.user,
      req.params.contractId,
      req.body || {},
    );
    if (result.badRequest) {
      return res.status(400).json({ success: false, message: result.badRequest });
    }
    if (result.forbidden) {
      return res.status(403).json({ success: false, message: result.forbidden });
    }
    if (result.notFound) {
      return res.status(404).json({ success: false, message: "Không tìm thấy đề xuất sửa đổi" });
    }
    return res.status(200).json({
      success: true,
      message:
        result.workflow_status === "EMPLOYEE_REJECTED"
          ? "Đã gửi lý do không đồng ý về HR và khôi phục hợp đồng về bản gốc."
          : "Đã ký xác nhận đồng ý! Hồ sơ đã được chuyển trình Giám đốc ký duyệt.",
      data: result,
    });
  } catch (error) {
    console.error("[contract-audit] employee-respond error:", error);
    return res.status(500).json({
      success: false,
      message: "Không thể xử lý phản hồi của nhân viên",
    });
  }
};

export const directorSignAuditHandler = async (req, res) => {
  try {
    const result = await directorSignAuditProposal(
      req.user,
      req.params.contractId,
      req.body || {},
    );
    if (result.badRequest) {
      return res.status(400).json({ success: false, message: result.badRequest });
    }
    if (result.forbidden) {
      return res.status(403).json({ success: false, message: result.forbidden });
    }
    if (result.notFound) {
      return res.status(404).json({ success: false, message: "Không tìm thấy hồ sơ sửa đổi" });
    }
    return res.status(200).json({
      success: true,
      message: `Đã ký ban hành hợp đồng mới ${result.new_contract_code} (hợp đồng cũ ${result.old_contract_code} đã vô hiệu).`,
      data: result,
    });
  } catch (error) {
    console.error("[contract-audit] director-sign error:", error);
    return res.status(500).json({
      success: false,
      message: "Không thể ký phê duyệt hợp đồng mới",
    });
  }
};
