import express from "express";
import { verifyToken } from "../middlewares/auth.middleware.js";
import {
  getProjectMembers,
  getProjects,
  getWorkHistories,
  postProject,
  postProjectMember,
  postWorkHistory,
  putProject,
  putProjectMember,
  putWorkHistory,
} from "../controllers/work-projects/workProjects.controller.js";

const routerWorkProjects = express.Router();

routerWorkProjects.use(verifyToken);

// Quá trình làm việc
routerWorkProjects.get("/work-histories", getWorkHistories);
routerWorkProjects.post("/work-histories", postWorkHistory);
routerWorkProjects.put("/work-histories/:id", putWorkHistory);

// Dự án
routerWorkProjects.get("/projects", getProjects);
routerWorkProjects.post("/projects", postProject);
routerWorkProjects.put("/projects/:id", putProject);

// Phân công nhân viên, vai trò chi tiết & độ hoàn thành deadline
routerWorkProjects.get("/project-members", getProjectMembers);
routerWorkProjects.post("/project-members", postProjectMember);
routerWorkProjects.put("/project-members/:id", putProjectMember);

export default routerWorkProjects;
