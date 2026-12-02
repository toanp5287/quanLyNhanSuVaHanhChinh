import {
  createProject,
  createProjectMember,
  createWorkHistory,
  listProjectMembers,
  listProjects,
  listWorkHistories,
  updateProject,
  updateProjectMember,
  updateWorkHistory,
} from "../../services/work-projects/workProjects.service.js";

const handleError = (res, error, fallback) => {
  if (!error.status) console.error(fallback, error);
  return res.status(error.status || 500).json({
    success: false,
    message: error.status ? error.message : fallback,
  });
};

export const getWorkHistories = async (req, res) => {
  try {
    const data = await listWorkHistories(req.user, req.query);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    return handleError(res, error, "Không thể tải danh sách quá trình làm việc.");
  }
};

export const postWorkHistory = async (req, res) => {
  try {
    const data = await createWorkHistory(req.user, req.body);
    return res.status(201).json({
      success: true,
      message: "Đã thêm bản ghi quá trình làm việc.",
      data,
    });
  } catch (error) {
    return handleError(res, error, "Không thể thêm quá trình làm việc.");
  }
};

export const putWorkHistory = async (req, res) => {
  try {
    const data = await updateWorkHistory(req.user, req.params.id, req.body);
    return res.status(200).json({
      success: true,
      message: "Đã cập nhật quá trình làm việc.",
      data,
    });
  } catch (error) {
    return handleError(res, error, "Không thể cập nhật quá trình làm việc.");
  }
};

export const getProjects = async (req, res) => {
  try {
    const data = await listProjects(req.user, req.query);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    return handleError(res, error, "Không thể tải danh sách dự án.");
  }
};

export const postProject = async (req, res) => {
  try {
    const data = await createProject(req.user, req.body);
    return res.status(201).json({
      success: true,
      message: "Đã tạo dự án mới.",
      data,
    });
  } catch (error) {
    return handleError(res, error, "Không thể tạo dự án mới.");
  }
};

export const putProject = async (req, res) => {
  try {
    const data = await updateProject(req.user, req.params.id, req.body);
    return res.status(200).json({
      success: true,
      message: "Đã cập nhật dự án.",
      data,
    });
  } catch (error) {
    return handleError(res, error, "Không thể cập nhật dự án.");
  }
};

export const getProjectMembers = async (req, res) => {
  try {
    const data = await listProjectMembers(req.user, req.query);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    return handleError(res, error, "Không thể tải danh sách phân công dự án.");
  }
};

export const postProjectMember = async (req, res) => {
  try {
    const data = await createProjectMember(req.user, req.body);
    return res.status(201).json({
      success: true,
      message: "Đã phân công nhân viên vào dự án.",
      data,
    });
  } catch (error) {
    return handleError(res, error, "Không thể phân công nhân viên vào dự án.");
  }
};

export const putProjectMember = async (req, res) => {
  try {
    const data = await updateProjectMember(req.user, req.params.id, req.body);
    return res.status(200).json({
      success: true,
      message: "Đã cập nhật tiến độ & vai trò dự án.",
      data,
    });
  } catch (error) {
    return handleError(res, error, "Không thể cập nhật phân công dự án.");
  }
};
