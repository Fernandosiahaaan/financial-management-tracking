import React, { useEffect, useState, useCallback } from 'react';
import { getCycleSummary, type CycleSummary } from '../api/cycle';
import {
  listAllocations,
  createAllocation,
  updateAllocation,
  deleteAllocation,
  type Allocation,
  type AllocationSummary,
  type CreateAllocationInput,
} from '../api/allocations';
import { listCategories, type Category } from '../api/categories';
import { listBudgets, type Budget } from '../api/budgets';
import { formatRupiah, formatNumberIDR, parseRupiahToCents, formatCurrencyInput } from '../utils/currency';
import { Plus, Pencil, Trash2 } from 'lucide-react';

/** Format IDR amount */
function fmtIDR(amount: number): string {
  return formatRupiah(amount);
}

export const AllocationManager: React.FC = () => {
  const [cycleSummary, setCycleSummary] = useState<CycleSummary | null>(null);
  const [summaryData, setSummaryData] = useState<AllocationSummary | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [budgets, setBudgets] = useState<Budget[]>([]);
  const [targetDate, setTargetDate] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [formError, setFormError] = useState('');

  // Form state
  const [showForm, setShowForm] = useState(false);
  const [editingAllocation, setEditingAllocation] = useState<Allocation | null>(null);
  const [selectedCategoryID, setSelectedCategoryID] = useState('');
  const [allocatedAmount, setAllocatedAmount] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const loadData = useCallback(async (date?: string) => {
    setLoading(true);
    setError('');
    try {
      const [summary, cats] = await Promise.all([getCycleSummary(date), listCategories()]);
      setCycleSummary(summary);
      setCategories(cats);

      const [allocSummary, bList] = await Promise.all([
        listAllocations(summary.cycle.start_date, summary.cycle.end_date),
        listBudgets(summary.cycle.start_date, summary.cycle.end_date).catch(() => []),
      ]);
      setSummaryData(allocSummary);
      setBudgets(bList);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load allocation data');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData(targetDate || undefined);
  }, [loadData, targetDate]);

  const handlePrevCycle = () => {
    if (!cycleSummary) return;
    const start = new Date(cycleSummary.cycle.start_date + 'T00:00:00Z');
    start.setUTCDate(start.getUTCDate() - 1);
    setTargetDate(start.toISOString().split('T')[0]);
  };

  const handleNextCycle = () => {
    if (!cycleSummary) return;
    const end = new Date(cycleSummary.cycle.end_date + 'T00:00:00Z');
    end.setUTCDate(end.getUTCDate() + 1);
    setTargetDate(end.toISOString().split('T')[0]);
  };

  const handleCurrentCycle = () => {
    setTargetDate('');
  };

  const allocations = summaryData?.allocations || [];
  const totalIncome = summaryData?.total_income || 0;
  const totalAllocated = summaryData?.total_allocated || 0;
  const remainingIncome = summaryData?.remaining_income || 0;
  const totalAccumulated = summaryData?.total_accumulated ?? totalAllocated;
  const totalUsed = summaryData?.total_used ?? 0;
  const totalAvailablePool = summaryData?.total_available_pool ?? (totalAccumulated - totalUsed);

  // Projected Savings = Total Income - (Budget Planned + Allocation)
  const totalPlannedBudget = budgets.reduce((sum, b) => sum + b.planned_amount, 0);
  const projectedCycleSavings = totalIncome - (totalPlannedBudget + totalAllocated);
  const totalCycleSavings = totalAllocated + projectedCycleSavings;

  // Categories that already have an allocation row in the CURRENT cycle
  const currentCycleAllocatedCategoryIDs = new Set(
    allocations
      .filter((a) => a.has_current_cycle_allocation !== false && Boolean(a.id))
      .map((a) => a.category_id)
  );
  const availableCategories = categories.filter((c) => !currentCycleAllocatedCategoryIDs.has(c.id));

  const resetForm = () => {
    setShowForm(false);
    setEditingAllocation(null);
    setSelectedCategoryID('');
    setAllocatedAmount('');
    setFormError('');
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');

    if (!cycleSummary) return;

    const amount = parseRupiahToCents(allocatedAmount);
    if (isNaN(amount) || amount < 0) {
      setFormError('Allocated amount must be a non-negative number');
      return;
    }

    if (!selectedCategoryID) {
      setFormError('Please select a category');
      return;
    }

    if (amount > remainingIncome) {
      setFormError(`Amount exceeds available unallocated income (${fmtIDR(remainingIncome)})`);
      return;
    }

    setSubmitting(true);
    try {
      const input: CreateAllocationInput = {
        category_id: selectedCategoryID,
        cycle_start: cycleSummary.cycle.start_date,
        cycle_end: cycleSummary.cycle.end_date,
        allocated_amount: amount,
      };
      await createAllocation(input);
      resetForm();
      await loadData(targetDate || undefined);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to create allocation');
    } finally {
      setSubmitting(false);
    }
  };

  const handleUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');

    if (!editingAllocation) return;

    const amount = parseRupiahToCents(allocatedAmount);
    if (isNaN(amount) || amount < 0) {
      setFormError('Allocated amount must be a non-negative number');
      return;
    }

    // Maximum allowed is other allocations + this one <= totalIncome, so remaining + editingAllocation.allocated_amount
    const maxAllowed = remainingIncome + editingAllocation.allocated_amount;
    if (amount > maxAllowed) {
      setFormError(`Amount exceeds total available cycle income (${fmtIDR(maxAllowed)})`);
      return;
    }

    setSubmitting(true);
    try {
      await updateAllocation(editingAllocation.id, { allocated_amount: amount });
      resetForm();
      await loadData(targetDate || undefined);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to update allocation');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!window.confirm('Are you sure you want to remove this allocation?')) return;
    try {
      await deleteAllocation(id);
      await loadData(targetDate || undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete allocation');
    }
  };

  const startEdit = (a: Allocation) => {
    setEditingAllocation(a);
    setAllocatedAmount(formatNumberIDR(a.allocated_amount));
    setShowForm(true);
    setFormError('');
  };

  const startAllocateCarriedOver = (categoryId: string) => {
    resetForm();
    setSelectedCategoryID(categoryId);
    setShowForm(true);
  };

  const pctAllocated = totalIncome > 0
    ? Math.min(Math.round((totalAllocated / totalIncome) * 100), 100)
    : 0;

  if (loading) {
    return (
      <section className="manager-card" id="allocation-manager">
        <div className="manager-card__header">
          <h2 className="manager-card__title">🎯 Income Allocation</h2>
        </div>
        <div className="health-loading">
          <div className="spinner" />
          <span>Loading allocations…</span>
        </div>
      </section>
    );
  }

  return (
    <section className="manager-card" id="allocation-manager">
      <div className="manager-card__header">
        <div>
          <h2 className="section-title manager-card__title">🎯 Income Allocation</h2>
          <p className="section-subtitle manager-card__subtitle">
            Distribute earned cycle income into cumulative savings pools that carry over across cycles and can be spent in transactions.
          </p>
          {cycleSummary && (
            <span className="allocation-cycle-label">
              Cycle: {cycleSummary.cycle.start_date} — {cycleSummary.cycle.end_date}
            </span>
          )}
        </div>
        <div className="allocation-header-actions">
          <div className="allocation-cycle-nav">
            <button
              type="button"
              className="btn btn--outline btn--sm"
              onClick={handlePrevCycle}
              title="Previous cycle"
            >
              ← Prev
            </button>
            {targetDate && (
              <button
                type="button"
                className="btn btn--outline btn--sm"
                onClick={handleCurrentCycle}
                title="Current cycle"
              >
                Current
              </button>
            )}
            <button
              type="button"
              className="btn btn--outline btn--sm"
              onClick={handleNextCycle}
              title="Next cycle"
            >
              Next →
            </button>
          </div>
          {!showForm && (
            <button
              className="btn btn--primary btn-action-add btn--sm"
              onClick={() => { resetForm(); setShowForm(true); }}
              disabled={availableCategories.length === 0 || remainingIncome <= 0}
              id="allocation-add-btn"
              title={remainingIncome <= 0 ? 'No unallocated income remaining' : 'Add allocation'}
            >
              <Plus size={16} className="btn-icon-svg" />
              <span>Add Allocation</span>
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="auth-alert auth-alert--error">
          <span>⚠️ {error}</span>
        </div>
      )}

      {/* Allocation Summary Bar */}
      <div className="allocation-summary-bar" id="allocation-summary">
        <div className="allocation-summary-chip">
          <span className="allocation-summary-chip__label">Total Income</span>
          <span className="allocation-summary-chip__value income">{fmtIDR(totalIncome)}</span>
        </div>
        <div className="allocation-summary-chip">
          <span className="allocation-summary-chip__label">Total Allocated</span>
          <span className="allocation-summary-chip__value allocated">{fmtIDR(totalAllocated)}</span>
        </div>
        <div className={`allocation-summary-chip ${remainingIncome < 0 ? 'remaining-negative' : 'remaining-positive'}`}>
          <span className="allocation-summary-chip__label">Remaining Unallocated</span>
          <span className="allocation-summary-chip__value">{fmtIDR(remainingIncome)}</span>
        </div>
        <div className="allocation-summary-chip">
          <span className="allocation-summary-chip__label">Budget Planned</span>
          <span className="allocation-summary-chip__value">{fmtIDR(totalPlannedBudget)}</span>
        </div>
        <div className="allocation-summary-chip">
          <span className="allocation-summary-chip__label">Projected Savings</span>
          <span className={`allocation-summary-chip__value ${projectedCycleSavings >= 0 ? 'text-success' : 'text-danger'}`}>
            {projectedCycleSavings >= 0 ? '+' : ''}{fmtIDR(projectedCycleSavings)}
          </span>
        </div>
        <div className="allocation-summary-chip">
          <span className="allocation-summary-chip__label">Total Cycle Savings</span>
          <span className={`allocation-summary-chip__value ${totalCycleSavings >= 0 ? 'text-success' : 'text-danger'}`}>
            {totalCycleSavings >= 0 ? '+' : ''}{fmtIDR(totalCycleSavings)}
          </span>
        </div>
        <div className="allocation-summary-chip">
          <span className="allocation-summary-chip__label">Available Allocation Pool</span>
          <span className="allocation-summary-chip__value allocated">{fmtIDR(totalAvailablePool)}</span>
        </div>
      </div>

      {/* Overall Distribution Progress Track */}
      {totalIncome > 0 && (
        <div className="allocation-overall-progress">
          <div className="allocation-progress-bar">
            <div
              className="allocation-progress-bar__fill"
              style={{ width: `${pctAllocated}%` }}
            />
          </div>
          <div className="allocation-progress-labels">
            <span>{pctAllocated}% of income allocated</span>
            <span>{fmtIDR(remainingIncome)} unallocated</span>
          </div>
        </div>
      )}

      {/* Create / Edit Form */}
      {showForm && (
        <form
          className="manager-form"
          onSubmit={editingAllocation ? handleUpdate : handleCreate}
          id="allocation-form"
        >
          <h3 className="manager-form__title">
            {editingAllocation ? `Edit Allocation — ${editingAllocation.category_name}` : 'New Allocation'}
          </h3>

          {formError && (
            <div className="auth-alert auth-alert--error">
              <span>⚠️ {formError}</span>
            </div>
          )}

          {!editingAllocation && (
            <div className="form-group">
              <label htmlFor="allocation-category">Category</label>
              <select
                id="allocation-category"
                className="form-select"
                value={selectedCategoryID}
                onChange={(e) => setSelectedCategoryID(e.target.value)}
                required
              >
                <option value="">Select a category…</option>
                {availableCategories.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.name} ({cat.type === 'EXPENSE' ? 'Expense' : 'Income'})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="form-group">
            <label htmlFor="allocation-amount">Allocated Amount (IDR)</label>
            <input
              id="allocation-amount"
              type="text"
              value={allocatedAmount}
              onChange={(e) => setAllocatedAmount(e.target.value)}
              onBlur={() => setAllocatedAmount(formatCurrencyInput(allocatedAmount))}
              placeholder="0,00"
              required
            />
            <span className="form-hint">Format: xxx.xxx,00 (contoh: 3.000.000,00)</span>
            <span className="form-hint">
              Available to allocate: <strong>{fmtIDR(editingAllocation ? remainingIncome + editingAllocation.allocated_amount : remainingIncome)}</strong>
            </span>
          </div>

          <div className="form-actions">
            <button type="submit" className="btn btn--primary btn--sm" disabled={submitting}>
              {submitting ? 'Saving…' : editingAllocation ? 'Update' : 'Allocate'}
            </button>
            <button type="button" className="btn btn--outline btn--sm" onClick={resetForm}>
              Cancel
            </button>
          </div>
        </form>
      )}

      {/* Allocation List */}
      {allocations.length === 0 && !showForm ? (
        <div className="manager-empty" id="allocation-empty">
          <p>No income allocations for this cycle yet.</p>
          <p className="manager-empty__hint">
            {totalIncome > 0
              ? 'Click "+ Add Allocation" to assign parts of your earned cycle income to specific categories.'
              : 'Log an income transaction first to unlock income allocations for this cycle.'}
          </p>
        </div>
      ) : (
        <div className="allocation-grid" id="allocation-list">
          {allocations.map((a) => {
            const share = totalIncome > 0
              ? Math.round((a.allocated_amount / totalIncome) * 100)
              : 0;
            const hasCurrentCycle = a.has_current_cycle_allocation !== false && Boolean(a.id);
            const accumulated = a.accumulated_amount ?? a.allocated_amount;
            const used = a.used_amount ?? 0;
            const availableBalance = a.available_balance ?? a.allocated_amount;

            return (
              <div
                key={a.id || `carryover-${a.category_id}`}
                className="allocation-card"
                id={`allocation-${a.id || a.category_id}`}
              >
                <div className="allocation-card__header">
                  <span
                    className="allocation-card__category-dot"
                    style={{ backgroundColor: a.category_color || '#6366F1' }}
                  />
                  <div className="allocation-card__title-group">
                    <span className="allocation-card__category-name">
                      {a.category_name || 'Unknown Category'}
                    </span>
                    <span className="allocation-card__share-badge">
                      {hasCurrentCycle ? `${share}% of cycle income` : 'Carried over from previous cycles'}
                    </span>
                  </div>
                  <div className="allocation-card__actions">
                    {hasCurrentCycle ? (
                      <>
                        <button
                          className="btn-action btn-action--edit"
                          onClick={() => startEdit(a)}
                          title="Edit allocation"
                          aria-label="Edit allocation"
                        >
                          <Pencil size={13} />
                        </button>
                        <button
                          className="btn-action btn-action--danger"
                          onClick={() => handleDelete(a.id)}
                          title="Remove allocation"
                          aria-label="Remove allocation"
                        >
                          <Trash2 size={13} />
                        </button>
                      </>
                    ) : (
                      remainingIncome > 0 && (
                        <button
                          type="button"
                          className="btn btn--outline btn--sm"
                          onClick={() => startAllocateCarriedOver(a.category_id)}
                          title="Add allocation for this cycle"
                        >
                          + Add
                        </button>
                      )
                    )}
                  </div>
                </div>

                <div className="allocation-card__amount">
                  <span className="allocation-card__amount-label">Available Balance</span>
                  <span className="allocation-card__amount-value text-success">{fmtIDR(availableBalance)}</span>
                </div>

                <div className="allocation-card__breakdown">
                  <div className="allocation-card__breakdown-row">
                    <span>This Cycle</span>
                    <span>{fmtIDR(a.allocated_amount)}</span>
                  </div>
                  <div className="allocation-card__breakdown-row">
                    <span>Total Accumulated</span>
                    <span>{fmtIDR(accumulated)}</span>
                  </div>
                  <div className="allocation-card__breakdown-row">
                    <span>Used in Transactions</span>
                    <span>-{fmtIDR(used)}</span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
