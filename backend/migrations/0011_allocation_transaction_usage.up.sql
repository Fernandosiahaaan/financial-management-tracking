-- Migration: 0011_allocation_transaction_usage.up.sql
-- Description: Allow EXPENSE transactions to draw from cumulative allocation pools by category

ALTER TABLE transactions
    ADD COLUMN IF NOT EXISTS allocation_category_id UUID REFERENCES categories(id) ON DELETE RESTRICT;

ALTER TABLE transactions
    DROP CONSTRAINT IF EXISTS chk_allocation_expense_only;

ALTER TABLE transactions
    ADD CONSTRAINT chk_allocation_expense_only CHECK (
        allocation_category_id IS NULL OR type = 'EXPENSE'
    );

CREATE INDEX IF NOT EXISTS idx_transactions_allocation_category
    ON transactions(user_id, allocation_category_id)
    WHERE allocation_category_id IS NOT NULL AND deleted_at IS NULL;
