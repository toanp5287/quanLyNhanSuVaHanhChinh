ALTER TABLE contract_signatures
  ADD COLUMN signature_file_path VARCHAR(500) NULL AFTER transaction_ref,
  ADD COLUMN signature_file_name VARCHAR(255) NULL AFTER signature_file_path,
  ADD COLUMN signature_mime_type VARCHAR(100) NULL AFTER signature_file_name,
  ADD COLUMN signature_file_size BIGINT NULL DEFAULT NULL AFTER signature_mime_type;
