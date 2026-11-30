import multer from "multer";

const draftUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, callback) => {
    const extension = String(file.originalname || "")
      .split(".")
      .pop()
      ?.toLowerCase();
    if (!["docx", "pdf"].includes(extension)) {
      return callback(new Error("Chỉ chấp nhận file hợp đồng .docx hoặc .pdf"));
    }
    return callback(null, true);
  },
}).single("file");

export const uploadDraftContractFile = (req, res, next) => {
  draftUpload(req, res, (error) => {
    if (error) {
      return res.status(400).json({
        success: false,
        message: error.message || "Không thể upload file hợp đồng dự thảo",
      });
    }
    return next();
  });
};
