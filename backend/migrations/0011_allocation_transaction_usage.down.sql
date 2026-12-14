-- Migration: 0011_allocation_transaction_usage.down.sql
-- Description: Revert allocation_category_id on transactions

DROP INDEX IF EXISTS idx_transactions_allocation_category;

ALTER TABLE transactions
    DROP CONSTRAINT IF EXISTS chk_allocation_expense_only;

ALTER TABLE transactions
    DROP COLUMN IF EXISTS allocation_category_id;
