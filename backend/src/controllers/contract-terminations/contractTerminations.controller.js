import {
  approveContractTermination,
  cancelContractTermination,
  checkRenewalConflict,
  completeContractTermination,
  createContractTermination,
  getContractTerminationDetail,
  getTerminationFileDownload,
  listContractTerminations,
  markReadyToSignTermination,
  rejectContractTermination,
  submitContractTermination,
  updateContractTermination,
  uploadTerminationFile,
} from "../../services/contract-terminations/contractTerminations.service.js";

const handle =
  (operation, message, status = 200) =>
  async (req, res) => {
    try {
      const data = await operation(req);
      return res.status(status).json({ success: true, message, data });
    } catch (error) {
      if (!error.status) console.error(message, error);
      const body = {
        success: false,
        message: error.status
          ? error.message
          : "Không thể xử lý yêu cầu thanh lý hợp đồng",
      };
      if (error.code) body.code = error.code;
      if (error.renewals) body.renewals = error.renewals;
      return res.status(error.status || 500).json(body);
    }
  };

export const checkRenewalConflictHandler = handle(
  (req) => checkRenewalConflict(req.params.contractId),
  "Kiểm tra xung đột tái ký",
  200,
);

export const listTerminationsHandler = handle(
  (req) => listContractTerminations(req.user, req.query),
  "Danh sách thanh lý hợp đồng",
  200,
);

export const getTerminationDetailHandler = handle(
  (req) => getContractTerminationDetail(req.user, req.params.id),
  "Chi tiết phiếu thanh lý hợp đồng",
  200,
);

export const createTerminationHandler = handle(
  (req) => createContractTermination(req.user, req.body),
  "Đã tạo phiếu thanh lý hợp đồng",
  201,
);

export const updateTerminationHandler = handle(
  (req) => updateContractTermination(req.user, req.params.id, req.body),
  "Đã cập nhật phiếu thanh lý hợp đồng",
  200,
);

export const submitTerminationHandler = handle(
  (req) => submitContractTermination(req.user, req.params.id),
  "Đã trình duyệt thanh lý hợp đồng",
  200,
);

export const approveTerminationHandler = handle(
  (req) => approveContractTermination(req.user, req.params.id, req.body),
  "Đã duyệt, chuyển sang bàn giao",
  200,
);

export const rejectTerminationHandler = handle(
  (req) => rejectContractTermination(req.user, req.params.id, req.body),
  "Đã trả về nháp",
  200,
);

export const readyToSignTerminationHandler = handle(
  (req) => markReadyToSignTermination(req.user, req.params.id, req.body),
  "Đã hoàn tất bàn giao, sẵn sàng ký thanh lý",
  200,
);

export const completeTerminationHandler = handle(
  (req) => completeContractTermination(req.user, req.params.id, req.body),
  "Đã hoàn tất thanh lý hợp đồng",
  200,
);

export const cancelTerminationHandler = handle(
  (req) => cancelContractTermination(req.user, req.params.id, req.body),
  "Đã hủy phiếu thanh lý hợp đồng",
  200,
);

export const uploadTerminationFileHandler = handle(
  (req) =>
    uploadTerminationFile(
      req.user,
      req.params.id,
      req.body?.file_category || req.query?.file_category,
      req.file,
    ),
  "Đã tải lên tài liệu thanh lý",
  200,
);

export const downloadTerminationFileHandler = async (req, res) => {
  try {
    const file = await getTerminationFileDownload(
      req.user,
      req.params.id,
      req.params.category,
    );
    res.setHeader("Content-Type", file.mimeType);
    return res.download(file.fullPath, file.fileName);
  } catch (error) {
    return res.status(error.status || 500).json({
      success: false,
      message: error.status ? error.message : "Không thể tải file thanh lý",
    });
  }
};
