ALTER TABLE contract_signatures
  DROP COLUMN signature_file_size,
  DROP COLUMN signature_mime_type,
  DROP COLUMN signature_file_name,
  DROP COLUMN signature_file_path;
