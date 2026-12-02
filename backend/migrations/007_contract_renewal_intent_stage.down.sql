-- Rollback chỉ cho migration bước 3/4 tái ký. Không xóa dữ liệu nghiệp vụ khác.
DROP TABLE IF EXISTS contract_renewal_logs;
DROP TABLE IF EXISTS contract_renewal_assignment_histories;
DROP TABLE IF EXISTS contract_renewal_assignments;
DROP TABLE IF EXISTS contract_renewals;
