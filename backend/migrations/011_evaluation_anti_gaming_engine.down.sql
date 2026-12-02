-- Rollback Migration 011: Comprehensive Anti-Gaming HR Evaluation Engine
DROP TABLE IF EXISTS evaluation_goal_unlock_logs;
DROP TABLE IF EXISTS project_tasks;
DROP TABLE IF EXISTS projects;
DROP TABLE IF EXISTS promotion_nominations;
DROP TABLE IF EXISTS evaluation_calibration_logs;
DROP TABLE IF EXISTS evaluation_360_feedback;
DROP TABLE IF EXISTS evaluation_items;
DROP TABLE IF EXISTS evaluation_records;
DROP TABLE IF EXISTS evaluation_department_kpis;
DROP TABLE IF EXISTS evaluation_cycles;
DROP TABLE IF EXISTS evaluation_template_weights;
DROP TABLE IF EXISTS evaluation_templates;
