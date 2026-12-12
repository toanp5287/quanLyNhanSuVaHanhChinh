-- Rollback Migration 015
DROP TABLE IF EXISTS asset_requests;
ALTER TABLE contracts DROP FOREIGN KEY fk_contracts_offer_id;
ALTER TABLE contracts DROP INDEX idx_contracts_offer_id;
ALTER TABLE contracts DROP COLUMN offer_id;
DROP TABLE IF EXISTS job_offers;
DROP TABLE IF EXISTS candidates;
DROP TABLE IF EXISTS job_posts;
