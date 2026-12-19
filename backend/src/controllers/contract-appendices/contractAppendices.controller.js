import {
  activateContractAppendix,
  approveContractAppendix,
  cancelContractAppendix,
  createContractAppendix,
  getAppendixFileDownload,
  getContractAppendixDetail,
  listContractAppendices,
  rejectContractAppendix,
  signContractAppendix,
  submitContractAppendix,
  updateContractAppendix,
  uploadAppendixFile,
} from "../../services/contract-appendices/contractAppendices.service.js";

const handle =
  (operation, message, status = 200) =>
  async (req, res) => {
    try {
      const data = await operation(req);
      return res.status(status).json({ success: true, message, data });
    } catch (error) {
      if (!error.status) console.error(message, error);
      return res.status(error.status || 500).json({
        success: false,
        message: error.status ? error.message : "Không thể xử lý yêu cầu phụ lục hợp đồng",
      });
    }
  };

export const listAppendicesHandler = handle(
  (req) => listContractAppendices(req.user, req.query),
  "Danh sách phụ lục hợp đồng",
  200,
);

export const getAppendixDetailHandler = handle(
  (req) => getContractAppendixDetail(req.user, req.params.id),
  "Chi tiết phụ lục hợp đồng",
  200,
);

export const createAppendixHandler = handle(
  (req) => createContractAppendix(req.user, req.body),
  "Đã tạo phụ lục hợp đồng",
  201,
);

export const updateAppendixHandler = handle(
  (req) => updateContractAppendix(req.user, req.params.id, req.body),
  "Đã cập nhật phụ lục hợp đồng",
  200,
);

export const submitAppendixHandler = handle(
  (req) => submitContractAppendix(req.user, req.params.id),
  "Đã trình duyệt phụ lục hợp đồng",
  200,
);

export const approveAppendixHandler = handle(
  (req) => approveContractAppendix(req.user, req.params.id, req.body),
  "Đã phê duyệt phụ lục hợp đồng",
  200,
);

export const rejectAppendixHandler = handle(
  (req) => rejectContractAppendix(req.user, req.params.id, req.body),
  "Đã từ chối phụ lục hợp đồng",
  200,
);

export const signAppendixHandler = handle(
  (req) => signContractAppendix(req.user, req.params.id),
  "Đã ký phụ lục hợp đồng",
  200,
);

export const activateAppendixHandler = handle(
  (req) => activateContractAppendix(req.user, req.params.id),
  "Đã kích hoạt phụ lục hợp đồng",
  200,
);

export const cancelAppendixHandler = handle(
  (req) => cancelContractAppendix(req.user, req.params.id, req.body),
  "Đã hủy phụ lục hợp đồng",
  200,
);

export const uploadAppendixFileHandler = handle(
  (req) => uploadAppendixFile(req.user, req.params.id, req.file),
  "Đã tải lên file phụ lục hợp đồng",
  200,
);

export const downloadAppendixFileHandler = async (req, res) => {
  try {
    const file = await getAppendixFileDownload(req.user, req.params.id);
    res.setHeader("Content-Type", file.mimeType);
    return res.download(file.fullPath, file.fileName);
  } catch (error) {
    return res.status(error.status || 500).json({
      success: false,
      message: error.status ? error.message : "Không thể tải file phụ lục",
    });
  }
};
