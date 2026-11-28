SET GLOBAL tidb_enable_check_constraint = ON;
SET SESSION sql_mode = CONCAT(@@sql_mode, ',ERROR_FOR_DIVISION_BY_ZERO');

SELECT 'PHASE_0_PRECHECK' AS phase, 'START' AS status, DATABASE() AS db_name, @@version AS db_version, @@collation_database AS db_collation;
SELECT 'CHECK_FEATURE_STOP' AS stop_reason, @@global.tidb_enable_check_constraint AS check_feature, 1 / (CASE WHEN LOWER(CAST(@@global.tidb_enable_check_constraint AS CHAR)) IN ('on','1') THEN 1 ELSE 0 END) AS stop_flag;
SELECT 'SQL_MODE_STOP' AS stop_reason, @@sql_mode AS active_sql_mode, 1 / (CASE WHEN @@sql_mode LIKE '%ERROR_FOR_DIVISION_BY_ZERO%' THEN 1 ELSE 0 END) AS stop_flag;
SELECT 'DATABASE_STOP' AS stop_reason, DATABASE() AS db_name, 1 / (CASE WHEN DATABASE() IS NOT NULL THEN 1 ELSE 0 END) AS stop_flag;
SELECT 'BASE_TABLES_STOP' AS stop_reason, missing_tables, 1 / (CASE WHEN missing_tables = 0 THEN 1 ELSE 0 END) AS stop_flag FROM (SELECT 6 - COUNT(*) AS missing_tables FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN ('contracts','contract_files','users','employees','permissions','notifications')) x;
SELECT 'NOTIFICATION_COLUMN_STOP' AS stop_reason, matching_columns, 1 / (CASE WHEN matching_columns = 1 THEN 1 ELSE 0 END) AS stop_flag FROM (SELECT COUNT(*) AS matching_columns FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'notifications' AND COLUMN_NAME = 'event_key') x;
SELECT 'NOTIFICATION_INDEX_STOP' AS stop_reason, blocking_rows, 1 / (CASE WHEN blocking_rows = 0 THEN 1 ELSE 0 END) AS stop_flag FROM (SELECT COUNT(*) AS blocking_rows FROM (SELECT INDEX_NAME FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'notifications' AND INDEX_NAME = 'uk_notification_event' GROUP BY INDEX_NAME HAVING NOT (COUNT(*) = 2 AND MAX(NON_UNIQUE) = 0 AND SUM(CASE WHEN (SEQ_IN_INDEX = 1 AND COLUMN_NAME = 'recipient_user_id') OR (SEQ_IN_INDEX = 2 AND COLUMN_NAME = 'event_key') THEN 1 ELSE 0 END) = 2)) d) x;
SELECT 'NOTIFICATION_DUPLICATE_STOP' AS stop_reason, blocking_rows, 1 / (CASE WHEN blocking_rows = 0 THEN 1 ELSE 0 END) AS stop_flag FROM (SELECT COUNT(*) AS blocking_rows FROM (SELECT 1 FROM notifications WHERE event_key IS NULL OR event_key = '' OR recipient_user_id IS NULL UNION ALL SELECT 1 FROM notifications GROUP BY recipient_user_id, event_key HAVING COUNT(*) > 1) d) x;
SELECT 'NOTIFICATION_KEY_CANONICAL' AS decision, 'event_key' AS canonical_key, 'dedupe_key' AS non_authoritative_key, 'NO_NEW_TABLE' AS scope;
SELECT 'PHASE_0_COLUMN_DRIFT_STOP' AS stop_reason, blocking_rows, 1 / (CASE WHEN blocking_rows = 0 THEN 1 ELSE 0 END) AS stop_flag FROM (SELECT COUNT(*) AS blocking_rows FROM (SELECT e.TABLE_NAME, e.COLUMN_NAME FROM (SELECT 'contract_renewals' AS TABLE_NAME, 'proposed_job_title' AS COLUMN_NAME, 'varchar' AS expected_data_type, 'varchar(150)' AS expected_column_type, 'YES' AS expected_nullable, 1 AS expected_default_null, CAST(NULL AS CHAR) AS expected_default, '' AS expected_extra, CAST(NULL AS CHAR) AS expected_expression UNION ALL SELECT 'contract_renewals', 'proposed_job_details_json', 'json', 'json', 'YES', 1, CAST(NULL AS CHAR), '', CAST(NULL AS CHAR) UNION ALL SELECT 'contract_renewals', 'proposed_work_location_json', 'json', 'json', 'YES', 1, CAST(NULL AS CHAR), '', CAST(NULL AS CHAR) UNION ALL SELECT 'contract_renewals', 'proposed_working_time_json', 'json', 'json', 'YES', 1, CAST(NULL AS CHAR), '', CAST(NULL AS CHAR) UNION ALL SELECT 'contract_renewals', 'proposed_insurance_json', 'json', 'json', 'YES', 1, CAST(NULL AS CHAR), '', CAST(NULL AS CHAR) UNION ALL SELECT 'contract_renewals', 'proposed_changes_json', 'json', 'json', 'YES', 1, CAST(NULL AS CHAR), '', CAST(NULL AS CHAR) UNION ALL SELECT 'contract_renewals', 'proposal_reason', 'text', 'text', 'YES', 1, CAST(NULL AS CHAR), '', CAST(NULL AS CHAR) UNION ALL SELECT 'contract_renewals', 'open_old_contract_id', 'int', 'int(11)', 'YES', 1, CAST(NULL AS CHAR), 'STORED', 'casewhenis_open=1thenold_contract_idelsenullend' UNION ALL SELECT 'contract_renewal_logs', 'recipient_user_id', 'int', 'int(11)', 'YES', 1, CAST(NULL AS CHAR), '', CAST(NULL AS CHAR) UNION ALL SELECT 'contract_renewal_logs', 'recipient_employee_id', 'int', 'int(11)', 'YES', 1, CAST(NULL AS CHAR), '', CAST(NULL AS CHAR) UNION ALL SELECT 'contract_renewal_logs', 'request_content', 'text', 'text', 'YES', 1, CAST(NULL AS CHAR), '', CAST(NULL AS CHAR) UNION ALL SELECT 'contract_renewal_logs', 'reminder_sequence', 'smallint', 'smallint(6)', 'YES', 1, CAST(NULL AS CHAR), '', CAST(NULL AS CHAR) UNION ALL SELECT 'contracts', 'renewal_case_id', 'bigint', 'bigint(20)', 'YES', 1, CAST(NULL AS CHAR), '', CAST(NULL AS CHAR) UNION ALL SELECT 'contracts', 'previous_contract_id', 'int', 'int(11)', 'YES', 1, CAST(NULL AS CHAR), '', CAST(NULL AS CHAR) UNION ALL SELECT 'contracts', 'effective_date', 'date', 'date', 'YES', 1, CAST(NULL AS CHAR), '', CAST(NULL AS CHAR) UNION ALL SELECT 'contracts', 'signed_at', 'datetime', 'datetime', 'YES', 1, CAST(NULL AS CHAR), '', CAST(NULL AS CHAR) UNION ALL SELECT 'contracts', 'signed_by_company_user_id', 'int', 'int(11)', 'YES', 1, CAST(NULL AS CHAR), '', CAST(NULL AS CHAR) UNION ALL SELECT 'contracts', 'signed_by_company_name', 'varchar', 'varchar(150)', 'YES', 1, CAST(NULL AS CHAR), '', CAST(NULL AS CHAR) UNION ALL SELECT 'contracts', 'signed_by_employee_id', 'int', 'int(11)', 'YES', 1, CAST(NULL AS CHAR), '', CAST(NULL AS CHAR) UNION ALL SELECT 'contracts', 'signed_by_employee_name', 'varchar', 'varchar(150)', 'YES', 1, CAST(NULL AS CHAR), '', CAST(NULL AS CHAR) UNION ALL SELECT 'contracts', 'superseded_at', 'datetime', 'datetime', 'YES', 1, CAST(NULL AS CHAR), '', CAST(NULL AS CHAR) UNION ALL SELECT 'contracts', 'actual_end_reason', 'varchar', 'varchar(50)', 'YES', 1, CAST(NULL AS CHAR), '', CAST(NULL AS CHAR) UNION ALL SELECT 'contracts', 'actual_end_at', 'datetime', 'datetime', 'YES', 1, CAST(NULL AS CHAR), '', CAST(NULL AS CHAR) UNION ALL SELECT 'contract_files', 'renewal_case_id', 'bigint', 'bigint(20)', 'YES', 1, CAST(NULL AS CHAR), '', CAST(NULL AS CHAR) UNION ALL SELECT 'contract_files', 'file_category', 'varchar', 'varchar(40)', 'NO', 0, 'CONTRACT_OTHER', '', CAST(NULL AS CHAR) UNION ALL SELECT 'contract_files', 'file_group_code', 'varchar', 'varchar(64)', 'NO', 0, 'LEGACY_DEFAULT', '', CAST(NULL AS CHAR) UNION ALL SELECT 'contract_files', 'version_no', 'int', 'int(11)', 'NO', 0, '1', '', CAST(NULL AS CHAR) UNION ALL SELECT 'contract_files', 'is_current', 'tinyint', 'tinyint(1)', 'NO', 0, '1', '', CAST(NULL AS CHAR) UNION ALL SELECT 'contract_files', 'replaced_file_id', 'int', 'int(11)', 'YES', 1, CAST(NULL AS CHAR), '', CAST(NULL AS CHAR) UNION ALL SELECT 'contract_files', 'checksum_sha256', 'char', 'char(64)', 'YES', 1, CAST(NULL AS CHAR), '', CAST(NULL AS CHAR) UNION ALL SELECT 'contract_files', 'uploaded_by_user_id', 'int', 'int(11)', 'YES', 1, CAST(NULL AS CHAR), '', CAST(NULL AS CHAR) UNION ALL SELECT 'contract_files', 'storage_provider', 'varchar', 'varchar(20)', 'NO', 0, 'LOCAL', '', CAST(NULL AS CHAR) UNION ALL SELECT 'contract_files', 'note', 'text', 'text', 'YES', 1, CAST(NULL AS CHAR), '', CAST(NULL AS CHAR) UNION ALL SELECT 'contract_files', 'current_flag', 'tinyint', 'tinyint(1)', 'YES', 1, CAST(NULL AS CHAR), 'STORED', 'casewhenis_current=1then1elsenullend') e LEFT JOIN information_schema.COLUMNS c ON c.TABLE_SCHEMA = DATABASE() AND c.TABLE_NAME = e.TABLE_NAME AND c.COLUMN_NAME = e.COLUMN_NAME WHERE c.COLUMN_NAME IS NOT NULL AND (c.DATA_TYPE <> e.expected_data_type OR c.COLUMN_TYPE <> e.expected_column_type OR c.IS_NULLABLE <> e.expected_nullable OR (e.expected_default_null = 1 AND c.COLUMN_DEFAULT IS NOT NULL) OR (e.expected_default_null = 0 AND (c.COLUMN_DEFAULT IS NULL OR TRIM(BOTH '''' FROM CAST(c.COLUMN_DEFAULT AS CHAR)) <> e.expected_default)) OR (e.expected_extra = '' AND COALESCE(c.EXTRA, '') <> '') OR (e.expected_extra <> '' AND COALESCE(c.EXTRA, '') NOT LIKE CONCAT('%', e.expected_extra, '%')) OR (e.expected_expression IS NOT NULL AND LOWER(REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(c.GENERATION_EXPRESSION, ''), ' ', ''), CHAR(96), ''), CHAR(10), ''), CHAR(13), '')) <> e.expected_expression))) d) x;
SELECT 'PHASE_0_CHECK_DRIFT_STOP' AS stop_reason, blocking_rows, 1 / (CASE WHEN blocking_rows = 0 THEN 1 ELSE 0 END) AS stop_flag FROM (SELECT COUNT(*) AS blocking_rows FROM (SELECT e.TABLE_NAME, e.CONSTRAINT_NAME FROM (SELECT 'contract_renewals' AS TABLE_NAME, 'chk_cr_is_open' AS CONSTRAINT_NAME, 'is_openin(0,1)' AS expected_clause UNION ALL SELECT 'contract_renewal_assignments', 'chk_cra_is_current', 'is_currentin(0,1)' UNION ALL SELECT 'contract_renewal_assignments', 'chk_cra_current_flag', 'current_flagisnullorcurrent_flag=1' UNION ALL SELECT 'contract_renewal_logs', 'chk_crl_actor_type', 'actor_typein(''system'',''user'')' UNION ALL SELECT 'contract_files', 'chk_cf_is_current', 'is_currentin(0,1)' UNION ALL SELECT 'contract_files', 'chk_cf_current_flag', 'current_flagisnullorcurrent_flag=1' UNION ALL SELECT 'contract_files', 'chk_cf_version_no', 'version_no>=1' UNION ALL SELECT 'contracts', 'chk_contracts_previous_not_self', 'previous_contract_idisnullorprevious_contract_id<>id' UNION ALL SELECT 'contracts', 'chk_contracts_effective_after_start', 'effective_dateisnullorstart_dateisnulloreffective_date>=start_date') e LEFT JOIN information_schema.TIDB_CHECK_CONSTRAINTS c ON c.CONSTRAINT_SCHEMA = DATABASE() AND c.TABLE_NAME = e.TABLE_NAME AND c.CONSTRAINT_NAME = e.CONSTRAINT_NAME WHERE c.CONSTRAINT_NAME IS NOT NULL AND LOWER(TRIM(BOTH '()' FROM REPLACE(REPLACE(REPLACE(REPLACE(c.CHECK_CLAUSE, ' ', ''), CHAR(96), ''), CHAR(10), ''), CHAR(13), ''))) <> e.expected_clause) d) x;
SELECT 'PHASE_0_FK_DRIFT_STOP' AS stop_reason, blocking_rows, 1 / (CASE WHEN blocking_rows = 0 THEN 1 ELSE 0 END) AS stop_flag FROM (SELECT COUNT(*) AS blocking_rows FROM (SELECT e.CONSTRAINT_NAME FROM (SELECT 'fk_cr_old_contract' AS CONSTRAINT_NAME, 'contract_renewals' AS TABLE_NAME, 'old_contract_id' AS COLUMN_NAME, 'contracts' AS REFERENCED_TABLE_NAME, 'id' AS REFERENCED_COLUMN_NAME, 'NO ACTION' AS expected_delete_rule, 'NO ACTION' AS expected_update_rule UNION ALL SELECT 'fk_cr_employee', 'contract_renewals', 'employee_id', 'employees', 'id', 'NO ACTION', 'NO ACTION' UNION ALL SELECT 'fk_cr_new_contract', 'contract_renewals', 'new_contract_id', 'contracts', 'id', 'NO ACTION', 'NO ACTION' UNION ALL SELECT 'fk_cr_assignee_user', 'contract_renewals', 'current_assignee_user_id', 'users', 'id', 'NO ACTION', 'NO ACTION' UNION ALL SELECT 'fk_cr_detected_by', 'contract_renewals', 'detected_by_user_id', 'users', 'id', 'NO ACTION', 'NO ACTION' UNION ALL SELECT 'fk_cr_approved_by', 'contract_renewals', 'approved_by_user_id', 'users', 'id', 'NO ACTION', 'NO ACTION' UNION ALL SELECT 'fk_cr_created_by', 'contract_renewals', 'created_by_user_id', 'users', 'id', 'NO ACTION', 'NO ACTION' UNION ALL SELECT 'fk_cr_updated_by', 'contract_renewals', 'updated_by_user_id', 'users', 'id', 'NO ACTION', 'NO ACTION' UNION ALL SELECT 'fk_cra_renewal', 'contract_renewal_assignments', 'renewal_case_id', 'contract_renewals', 'id', 'NO ACTION', 'NO ACTION' UNION ALL SELECT 'fk_cra_assignee_user', 'contract_renewal_assignments', 'assignee_user_id', 'users', 'id', 'NO ACTION', 'NO ACTION' UNION ALL SELECT 'fk_cra_assigned_by', 'contract_renewal_assignments', 'assigned_by_user_id', 'users', 'id', 'NO ACTION', 'NO ACTION' UNION ALL SELECT 'fk_cra_assignee_employee', 'contract_renewal_assignments', 'assignee_employee_id', 'employees', 'id', 'NO ACTION', 'NO ACTION' UNION ALL SELECT 'fk_crah_renewal', 'contract_renewal_assignment_histories', 'renewal_case_id', 'contract_renewals', 'id', 'NO ACTION', 'NO ACTION' UNION ALL SELECT 'fk_crah_assignment', 'contract_renewal_assignment_histories', 'assignment_id', 'contract_renewal_assignments', 'id', 'NO ACTION', 'NO ACTION' UNION ALL SELECT 'fk_crah_from_user', 'contract_renewal_assignment_histories', 'from_assignee_user_id', 'users', 'id', 'NO ACTION', 'NO ACTION' UNION ALL SELECT 'fk_crah_to_user', 'contract_renewal_assignment_histories', 'to_assignee_user_id', 'users', 'id', 'NO ACTION', 'NO ACTION' UNION ALL SELECT 'fk_crah_changed_by', 'contract_renewal_assignment_histories', 'changed_by_user_id', 'users', 'id', 'NO ACTION', 'NO ACTION' UNION ALL SELECT 'fk_crl_renewal', 'contract_renewal_logs', 'renewal_case_id', 'contract_renewals', 'id', 'NO ACTION', 'NO ACTION' UNION ALL SELECT 'fk_crl_actor_user', 'contract_renewal_logs', 'actor_user_id', 'users', 'id', 'NO ACTION', 'NO ACTION' UNION ALL SELECT 'fk_crl_actor_employee', 'contract_renewal_logs', 'actor_employee_id', 'employees', 'id', 'NO ACTION', 'NO ACTION' UNION ALL SELECT 'fk_crl_related_contract', 'contract_renewal_logs', 'related_contract_id', 'contracts', 'id', 'NO ACTION', 'NO ACTION' UNION ALL SELECT 'fk_contracts_renewal_case', 'contracts', 'renewal_case_id', 'contract_renewals', 'id', 'NO ACTION', 'NO ACTION' UNION ALL SELECT 'fk_contracts_previous', 'contracts', 'previous_contract_id', 'contracts', 'id', 'NO ACTION', 'NO ACTION' UNION ALL SELECT 'fk_contracts_signed_company_user', 'contracts', 'signed_by_company_user_id', 'users', 'id', 'NO ACTION', 'NO ACTION' UNION ALL SELECT 'fk_contracts_signed_employee', 'contracts', 'signed_by_employee_id', 'employees', 'id', 'NO ACTION', 'NO ACTION' UNION ALL SELECT 'fk_cf_replaced', 'contract_files', 'replaced_file_id', 'contract_files', 'id', 'NO ACTION', 'NO ACTION' UNION ALL SELECT 'fk_cf_renewal_case', 'contract_files', 'renewal_case_id', 'contract_renewals', 'id', 'NO ACTION', 'NO ACTION' UNION ALL SELECT 'fk_cf_uploaded_by_user', 'contract_files', 'uploaded_by_user_id', 'users', 'id', 'NO ACTION', 'NO ACTION' UNION ALL SELECT 'fk_crl_related_file', 'contract_renewal_logs', 'related_file_id', 'contract_files', 'id', 'NO ACTION', 'NO ACTION' UNION ALL SELECT 'fk_crl_recipient_user', 'contract_renewal_logs', 'recipient_user_id', 'users', 'id', 'RESTRICT', 'RESTRICT' UNION ALL SELECT 'fk_crl_recipient_employee', 'contract_renewal_logs', 'recipient_employee_id', 'employees', 'id', 'RESTRICT', 'RESTRICT') e LEFT JOIN information_schema.KEY_COLUMN_USAGE k ON k.TABLE_SCHEMA = DATABASE() AND k.TABLE_NAME = e.TABLE_NAME AND k.CONSTRAINT_NAME = e.CONSTRAINT_NAME LEFT JOIN information_schema.REFERENTIAL_CONSTRAINTS r ON r.CONSTRAINT_SCHEMA = DATABASE() AND r.CONSTRAINT_NAME = e.CONSTRAINT_NAME AND r.TABLE_NAME = e.TABLE_NAME AND r.REFERENCED_TABLE_NAME = e.REFERENCED_TABLE_NAME WHERE k.CONSTRAINT_NAME IS NOT NULL AND (k.COLUMN_NAME <> e.COLUMN_NAME OR k.REFERENCED_TABLE_NAME <> e.REFERENCED_TABLE_NAME OR k.REFERENCED_COLUMN_NAME <> e.REFERENCED_COLUMN_NAME OR r.CONSTRAINT_NAME IS NULL OR r.DELETE_RULE <> e.expected_delete_rule OR r.UPDATE_RULE <> e.expected_update_rule)) d) x;
SELECT 'PHASE_0_INDEX_DRIFT_STOP' AS stop_reason, blocking_rows, 1 / (CASE WHEN blocking_rows = 0 THEN 1 ELSE 0 END) AS stop_flag FROM (SELECT COUNT(*) AS blocking_rows FROM (SELECT e.TABLE_NAME, e.INDEX_NAME, e.expected_columns, e.expected_non_unique, COALESCE(GROUP_CONCAT(s.COLUMN_NAME ORDER BY s.SEQ_IN_INDEX SEPARATOR ','), '') AS actual_columns, COALESCE(MAX(s.NON_UNIQUE), -1) AS actual_non_unique FROM (SELECT 'contract_renewals' AS TABLE_NAME, 'PRIMARY' AS INDEX_NAME, 'id' AS expected_columns, 0 AS expected_non_unique UNION ALL SELECT 'contract_renewals', 'uk_cr_case_code', 'case_code', 0 UNION ALL SELECT 'contract_renewals', 'uk_cr_open_old_contract', 'open_old_contract_id', 0 UNION ALL SELECT 'contract_renewals', 'idx_cr_status_stage', 'status,current_stage', 1 UNION ALL SELECT 'contract_renewals', 'idx_cr_employee_status', 'employee_id,status', 1 UNION ALL SELECT 'contract_renewals', 'idx_cr_assignee_status', 'current_assignee_user_id,assignment_status,status', 1 UNION ALL SELECT 'contract_renewals', 'idx_cr_end_date', 'old_contract_end_date,status', 1 UNION ALL SELECT 'contract_renewals', 'idx_cr_result', 'result_code,completed_at', 1 UNION ALL SELECT 'contract_renewals', 'idx_cr_new_contract', 'new_contract_id', 1 UNION ALL SELECT 'contract_renewal_assignments', 'PRIMARY', 'id', 0 UNION ALL SELECT 'contract_renewal_assignments', 'uk_cra_current', 'renewal_case_id,stage_code,current_flag', 0 UNION ALL SELECT 'contract_renewal_assignments', 'uk_cra_case_current', 'renewal_case_id,current_flag', 0 UNION ALL SELECT 'contract_renewal_assignments', 'idx_cra_renewal_current', 'renewal_case_id,is_current', 1 UNION ALL SELECT 'contract_renewal_assignments', 'idx_cra_assignee_status', 'assignee_user_id,assignment_status', 1 UNION ALL SELECT 'contract_renewal_assignments', 'idx_cra_stage', 'stage_code,assignment_status', 1 UNION ALL SELECT 'contract_renewal_assignment_histories', 'PRIMARY', 'id', 0 UNION ALL SELECT 'contract_renewal_assignment_histories', 'idx_crah_renewal_changed', 'renewal_case_id,changed_at', 1 UNION ALL SELECT 'contract_renewal_assignment_histories', 'idx_crah_to_changed', 'to_assignee_user_id,changed_at', 1 UNION ALL SELECT 'contract_renewal_logs', 'PRIMARY', 'id', 0 UNION ALL SELECT 'contract_renewal_logs', 'idx_crl_renewal_created', 'renewal_case_id,created_at', 1 UNION ALL SELECT 'contract_renewal_logs', 'idx_crl_action', 'action_code,created_at', 1 UNION ALL SELECT 'contract_renewal_logs', 'idx_crl_actor', 'actor_user_id,created_at', 1 UNION ALL SELECT 'contracts', 'idx_contracts_renewal_case', 'renewal_case_id', 1 UNION ALL SELECT 'contracts', 'idx_contracts_previous', 'previous_contract_id', 1 UNION ALL SELECT 'contracts', 'idx_contracts_employee_status_end', 'employee_id,status,end_date', 1 UNION ALL SELECT 'contracts', 'idx_contracts_effective', 'effective_date', 1 UNION ALL SELECT 'contract_files', 'idx_cf_renewal', 'renewal_case_id', 1 UNION ALL SELECT 'contract_files', 'idx_cf_replaced', 'replaced_file_id', 1 UNION ALL SELECT 'contract_files', 'idx_cf_contract_cat', 'contract_id,file_category,is_current', 1 UNION ALL SELECT 'contract_files', 'uk_cf_group_ver', 'contract_id,file_group_code,version_no', 0 UNION ALL SELECT 'contract_files', 'uk_cf_group_current', 'contract_id,file_group_code,current_flag', 0 UNION ALL SELECT 'notifications', 'uk_notification_event', 'recipient_user_id,event_key', 0) e LEFT JOIN information_schema.STATISTICS s ON s.TABLE_SCHEMA = DATABASE() AND s.TABLE_NAME = e.TABLE_NAME AND s.INDEX_NAME = e.INDEX_NAME GROUP BY e.TABLE_NAME, e.INDEX_NAME, e.expected_columns, e.expected_non_unique HAVING MAX(s.INDEX_NAME) IS NOT NULL AND (actual_columns <> e.expected_columns OR actual_non_unique <> e.expected_non_unique)) d) x;
SELECT 'PHASE_0_PRECHECK' AS phase, 'COMPLETE' AS marker, 'PHASE_1_TABLES' AS next_phase;
SELECT 'PHASE_1_TABLES' AS phase, 'START' AS status, 'CREATE_TABLES' AS action;

CREATE TABLE IF NOT EXISTS contract_renewals (
  id BIGINT NOT NULL AUTO_INCREMENT, case_code VARCHAR(40) NOT NULL, old_contract_id INT NOT NULL,
  employee_id INT NOT NULL, department_id_snapshot INT NULL, manager_employee_id_snapshot INT NULL,
  new_contract_id INT NULL, status VARCHAR(40) NOT NULL DEFAULT 'DETECTED', result_code VARCHAR(40) NULL,
  current_stage VARCHAR(40) NOT NULL DEFAULT 'STEP_1_DETECTED', assignment_status VARCHAR(30) NOT NULL DEFAULT 'NOT_REQUIRED',
  current_assignee_user_id INT NULL, is_open TINYINT(1) NOT NULL DEFAULT 1,
  open_old_contract_id INT GENERATED ALWAYS AS (CASE WHEN is_open = 1 THEN old_contract_id ELSE NULL END) STORED,
  detected_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, detected_by_user_id INT NULL, old_contract_end_date DATE NULL,
  reminder_milestone_days SMALLINT NULL, response_due_at DATETIME NULL,
  legal_review_status VARCHAR(30) NOT NULL DEFAULT 'PENDING', legal_review_note TEXT NULL, renewal_count_snapshot JSON NULL,
  employee_intent VARCHAR(30) NULL, employee_intent_note TEXT NULL, employee_responded_at DATETIME NULL,
  manager_recommendation VARCHAR(30) NULL, manager_reason TEXT NULL, manager_evaluated_at DATETIME NULL,
  proposal_status VARCHAR(30) NULL, proposed_contract_type VARCHAR(80) NULL, proposed_start_date DATE NULL,
  proposed_end_date DATE NULL, proposed_signed_salary DECIMAL(15,2) NULL, proposed_insurance_salary DECIMAL(15,2) NULL,
  proposed_allowances_json JSON NULL, proposal_note TEXT NULL,
  proposed_job_title VARCHAR(150) NULL, proposed_job_details_json JSON NULL, proposed_work_location_json JSON NULL,
  proposed_working_time_json JSON NULL, proposed_insurance_json JSON NULL, proposed_changes_json JSON NULL,
  proposal_reason TEXT NULL, cb_review_status VARCHAR(30) NULL,
  cb_review_note TEXT NULL, approval_status VARCHAR(30) NULL, approved_by_user_id INT NULL,
  approved_at DATETIME NULL, approval_note TEXT NULL, draft_status VARCHAR(30) NULL,
  employee_review_status VARCHAR(30) NULL, employee_review_note TEXT NULL, sign_status VARCHAR(30) NULL,
  signed_at DATETIME NULL, completion_status VARCHAR(30) NULL, termination_notice_status VARCHAR(30) NULL,
  handover_status VARCHAR(30) NULL, final_settlement_status VARCHAR(30) NULL, special_case_code VARCHAR(50) NULL,
  special_case_note TEXT NULL, closed_reason TEXT NULL, created_by_user_id INT NULL, updated_by_user_id INT NULL,
  completed_at DATETIME NULL, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uk_cr_case_code (case_code),
  UNIQUE KEY uk_cr_open_old_contract (open_old_contract_id),
  KEY idx_cr_status_stage (status, current_stage),
  KEY idx_cr_employee_status (employee_id, status),
  KEY idx_cr_assignee_status (current_assignee_user_id, assignment_status, status),
  KEY idx_cr_end_date (old_contract_end_date, status),
  KEY idx_cr_result (result_code, completed_at),
  KEY idx_cr_new_contract (new_contract_id),
  CONSTRAINT fk_cr_old_contract FOREIGN KEY (old_contract_id) REFERENCES contracts(id),
  CONSTRAINT fk_cr_employee FOREIGN KEY (employee_id) REFERENCES employees(id),
  CONSTRAINT fk_cr_new_contract FOREIGN KEY (new_contract_id) REFERENCES contracts(id),
  CONSTRAINT fk_cr_assignee_user FOREIGN KEY (current_assignee_user_id) REFERENCES users(id),
  CONSTRAINT fk_cr_detected_by FOREIGN KEY (detected_by_user_id) REFERENCES users(id),
  CONSTRAINT fk_cr_approved_by FOREIGN KEY (approved_by_user_id) REFERENCES users(id),
  CONSTRAINT fk_cr_created_by FOREIGN KEY (created_by_user_id) REFERENCES users(id),
  CONSTRAINT fk_cr_updated_by FOREIGN KEY (updated_by_user_id) REFERENCES users(id),
  CONSTRAINT chk_cr_is_open CHECK (is_open IN (0,1)) ENFORCED
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS contract_renewal_assignments (
  id BIGINT NOT NULL AUTO_INCREMENT, renewal_case_id BIGINT NOT NULL, stage_code VARCHAR(40) NOT NULL,
  assignee_user_id INT NOT NULL, assignee_employee_id INT NULL, assigned_by_user_id INT NULL,
  assignment_status VARCHAR(30) NOT NULL DEFAULT 'ASSIGNED', is_current TINYINT(1) NOT NULL DEFAULT 1,
  current_flag TINYINT(1) GENERATED ALWAYS AS (CASE WHEN is_current = 1 THEN 1 ELSE NULL END) STORED,
  assigned_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, accepted_at DATETIME NULL, due_at DATETIME NULL,
  completed_at DATETIME NULL, note TEXT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uk_cra_current (renewal_case_id, stage_code, current_flag),
  UNIQUE KEY uk_cra_case_current (renewal_case_id, current_flag),
  KEY idx_cra_renewal_current (renewal_case_id, is_current),
  KEY idx_cra_assignee_status (assignee_user_id, assignment_status),
  KEY idx_cra_stage (stage_code, assignment_status),
  CONSTRAINT fk_cra_renewal FOREIGN KEY (renewal_case_id) REFERENCES contract_renewals(id),
  CONSTRAINT fk_cra_assignee_user FOREIGN KEY (assignee_user_id) REFERENCES users(id),
  CONSTRAINT fk_cra_assigned_by FOREIGN KEY (assigned_by_user_id) REFERENCES users(id),
  CONSTRAINT fk_cra_assignee_employee FOREIGN KEY (assignee_employee_id) REFERENCES employees(id),
  CONSTRAINT chk_cra_is_current CHECK (is_current IN (0,1)) ENFORCED,
  CONSTRAINT chk_cra_current_flag CHECK (current_flag IS NULL OR current_flag = 1) ENFORCED
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS contract_renewal_assignment_histories (
  id BIGINT NOT NULL AUTO_INCREMENT, renewal_case_id BIGINT NOT NULL, assignment_id BIGINT NULL,
  stage_code VARCHAR(40) NOT NULL, from_assignee_user_id INT NULL, to_assignee_user_id INT NULL,
  changed_by_user_id INT NULL, change_type VARCHAR(30) NOT NULL, reason TEXT NULL,
  changed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_crah_renewal_changed (renewal_case_id, changed_at),
  KEY idx_crah_to_changed (to_assignee_user_id, changed_at),
  CONSTRAINT fk_crah_renewal FOREIGN KEY (renewal_case_id) REFERENCES contract_renewals(id),
  CONSTRAINT fk_crah_assignment FOREIGN KEY (assignment_id) REFERENCES contract_renewal_assignments(id),
  CONSTRAINT fk_crah_from_user FOREIGN KEY (from_assignee_user_id) REFERENCES users(id),
  CONSTRAINT fk_crah_to_user FOREIGN KEY (to_assignee_user_id) REFERENCES users(id),
  CONSTRAINT fk_crah_changed_by FOREIGN KEY (changed_by_user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS contract_renewal_logs (
  id BIGINT NOT NULL AUTO_INCREMENT, renewal_case_id BIGINT NOT NULL, stage_code VARCHAR(40) NOT NULL,
  action_code VARCHAR(60) NOT NULL, from_status VARCHAR(40) NULL, to_status VARCHAR(40) NULL,
  actor_type VARCHAR(20) NOT NULL DEFAULT 'USER', actor_user_id INT NULL, actor_employee_id INT NULL,
  actor_role_id VARCHAR(30) NULL, comment TEXT NULL, payload_before JSON NULL, payload_after JSON NULL,
  recipient_user_id INT NULL, recipient_employee_id INT NULL, request_content TEXT NULL, reminder_sequence SMALLINT NULL,
  related_contract_id INT NULL, related_file_id INT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_crl_renewal_created (renewal_case_id, created_at),
  KEY idx_crl_action (action_code, created_at),
  KEY idx_crl_actor (actor_user_id, created_at),
  CONSTRAINT fk_crl_renewal FOREIGN KEY (renewal_case_id) REFERENCES contract_renewals(id),
  CONSTRAINT fk_crl_actor_user FOREIGN KEY (actor_user_id) REFERENCES users(id),
  CONSTRAINT fk_crl_actor_employee FOREIGN KEY (actor_employee_id) REFERENCES employees(id),
  CONSTRAINT fk_crl_related_contract FOREIGN KEY (related_contract_id) REFERENCES contracts(id),
  CONSTRAINT chk_crl_actor_type CHECK (actor_type IN ('SYSTEM','USER')) ENFORCED
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SELECT 'PHASE_1_B3_B6_COLUMNS' AS phase, 'START' AS status, 'ADD_COLUMNS' AS action;
ALTER TABLE contract_renewals
  ADD COLUMN IF NOT EXISTS proposed_job_title VARCHAR(150) NULL,
  ADD COLUMN IF NOT EXISTS proposed_job_details_json JSON NULL,
  ADD COLUMN IF NOT EXISTS proposed_work_location_json JSON NULL,
  ADD COLUMN IF NOT EXISTS proposed_working_time_json JSON NULL,
  ADD COLUMN IF NOT EXISTS proposed_insurance_json JSON NULL,
  ADD COLUMN IF NOT EXISTS proposed_changes_json JSON NULL,
  ADD COLUMN IF NOT EXISTS proposal_reason TEXT NULL;

ALTER TABLE contract_renewal_logs
  ADD COLUMN IF NOT EXISTS recipient_user_id INT NULL,
  ADD COLUMN IF NOT EXISTS recipient_employee_id INT NULL,
  ADD COLUMN IF NOT EXISTS request_content TEXT NULL,
  ADD COLUMN IF NOT EXISTS reminder_sequence SMALLINT NULL;

SELECT 'PHASE_1_B3_B6_COLUMNS' AS phase, 'COMPLETE' AS marker, 'PHASE_1_ASSIGNMENT_GUARDS' AS next_phase;
SELECT 'PHASE_1_ASSIGNMENT_GUARDS' AS phase, 'START' AS status, 'COLLISION_AND_INDEX' AS action;
SELECT 'ASSIGNMENT_CURRENT_COLLISION_STOP' AS stop_reason, blocking_rows, 1 / (CASE WHEN blocking_rows = 0 THEN 1 ELSE 0 END) AS stop_flag FROM (SELECT COUNT(*) AS blocking_rows FROM (SELECT 1 FROM contract_renewal_assignments WHERE current_flag = 1 GROUP BY renewal_case_id HAVING COUNT(*) > 1) d) x;
SELECT 'ASSIGNMENT_INDEX_DRIFT_STOP' AS stop_reason, blocking_rows, 1 / (CASE WHEN blocking_rows = 0 THEN 1 ELSE 0 END) AS stop_flag FROM (SELECT COUNT(*) AS blocking_rows FROM (SELECT INDEX_NAME FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'contract_renewal_assignments' AND INDEX_NAME = 'uk_cra_case_current' GROUP BY INDEX_NAME HAVING NOT (COUNT(*) = 2 AND MAX(NON_UNIQUE) = 0 AND SUM(CASE WHEN (SEQ_IN_INDEX = 1 AND COLUMN_NAME = 'renewal_case_id') OR (SEQ_IN_INDEX = 2 AND COLUMN_NAME = 'current_flag') THEN 1 ELSE 0 END) = 2)) d) x;
SET @ddl_sql = IF((SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'contract_renewal_assignments' AND INDEX_NAME = 'uk_cra_case_current') = 0, 'ALTER TABLE contract_renewal_assignments ADD CONSTRAINT uk_cra_case_current UNIQUE KEY (renewal_case_id, current_flag)', 'SELECT 1');
PREPARE stmt_uk_cra_case_current FROM @ddl_sql;
EXECUTE stmt_uk_cra_case_current;
DEALLOCATE PREPARE stmt_uk_cra_case_current;
SELECT 'PHASE_1_ASSIGNMENT_GUARDS' AS phase, 'COMPLETE' AS marker, 'PHASE_2_CONTRACTS' AS next_phase;

SELECT 'PHASE_2_CONTRACTS' AS phase, 'START' AS status, 'ADD_COLUMNS_AND_INDEXES' AS action;
ALTER TABLE contracts
  ADD COLUMN IF NOT EXISTS renewal_case_id BIGINT NULL,
  ADD COLUMN IF NOT EXISTS previous_contract_id INT NULL,
  ADD COLUMN IF NOT EXISTS effective_date DATE NULL,
  ADD COLUMN IF NOT EXISTS signed_at DATETIME NULL,
  ADD COLUMN IF NOT EXISTS signed_by_company_user_id INT NULL,
  ADD COLUMN IF NOT EXISTS signed_by_company_name VARCHAR(150) NULL,
  ADD COLUMN IF NOT EXISTS signed_by_employee_id INT NULL,
  ADD COLUMN IF NOT EXISTS signed_by_employee_name VARCHAR(150) NULL,
  ADD COLUMN IF NOT EXISTS superseded_at DATETIME NULL,
  ADD COLUMN IF NOT EXISTS actual_end_reason VARCHAR(50) NULL,
  ADD COLUMN IF NOT EXISTS actual_end_at DATETIME NULL;

ALTER TABLE contracts
  ADD INDEX IF NOT EXISTS idx_contracts_renewal_case (renewal_case_id),
  ADD INDEX IF NOT EXISTS idx_contracts_previous (previous_contract_id),
  ADD INDEX IF NOT EXISTS idx_contracts_employee_status_end (employee_id, status, end_date),
  ADD INDEX IF NOT EXISTS idx_contracts_effective (effective_date);
SELECT 'PHASE_2_CONTRACTS' AS phase, 'COMPLETE' AS marker, 'PHASE_3A_FILE_COLUMNS' AS next_phase;

SELECT 'PHASE_3A_FILE_COLUMNS' AS phase, 'START' AS status, 'ADD_COLUMNS_AND_INDEXES' AS action;
SELECT 'VERSION_NO_DRIFT_STOP' AS stop_reason, blocking_rows, 1 / (CASE WHEN blocking_rows = 0 THEN 1 ELSE 0 END) AS stop_flag FROM (SELECT COUNT(*) AS blocking_rows FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'contract_files' AND COLUMN_NAME = 'version_no' AND COLUMN_TYPE NOT LIKE 'int%') x;
SELECT 'IS_CURRENT_DRIFT_STOP' AS stop_reason, blocking_rows, 1 / (CASE WHEN blocking_rows = 0 THEN 1 ELSE 0 END) AS stop_flag FROM (SELECT COUNT(*) AS blocking_rows FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'contract_files' AND COLUMN_NAME = 'is_current' AND COLUMN_TYPE NOT LIKE 'tinyint%') x;
SELECT 'CURRENT_FLAG_DRIFT_STOP' AS stop_reason, blocking_rows, 1 / (CASE WHEN blocking_rows = 0 THEN 1 ELSE 0 END) AS stop_flag FROM (SELECT COUNT(*) AS blocking_rows FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'contract_files' AND COLUMN_NAME = 'current_flag' AND EXTRA NOT LIKE '%STORED%') x;

ALTER TABLE contract_files
  ADD COLUMN IF NOT EXISTS renewal_case_id BIGINT NULL,
  ADD COLUMN IF NOT EXISTS file_category VARCHAR(40) NOT NULL DEFAULT 'CONTRACT_OTHER',
  ADD COLUMN IF NOT EXISTS file_group_code VARCHAR(64) NOT NULL DEFAULT 'LEGACY_DEFAULT',
  ADD COLUMN IF NOT EXISTS version_no INT NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS is_current TINYINT(1) NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS replaced_file_id INT NULL,
  ADD COLUMN IF NOT EXISTS checksum_sha256 CHAR(64) NULL,
  ADD COLUMN IF NOT EXISTS uploaded_by_user_id INT NULL,
  ADD COLUMN IF NOT EXISTS storage_provider VARCHAR(20) NOT NULL DEFAULT 'LOCAL',
  ADD COLUMN IF NOT EXISTS note TEXT NULL;

ALTER TABLE contract_files
  ADD COLUMN IF NOT EXISTS current_flag TINYINT(1) GENERATED ALWAYS AS (CASE WHEN is_current = 1 THEN 1 ELSE NULL END) STORED;

ALTER TABLE contract_files
  ADD INDEX IF NOT EXISTS idx_cf_renewal (renewal_case_id),
  ADD INDEX IF NOT EXISTS idx_cf_replaced (replaced_file_id),
  ADD INDEX IF NOT EXISTS idx_cf_contract_cat (contract_id, file_category, is_current);
SELECT 'PHASE_3A_FILE_COLUMNS' AS phase, 'COMPLETE' AS marker, 'PHASE_3B_FILE_PRECHECK' AS next_phase;

SELECT 'PHASE_3B_FILE_PRECHECK' AS phase, 'START' AS status, 'COLUMNS_AND_DATA' AS action;
SELECT 'PHASE_3B_REQUIRED_COLUMNS_STOP' AS stop_reason, present_columns, 1 / (CASE WHEN present_columns = 4 THEN 1 ELSE 0 END) AS stop_flag FROM (SELECT COUNT(*) AS present_columns FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'contract_files' AND COLUMN_NAME IN ('file_group_code','version_no','is_current','current_flag')) x;
SELECT 'LEGACY_FILE_COLLISION_PROXY_STOP' AS stop_reason, blocking_rows, 1 / (CASE WHEN blocking_rows = 0 THEN 1 ELSE 0 END) AS stop_flag FROM (SELECT COUNT(*) AS blocking_rows FROM (SELECT 1 FROM contract_files GROUP BY contract_id, file_group_code, version_no HAVING COUNT(*) > 1 UNION ALL SELECT 1 FROM contract_files WHERE is_current = 1 GROUP BY contract_id, file_group_code, is_current HAVING COUNT(*) > 1) d) x;
SELECT 'PHASE_3B_DATA_STOP' AS stop_reason, blocking_rows, 1 / (CASE WHEN blocking_rows = 0 THEN 1 ELSE 0 END) AS stop_flag FROM (SELECT (SELECT COUNT(*) FROM (SELECT 1 FROM contract_files GROUP BY contract_id, file_group_code, version_no HAVING COUNT(*) > 1) a) + (SELECT COUNT(*) FROM (SELECT 1 FROM contract_files WHERE current_flag = 1 GROUP BY contract_id, file_group_code, current_flag HAVING COUNT(*) > 1) b) + (SELECT COUNT(*) FROM contract_files WHERE is_current NOT IN (0,1)) + (SELECT COUNT(*) FROM contract_files WHERE current_flag IS NOT NULL AND current_flag <> 1) + (SELECT COUNT(*) FROM contract_files WHERE version_no < 1) AS blocking_rows) x;
SELECT 'PHASE_3B_FILE_PRECHECK' AS phase, 'COMPLETE' AS marker, 'PHASE_3C_FILE_CONSTRAINTS' AS next_phase;

SELECT 'PHASE_3C_FILE_CONSTRAINTS' AS phase, 'START' AS status, 'INDEXES_AND_CHECKS' AS action;
SELECT 'PHASE_3C_INDEX_DRIFT_STOP' AS stop_reason, blocking_rows, 1 / (CASE WHEN blocking_rows = 0 THEN 1 ELSE 0 END) AS stop_flag FROM (SELECT COUNT(*) AS blocking_rows FROM (SELECT INDEX_NAME FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'contract_files' AND INDEX_NAME IN ('uk_cf_group_ver','uk_cf_group_current') GROUP BY INDEX_NAME HAVING NOT (MAX(NON_UNIQUE) = 0 AND ((INDEX_NAME = 'uk_cf_group_ver' AND COUNT(*) = 3 AND SUM(CASE WHEN (SEQ_IN_INDEX = 1 AND COLUMN_NAME = 'contract_id') OR (SEQ_IN_INDEX = 2 AND COLUMN_NAME = 'file_group_code') OR (SEQ_IN_INDEX = 3 AND COLUMN_NAME = 'version_no') THEN 1 ELSE 0 END) = 3) OR (INDEX_NAME = 'uk_cf_group_current' AND COUNT(*) = 3 AND SUM(CASE WHEN (SEQ_IN_INDEX = 1 AND COLUMN_NAME = 'contract_id') OR (SEQ_IN_INDEX = 2 AND COLUMN_NAME = 'file_group_code') OR (SEQ_IN_INDEX = 3 AND COLUMN_NAME = 'current_flag') THEN 1 ELSE 0 END) = 3)))) d) x;
SELECT 'PHASE_3C_CHECK_DRIFT_STOP' AS stop_reason, blocking_rows, 1 / (CASE WHEN blocking_rows = 0 THEN 1 ELSE 0 END) AS stop_flag FROM (SELECT COUNT(*) AS blocking_rows FROM (SELECT e.CONSTRAINT_NAME FROM (SELECT 'chk_cf_is_current' AS CONSTRAINT_NAME, 'is_currentin(0,1)' AS expected_clause UNION ALL SELECT 'chk_cf_current_flag', 'current_flagisnullorcurrent_flag=1' UNION ALL SELECT 'chk_cf_version_no', 'version_no>=1') e LEFT JOIN information_schema.TIDB_CHECK_CONSTRAINTS c ON c.CONSTRAINT_SCHEMA = DATABASE() AND c.TABLE_NAME = 'contract_files' AND c.CONSTRAINT_NAME = e.CONSTRAINT_NAME WHERE c.CONSTRAINT_NAME IS NOT NULL AND LOWER(TRIM(BOTH '()' FROM REPLACE(REPLACE(REPLACE(REPLACE(c.CHECK_CLAUSE, ' ', ''), CHAR(96), ''), CHAR(10), ''), CHAR(13), ''))) <> e.expected_clause) d) x;
SET @ddl_sql = IF((SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'contract_files' AND INDEX_NAME = 'uk_cf_group_ver') = 0, 'ALTER TABLE contract_files ADD CONSTRAINT uk_cf_group_ver UNIQUE KEY (contract_id, file_group_code, version_no)', 'SELECT 1');
PREPARE stmt_uk_cf_group_ver FROM @ddl_sql;
EXECUTE stmt_uk_cf_group_ver;
DEALLOCATE PREPARE stmt_uk_cf_group_ver;
SET @ddl_sql = IF((SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'contract_files' AND INDEX_NAME = 'uk_cf_group_current') = 0, 'ALTER TABLE contract_files ADD CONSTRAINT uk_cf_group_current UNIQUE KEY (contract_id, file_group_code, current_flag)', 'SELECT 1');
PREPARE stmt_uk_cf_group_current FROM @ddl_sql;
EXECUTE stmt_uk_cf_group_current;
DEALLOCATE PREPARE stmt_uk_cf_group_current;
SET @ddl_sql = IF((SELECT COUNT(*) FROM information_schema.TIDB_CHECK_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'contract_files' AND CONSTRAINT_NAME = 'chk_cf_is_current') = 0, 'ALTER TABLE contract_files ADD CONSTRAINT chk_cf_is_current CHECK (is_current IN (0,1)) ENFORCED', 'SELECT 1');
PREPARE stmt_chk_cf_is_current FROM @ddl_sql;
EXECUTE stmt_chk_cf_is_current;
DEALLOCATE PREPARE stmt_chk_cf_is_current;
SET @ddl_sql = IF((SELECT COUNT(*) FROM information_schema.TIDB_CHECK_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'contract_files' AND CONSTRAINT_NAME = 'chk_cf_current_flag') = 0, 'ALTER TABLE contract_files ADD CONSTRAINT chk_cf_current_flag CHECK (current_flag IS NULL OR current_flag = 1) ENFORCED', 'SELECT 1');
PREPARE stmt_chk_cf_current_flag FROM @ddl_sql;
EXECUTE stmt_chk_cf_current_flag;
DEALLOCATE PREPARE stmt_chk_cf_current_flag;
SET @ddl_sql = IF((SELECT COUNT(*) FROM information_schema.TIDB_CHECK_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'contract_files' AND CONSTRAINT_NAME = 'chk_cf_version_no') = 0, 'ALTER TABLE contract_files ADD CONSTRAINT chk_cf_version_no CHECK (version_no >= 1) ENFORCED', 'SELECT 1');
PREPARE stmt_chk_cf_version_no FROM @ddl_sql;
EXECUTE stmt_chk_cf_version_no;
DEALLOCATE PREPARE stmt_chk_cf_version_no;
SELECT 'PHASE_3C_FILE_CONSTRAINTS' AS phase, 'COMPLETE' AS marker, 'PHASE_3D_ORPHANS' AS next_phase;

SELECT 'PHASE_3D_ORPHANS' AS phase, 'START' AS status, 'ORPHAN_CHECK' AS action;
SELECT 'PHASE_3D_ORPHAN_STOP' AS stop_reason, blocking_rows, 1 / (CASE WHEN blocking_rows = 0 THEN 1 ELSE 0 END) AS stop_flag FROM (SELECT (SELECT COUNT(*) FROM contracts WHERE renewal_case_id IS NOT NULL AND renewal_case_id NOT IN (SELECT id FROM contract_renewals)) + (SELECT COUNT(*) FROM contracts WHERE previous_contract_id IS NOT NULL AND previous_contract_id NOT IN (SELECT id FROM contracts)) + (SELECT COUNT(*) FROM contracts WHERE signed_by_company_user_id IS NOT NULL AND signed_by_company_user_id NOT IN (SELECT id FROM users)) + (SELECT COUNT(*) FROM contracts WHERE signed_by_employee_id IS NOT NULL AND signed_by_employee_id NOT IN (SELECT id FROM employees)) + (SELECT COUNT(*) FROM contract_files WHERE renewal_case_id IS NOT NULL AND renewal_case_id NOT IN (SELECT id FROM contract_renewals)) + (SELECT COUNT(*) FROM contract_files cf LEFT JOIN contract_files p ON p.id = cf.replaced_file_id WHERE cf.replaced_file_id IS NOT NULL AND p.id IS NULL) + (SELECT COUNT(*) FROM contract_files WHERE uploaded_by_user_id IS NOT NULL AND uploaded_by_user_id NOT IN (SELECT id FROM users)) + (SELECT COUNT(*) FROM contract_renewal_logs l LEFT JOIN contract_files f ON f.id = l.related_file_id WHERE l.related_file_id IS NOT NULL AND f.id IS NULL) + (SELECT COUNT(*) FROM contract_renewal_logs WHERE recipient_user_id IS NOT NULL AND recipient_user_id NOT IN (SELECT id FROM users)) + (SELECT COUNT(*) FROM contract_renewal_logs WHERE recipient_employee_id IS NOT NULL AND recipient_employee_id NOT IN (SELECT id FROM employees)) AS blocking_rows) x;
SELECT 'PHASE_3D_ORPHANS' AS phase, 'COMPLETE' AS marker, 'PHASE_4_OPTIONAL_HARDENING' AS next_phase;

SELECT 'PHASE_4_OPTIONAL_HARDENING' AS phase, 'START' AS status, 'STAGING_ONLY' AS target, 'REVIEW_BEFORE_PRODUCTION' AS note, 'NO_FK_CONTRACT_FILES_CONTRACT_ID' AS excluded;
SELECT 'PHASE_4_RECIPIENT_COLUMNS_STOP' AS stop_reason, blocking_rows, 1 / (CASE WHEN blocking_rows = 0 THEN 1 ELSE 0 END) AS stop_flag FROM (SELECT 2 - COUNT(*) AS blocking_rows FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'contract_renewal_logs' AND COLUMN_NAME IN ('recipient_user_id','recipient_employee_id')) x;
SELECT 'PHASE_4_RECIPIENT_TYPE_STOP' AS stop_reason, blocking_rows, 1 / (CASE WHEN blocking_rows = 0 THEN 1 ELSE 0 END) AS stop_flag FROM (SELECT COUNT(*) AS blocking_rows FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'contract_renewal_logs' AND COLUMN_NAME IN ('recipient_user_id','recipient_employee_id') AND COLUMN_TYPE NOT LIKE 'int%') x;
SELECT 'PHASE_4_RECIPIENT_USER_TYPE_MATCH_STOP' AS stop_reason, blocking_rows, 1 / (CASE WHEN blocking_rows = 0 THEN 1 ELSE 0 END) AS stop_flag FROM (SELECT COUNT(*) AS blocking_rows FROM information_schema.COLUMNS c LEFT JOIN information_schema.COLUMNS p ON p.TABLE_SCHEMA = c.TABLE_SCHEMA AND p.TABLE_NAME = 'users' AND p.COLUMN_NAME = 'id' WHERE c.TABLE_SCHEMA = DATABASE() AND c.TABLE_NAME = 'contract_renewal_logs' AND c.COLUMN_NAME = 'recipient_user_id' AND (p.COLUMN_NAME IS NULL OR c.DATA_TYPE <> p.DATA_TYPE OR c.COLUMN_TYPE <> p.COLUMN_TYPE)) x;
SELECT 'PHASE_4_RECIPIENT_EMPLOYEE_TYPE_MATCH_STOP' AS stop_reason, blocking_rows, 1 / (CASE WHEN blocking_rows = 0 THEN 1 ELSE 0 END) AS stop_flag FROM (SELECT COUNT(*) AS blocking_rows FROM information_schema.COLUMNS c LEFT JOIN information_schema.COLUMNS p ON p.TABLE_SCHEMA = c.TABLE_SCHEMA AND p.TABLE_NAME = 'employees' AND p.COLUMN_NAME = 'id' WHERE c.TABLE_SCHEMA = DATABASE() AND c.TABLE_NAME = 'contract_renewal_logs' AND c.COLUMN_NAME = 'recipient_employee_id' AND (p.COLUMN_NAME IS NULL OR c.DATA_TYPE <> p.DATA_TYPE OR c.COLUMN_TYPE <> p.COLUMN_TYPE)) x;
SELECT 'PHASE_4_RECIPIENT_FK_ACTION_STOP' AS stop_reason, blocking_rows, 1 / (CASE WHEN blocking_rows = 0 THEN 1 ELSE 0 END) AS stop_flag FROM (SELECT COUNT(*) AS blocking_rows FROM (SELECT e.CONSTRAINT_NAME FROM (SELECT 'fk_crl_recipient_user' AS CONSTRAINT_NAME, 'user_id' AS expected_column_name, 'users' AS expected_referenced_table UNION ALL SELECT 'fk_crl_recipient_employee', 'employee_id', 'employees') e LEFT JOIN information_schema.KEY_COLUMN_USAGE k ON k.TABLE_SCHEMA = DATABASE() AND k.TABLE_NAME = 'contract_renewal_logs' AND k.CONSTRAINT_NAME = e.CONSTRAINT_NAME LEFT JOIN information_schema.REFERENTIAL_CONSTRAINTS r ON r.CONSTRAINT_SCHEMA = DATABASE() AND r.CONSTRAINT_NAME = e.CONSTRAINT_NAME AND r.TABLE_NAME = 'contract_renewal_logs' WHERE k.CONSTRAINT_NAME IS NOT NULL AND (k.COLUMN_NAME <> CONCAT('recipient_', e.expected_column_name) OR k.REFERENCED_TABLE_NAME <> e.expected_referenced_table OR k.REFERENCED_COLUMN_NAME <> 'id' OR r.CONSTRAINT_NAME IS NULL OR r.DELETE_RULE <> 'RESTRICT' OR r.UPDATE_RULE <> 'RESTRICT')) d) x;
SELECT 'PHASE_4_FK_DRIFT_STOP' AS stop_reason, blocking_rows, 1 / (CASE WHEN blocking_rows = 0 THEN 1 ELSE 0 END) AS stop_flag FROM (SELECT COUNT(*) AS blocking_rows FROM (SELECT e.CONSTRAINT_NAME FROM (SELECT 'fk_contracts_renewal_case' AS CONSTRAINT_NAME, 'contracts' AS TABLE_NAME, 'renewal_case_id' AS COLUMN_NAME, 'contract_renewals' AS REFERENCED_TABLE_NAME, 'id' AS REFERENCED_COLUMN_NAME, 'NO ACTION' AS expected_delete_rule, 'NO ACTION' AS expected_update_rule UNION ALL SELECT 'fk_contracts_previous', 'contracts', 'previous_contract_id', 'contracts', 'id', 'NO ACTION', 'NO ACTION' UNION ALL SELECT 'fk_contracts_signed_company_user', 'contracts', 'signed_by_company_user_id', 'users', 'id', 'NO ACTION', 'NO ACTION' UNION ALL SELECT 'fk_contracts_signed_employee', 'contracts', 'signed_by_employee_id', 'employees', 'id', 'NO ACTION', 'NO ACTION' UNION ALL SELECT 'fk_cf_replaced', 'contract_files', 'replaced_file_id', 'contract_files', 'id', 'NO ACTION', 'NO ACTION' UNION ALL SELECT 'fk_cf_renewal_case', 'contract_files', 'renewal_case_id', 'contract_renewals', 'id', 'NO ACTION', 'NO ACTION' UNION ALL SELECT 'fk_cf_uploaded_by_user', 'contract_files', 'uploaded_by_user_id', 'users', 'id', 'NO ACTION', 'NO ACTION' UNION ALL SELECT 'fk_crl_related_file', 'contract_renewal_logs', 'related_file_id', 'contract_files', 'id', 'NO ACTION', 'NO ACTION' UNION ALL SELECT 'fk_crl_recipient_user', 'contract_renewal_logs', 'recipient_user_id', 'users', 'id', 'RESTRICT', 'RESTRICT' UNION ALL SELECT 'fk_crl_recipient_employee', 'contract_renewal_logs', 'recipient_employee_id', 'employees', 'id', 'RESTRICT', 'RESTRICT') e LEFT JOIN information_schema.KEY_COLUMN_USAGE k ON k.TABLE_SCHEMA = DATABASE() AND k.TABLE_NAME = e.TABLE_NAME AND k.CONSTRAINT_NAME = e.CONSTRAINT_NAME LEFT JOIN information_schema.REFERENTIAL_CONSTRAINTS r ON r.CONSTRAINT_SCHEMA = DATABASE() AND r.CONSTRAINT_NAME = e.CONSTRAINT_NAME AND r.TABLE_NAME = e.TABLE_NAME AND r.REFERENCED_TABLE_NAME = e.REFERENCED_TABLE_NAME WHERE k.CONSTRAINT_NAME IS NOT NULL AND (k.COLUMN_NAME <> e.COLUMN_NAME OR k.REFERENCED_TABLE_NAME <> e.REFERENCED_TABLE_NAME OR k.REFERENCED_COLUMN_NAME <> e.REFERENCED_COLUMN_NAME OR r.CONSTRAINT_NAME IS NULL OR r.DELETE_RULE <> e.expected_delete_rule OR r.UPDATE_RULE <> e.expected_update_rule)) d) x;
SELECT 'PHASE_4_CHECK_DRIFT_STOP' AS stop_reason, blocking_rows, 1 / (CASE WHEN blocking_rows = 0 THEN 1 ELSE 0 END) AS stop_flag FROM (SELECT COUNT(*) AS blocking_rows FROM (SELECT e.CONSTRAINT_NAME FROM (SELECT 'chk_contracts_previous_not_self' AS CONSTRAINT_NAME, 'previous_contract_idisnullorprevious_contract_id<>id' AS expected_clause UNION ALL SELECT 'chk_contracts_effective_after_start', 'effective_dateisnullorstart_dateisnulloreffective_date>=start_date') e LEFT JOIN information_schema.TIDB_CHECK_CONSTRAINTS c ON c.CONSTRAINT_SCHEMA = DATABASE() AND c.TABLE_NAME = 'contracts' AND c.CONSTRAINT_NAME = e.CONSTRAINT_NAME WHERE c.CONSTRAINT_NAME IS NOT NULL AND LOWER(TRIM(BOTH '()' FROM REPLACE(REPLACE(REPLACE(REPLACE(c.CHECK_CLAUSE, ' ', ''), CHAR(96), ''), CHAR(10), ''), CHAR(13), ''))) <> e.expected_clause) d) x;
SET @ddl_sql = IF((SELECT COUNT(*) FROM information_schema.TIDB_CHECK_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'contracts' AND CONSTRAINT_NAME = 'chk_contracts_previous_not_self') = 0, 'ALTER TABLE contracts ADD CONSTRAINT chk_contracts_previous_not_self CHECK (previous_contract_id IS NULL OR previous_contract_id <> id) ENFORCED', 'SELECT 1');
PREPARE stmt_chk_cr_previous_not_self FROM @ddl_sql;
EXECUTE stmt_chk_cr_previous_not_self;
DEALLOCATE PREPARE stmt_chk_cr_previous_not_self;
SET @ddl_sql = IF((SELECT COUNT(*) FROM information_schema.TIDB_CHECK_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'contracts' AND CONSTRAINT_NAME = 'chk_contracts_effective_after_start') = 0, 'ALTER TABLE contracts ADD CONSTRAINT chk_contracts_effective_after_start CHECK (effective_date IS NULL OR start_date IS NULL OR effective_date >= start_date) ENFORCED', 'SELECT 1');
PREPARE stmt_chk_cr_effective_after_start FROM @ddl_sql;
EXECUTE stmt_chk_cr_effective_after_start;
DEALLOCATE PREPARE stmt_chk_cr_effective_after_start;
SET @ddl_sql = IF((SELECT COUNT(*) FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'contracts' AND CONSTRAINT_NAME = 'fk_contracts_renewal_case') = 0, 'ALTER TABLE contracts ADD CONSTRAINT fk_contracts_renewal_case FOREIGN KEY (renewal_case_id) REFERENCES contract_renewals(id)', 'SELECT 1');
PREPARE stmt_fk_cr_renewal_case FROM @ddl_sql;
EXECUTE stmt_fk_cr_renewal_case;
DEALLOCATE PREPARE stmt_fk_cr_renewal_case;
SET @ddl_sql = IF((SELECT COUNT(*) FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'contracts' AND CONSTRAINT_NAME = 'fk_contracts_previous') = 0, 'ALTER TABLE contracts ADD CONSTRAINT fk_contracts_previous FOREIGN KEY (previous_contract_id) REFERENCES contracts(id)', 'SELECT 1');
PREPARE stmt_fk_cr_previous FROM @ddl_sql;
EXECUTE stmt_fk_cr_previous;
DEALLOCATE PREPARE stmt_fk_cr_previous;
SET @ddl_sql = IF((SELECT COUNT(*) FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'contracts' AND CONSTRAINT_NAME = 'fk_contracts_signed_company_user') = 0, 'ALTER TABLE contracts ADD CONSTRAINT fk_contracts_signed_company_user FOREIGN KEY (signed_by_company_user_id) REFERENCES users(id)', 'SELECT 1');
PREPARE stmt_fk_cr_signed_company_user FROM @ddl_sql;
EXECUTE stmt_fk_cr_signed_company_user;
DEALLOCATE PREPARE stmt_fk_cr_signed_company_user;
SET @ddl_sql = IF((SELECT COUNT(*) FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'contracts' AND CONSTRAINT_NAME = 'fk_contracts_signed_employee') = 0, 'ALTER TABLE contracts ADD CONSTRAINT fk_contracts_signed_employee FOREIGN KEY (signed_by_employee_id) REFERENCES employees(id)', 'SELECT 1');
PREPARE stmt_fk_cr_signed_employee FROM @ddl_sql;
EXECUTE stmt_fk_cr_signed_employee;
DEALLOCATE PREPARE stmt_fk_cr_signed_employee;
SET @ddl_sql = IF((SELECT COUNT(*) FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'contract_files' AND CONSTRAINT_NAME = 'fk_cf_replaced') = 0, 'ALTER TABLE contract_files ADD CONSTRAINT fk_cf_replaced FOREIGN KEY (replaced_file_id) REFERENCES contract_files(id)', 'SELECT 1');
PREPARE stmt_fk_cf_replaced FROM @ddl_sql;
EXECUTE stmt_fk_cf_replaced;
DEALLOCATE PREPARE stmt_fk_cf_replaced;
SET @ddl_sql = IF((SELECT COUNT(*) FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'contract_files' AND CONSTRAINT_NAME = 'fk_cf_renewal_case') = 0, 'ALTER TABLE contract_files ADD CONSTRAINT fk_cf_renewal_case FOREIGN KEY (renewal_case_id) REFERENCES contract_renewals(id)', 'SELECT 1');
PREPARE stmt_fk_cf_renewal_case FROM @ddl_sql;
EXECUTE stmt_fk_cf_renewal_case;
DEALLOCATE PREPARE stmt_fk_cf_renewal_case;
SET @ddl_sql = IF((SELECT COUNT(*) FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'contract_files' AND CONSTRAINT_NAME = 'fk_cf_uploaded_by_user') = 0, 'ALTER TABLE contract_files ADD CONSTRAINT fk_cf_uploaded_by_user FOREIGN KEY (uploaded_by_user_id) REFERENCES users(id)', 'SELECT 1');
PREPARE stmt_fk_cf_uploaded_by_user FROM @ddl_sql;
EXECUTE stmt_fk_cf_uploaded_by_user;
DEALLOCATE PREPARE stmt_fk_cf_uploaded_by_user;
SET @ddl_sql = IF((SELECT COUNT(*) FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'contract_renewal_logs' AND CONSTRAINT_NAME = 'fk_crl_related_file') = 0, 'ALTER TABLE contract_renewal_logs ADD CONSTRAINT fk_crl_related_file FOREIGN KEY (related_file_id) REFERENCES contract_files(id)', 'SELECT 1');
PREPARE stmt_fk_crl_related_file FROM @ddl_sql;
EXECUTE stmt_fk_crl_related_file;
DEALLOCATE PREPARE stmt_fk_crl_related_file;
SET @ddl_sql = IF((SELECT COUNT(*) FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'contract_renewal_logs' AND CONSTRAINT_NAME = 'fk_crl_recipient_user') = 0, 'ALTER TABLE contract_renewal_logs ADD CONSTRAINT fk_crl_recipient_user FOREIGN KEY (recipient_user_id) REFERENCES users(id) ON DELETE RESTRICT ON UPDATE RESTRICT', 'SELECT 1');
PREPARE stmt_fk_crl_recipient_user FROM @ddl_sql;
EXECUTE stmt_fk_crl_recipient_user;
DEALLOCATE PREPARE stmt_fk_crl_recipient_user;
SET @ddl_sql = IF((SELECT COUNT(*) FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'contract_renewal_logs' AND CONSTRAINT_NAME = 'fk_crl_recipient_employee') = 0, 'ALTER TABLE contract_renewal_logs ADD CONSTRAINT fk_crl_recipient_employee FOREIGN KEY (recipient_employee_id) REFERENCES employees(id) ON DELETE RESTRICT ON UPDATE RESTRICT', 'SELECT 1');
PREPARE stmt_fk_crl_recipient_employee FROM @ddl_sql;
EXECUTE stmt_fk_crl_recipient_employee;
DEALLOCATE PREPARE stmt_fk_crl_recipient_employee;
SELECT 'PHASE_4_OPTIONAL_HARDENING' AS phase, 'COMPLETE' AS marker, 'PHASE_5_PERMISSIONS' AS next_phase;

SELECT 'PHASE_5_PERMISSIONS' AS phase, 'START' AS status, 'SEED_ONLY' AS action;
SELECT 'PERMISSION_DRIFT_STOP' AS stop_reason, blocking_rows, 1 / (CASE WHEN blocking_rows = 0 THEN 1 ELSE 0 END) AS stop_flag FROM (SELECT COUNT(*) AS blocking_rows FROM permissions WHERE ((id BETWEEN 'P27' AND 'P41') OR permission_code IN ('contract_renewal.view','contract_renewal.track','contract_renewal.create','contract_renewal.edit','contract_renewal.evaluate','contract_renewal.review_salary','contract_renewal.approve','contract_renewal.reject','contract_renewal.history','contract_renewal.history.own','contract_renewal.cancel','contract_renewal.assign','contract.create','contract.view','contract.view.own')) AND NOT ((id = 'P27' AND permission_code = 'contract_renewal.view') OR (id = 'P28' AND permission_code = 'contract_renewal.track') OR (id = 'P29' AND permission_code = 'contract_renewal.create') OR (id = 'P30' AND permission_code = 'contract_renewal.edit') OR (id = 'P31' AND permission_code = 'contract_renewal.evaluate') OR (id = 'P32' AND permission_code = 'contract_renewal.review_salary') OR (id = 'P33' AND permission_code = 'contract_renewal.approve') OR (id = 'P34' AND permission_code = 'contract_renewal.reject') OR (id = 'P35' AND permission_code = 'contract_renewal.history') OR (id = 'P36' AND permission_code = 'contract_renewal.history.own') OR (id = 'P37' AND permission_code = 'contract_renewal.cancel') OR (id = 'P38' AND permission_code = 'contract_renewal.assign') OR (id = 'P39' AND permission_code = 'contract.create') OR (id = 'P40' AND permission_code = 'contract.view') OR (id = 'P41' AND permission_code = 'contract.view.own'))) x;
INSERT IGNORE INTO permissions (id, module_code, permission_code, name, action)
VALUES
  ('P27', 'HR', 'contract_renewal.view', 'Xem hồ sơ tái ký', 'EXECUTE'),
  ('P28', 'HR', 'contract_renewal.track', 'Theo dõi hợp đồng sắp hết hạn', 'EXECUTE'),
  ('P29', 'HR', 'contract_renewal.create', 'Tạo đề xuất tái ký', 'EXECUTE'),
  ('P30', 'HR', 'contract_renewal.edit', 'Chỉnh sửa đề xuất tái ký', 'EXECUTE'),
  ('P31', 'HR', 'contract_renewal.evaluate', 'Đánh giá đề xuất tái ký', 'EXECUTE'),
  ('P32', 'HR', 'contract_renewal.review_salary', 'Kiểm tra thay đổi lương, phụ cấp', 'EXECUTE'),
  ('P33', 'HR', 'contract_renewal.approve', 'Phê duyệt đề xuất tái ký', 'EXECUTE'),
  ('P34', 'HR', 'contract_renewal.reject', 'Từ chối đề xuất tái ký', 'EXECUTE'),
  ('P35', 'HR', 'contract_renewal.history', 'Xem lịch sử xử lý tái ký', 'EXECUTE'),
  ('P36', 'HR', 'contract_renewal.history.own', 'Nhân viên xem lịch sử hợp đồng của chính mình', 'EXECUTE'),
  ('P37', 'HR', 'contract_renewal.cancel', 'Hủy hồ sơ tái ký', 'EXECUTE'),
  ('P38', 'HR', 'contract_renewal.assign', 'Giao việc và đổi người phụ trách tái ký', 'EXECUTE'),
  ('P39', 'HR', 'contract.create', 'Tạo hợp đồng mới', 'EXECUTE'),
  ('P40', 'HR', 'contract.view', 'Xem hợp đồng theo phạm vi được cấp', 'EXECUTE'),
  ('P41', 'HR', 'contract.view.own', 'Nhân viên xem hợp đồng của chính mình', 'EXECUTE');
SELECT 'PHASE_5_PERMISSIONS' AS phase, 'COMPLETE' AS marker, 'ROLE_PERMISSIONS_UNCHANGED' AS policy;
SELECT 'MIGRATION_COMPLETE' AS phase, 'COMPLETE' AS marker, 'RUN_STAGING_VERIFY_NEXT' AS next_step;
