CREATE TABLE IF NOT EXISTS `employee_request_files` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `request_id` BIGINT NOT NULL,
  `file_name` VARCHAR(255) NOT NULL,
  `file_format` VARCHAR(10) NOT NULL,
  `mime_type` VARCHAR(150) NOT NULL,
  `file_size` BIGINT NOT NULL DEFAULT 0,
  `file_data` LONGBLOB NOT NULL,
  `uploaded_by` INT NOT NULL,
  `uploaded_by_name` VARCHAR(255) DEFAULT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_erf_request` (`request_id`, `id`),
  KEY `idx_erf_uploaded_by` (`uploaded_by`, `created_at`),
  CONSTRAINT `fk_erf_request` FOREIGN KEY (`request_id`) REFERENCES `employee_requests` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_erf_uploaded_by` FOREIGN KEY (`uploaded_by`) REFERENCES `users` (`id`) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
