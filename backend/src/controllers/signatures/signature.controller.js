import {
  getMySignature,
  saveMySignature,
} from "../../services/signatures/signature.service.js";

const handle = (operation, message, status = 200) => async (req, res) => {
  try {
    return res
      .status(status)
      .json({ success: true, message, data: await operation(req) });
  } catch (error) {
    if (!error.status) console.error(message, error);
    return res.status(error.status || 500).json({
      success: false,
      message: error.status ? error.message : "Không thể xử lý yêu cầu",
    });
  }
};

export const getSignatureMe = handle(
  (req) => getMySignature(req.user),
  "Chữ ký cá nhân",
);

export const putSignatureMe = handle(
  (req) => saveMySignature(req.user, req.body),
  "Đã lưu chữ ký",
);
