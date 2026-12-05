import {
  getHiredCandidateById,
  listHiredCandidates,
} from "../../services/hired-candidates/hiredCandidates.service.js";

export const listHiredCandidatesHandler = async (req, res) => {
  try {
    const candidates = await listHiredCandidates(req.query || {});
    return res.status(200).json({
      success: true,
      total: candidates.length,
      data: candidates,
      candidates,
    });
  } catch (error) {
    console.error("Lỗi lấy danh sách người trúng tuyển:", error);
    return res.status(500).json({
      success: false,
      message: "Có lỗi xảy ra khi lấy danh sách người trúng tuyển",
    });
  }
};

export const getHiredCandidateDetailHandler = async (req, res) => {
  try {
    const candidate = await getHiredCandidateById(req.params.id);
    if (!candidate) {
      return res.status(404).json({
        success: false,
        message: "Không tìm thấy người trúng tuyển",
      });
    }
    return res.status(200).json({
      success: true,
      data: candidate,
    });
  } catch (error) {
    console.error("Lỗi lấy chi tiết người trúng tuyển:", error);
    return res.status(500).json({
      success: false,
      message: "Có lỗi xảy ra khi lấy chi tiết người trúng tuyển",
    });
  }
};
