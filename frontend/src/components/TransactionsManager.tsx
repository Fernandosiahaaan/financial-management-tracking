import React, { useState, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import {
  type Transaction,
  type TransactionType,
  listTransactions,
  createTransaction,
  updateTransaction,
  deleteTransaction,
} from '../api/transactions';
import { type Account, listAccounts } from '../api/accounts';
import { type Category, listCategories } from '../api/categories';
import { type AllocationPool, listAllocationPools } from '../api/allocations';
import { formatRupiah, formatNumberIDR, parseRupiahToCents, formatCurrencyInput } from '../utils/currency';
import { usePrivacy } from '../context/PrivacyContext';
import { PrivacyToggle } from './PrivacyToggle';
import { Plus, Pencil, Trash2, X, ArrowDownRight, ArrowUpRight, ArrowLeftRight, Filter, RotateCcw } from 'lucide-react';

interface TransactionsManagerProps {
  onBalanceChange?: () => void;
}

export const TransactionsManager: React.FC<TransactionsManagerProps> = ({ onBalanceChange }) => {
  const { formatAmount } = usePrivacy();
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [allocationPools, setAllocationPools] = useState<AllocationPool[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [selectedType, setSelectedType] = useState<string>('ALL');
  const [selectedAccountId, setSelectedAccountId] = useState<string>('ALL');
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('ALL');
  const [selectedAllocationCategoryId, setSelectedAllocationCategoryId] = useState<string>('ALL');
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');

  // Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingTx, setEditingTx] = useState<Transaction | null>(null);

  // Form Fields
  const [formType, setFormType] = useState<TransactionType>('EXPENSE');
  const [formAccountId, setFormAccountId] = useState('');
  const [formDestAccountId, setFormDestAccountId] = useState('');
  const [formCategoryId, setFormCategoryId] = useState('');
  const [formAllocationCategoryId, setFormAllocationCategoryId] = useState('');
  const [formAmount, setFormAmount] = useState('');
  const [formDate, setFormDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [formDescription, setFormDescription] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const buildFilter = (overrides?: {
    type?: string;
    accountId?: string;
    categoryId?: string;
    allocationCategoryId?: string;
    start?: string;
    end?: string;
  }) => {
    const t = overrides?.type ?? selectedType;
    const acc = overrides?.accountId ?? selectedAccountId;
    const cat = overrides?.categoryId ?? selectedCategoryId;
    const alloc = overrides?.allocationCategoryId ?? selectedAllocationCategoryId;
    const sd = overrides?.start ?? startDate;
    const ed = overrides?.end ?? endDate;

    const filter: Parameters<typeof listTransactions>[0] = {};
    if (t !== 'ALL') {
      filter.type = t as TransactionType;
    }
    if (acc !== 'ALL') {
      filter.account_id = acc;
    }
    if (cat === 'NO_CATEGORY') {
      filter.no_category = true;
    } else if (cat !== 'ALL') {
      filter.category_id = cat;
    }
    if (alloc === 'ONLY_ALLOCATION') {
      filter.allocation_only = true;
    } else if (alloc === 'NO_ALLOCATION') {
      filter.no_allocation = true;
    } else if (alloc !== 'ALL') {
      filter.allocation_category_id = alloc;
    }
    if (sd) {
      filter.start_date = sd;
    }
    if (ed) {
      filter.end_date = ed;
    }
    return Object.keys(filter).length > 0 ? filter : undefined;
  };

  const loadData = async () => {
    try {
      setLoading(true);
      setError(null);

      const activeFilter = buildFilter();
      const [txs, accs, cats, pools] = await Promise.all([
        activeFilter ? listTransactions(activeFilter) : listTransactions(),
        listAccounts(),
        listCategories(),
        listAllocationPools().catch(() => []),
      ]);

      setTransactions(txs);
      setAccounts(accs);
      setCategories(cats);
      setAllocationPools(pools);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load transaction data');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    async function fetchInitialData() {
      try {
        const [txs, accs, cats, pools] = await Promise.all([
          listTransactions(),
          listAccounts(),
          listCategories(),
          listAllocationPools().catch(() => []),
        ]);
        if (cancelled) return;
        setTransactions(txs);
        setAccounts(accs);
        setCategories(cats);
        setAllocationPools(pools);
      } catch (err) {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Failed to load transaction data');
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }
    void fetchInitialData();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleApplyFilter = async () => {
    try {
      setLoading(true);
      setError(null);
      const activeFilter = buildFilter();
      const data = activeFilter ? await listTransactions(activeFilter) : await listTransactions();
      setTransactions(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to filter transactions');
    } finally {
      setLoading(false);
    }
  };

  const handleResetFilters = async () => {
    setSelectedType('ALL');
    setSelectedAccountId('ALL');
    setSelectedCategoryId('ALL');
    setSelectedAllocationCategoryId('ALL');
    setStartDate('');
    setEndDate('');
    try {
      setLoading(true);
      setError(null);
      const data = await listTransactions();
      setTransactions(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reset filters');
    } finally {
      setLoading(false);
    }
  };

  const handleOpenCreateModal = () => {
    setEditingTx(null);
    setFormType('EXPENSE');
    setFormAccountId(accounts[0]?.id || '');
    setFormDestAccountId(accounts.length > 1 ? accounts[1]?.id : '');
    setFormCategoryId('');
    setFormAllocationCategoryId('');
    setFormAmount('');
    setFormDate(new Date().toISOString().split('T')[0]);
    setFormDescription('');
    setFormError(null);
    setIsModalOpen(true);
  };

  const handleOpenEditModal = (tx: Transaction) => {
    setEditingTx(tx);
    setFormType(tx.type);
    setFormAccountId(tx.account_id);
    setFormDestAccountId(tx.destination_account_id || '');
    setFormCategoryId(tx.category_id || '');
    setFormAllocationCategoryId(tx.allocation_category_id || '');
    setFormAmount(formatNumberIDR(tx.amount));
    setFormDate(tx.transaction_date);
    setFormDescription(tx.description || '');
    setFormError(null);
    setIsModalOpen(true);
  };

  const handleCloseModal = () => {
    setIsModalOpen(false);
    setEditingTx(null);
    setFormError(null);
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isModalOpen) {
        handleCloseModal();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isModalOpen]);

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const amountNum = parseRupiahToCents(formAmount);
    if (isNaN(amountNum) || amountNum <= 0) {
      setFormError('Amount must be greater than zero');
      return;
    }

    if (!formAccountId) {
      setFormError('Source account is required');
      return;
    }

    if (formType === 'TRANSFER') {
      if (!formDestAccountId) {
        setFormError('Destination account is required for transfer');
        return;
      }
      if (formDestAccountId === formAccountId) {
        setFormError('Source and destination accounts must be different');
        return;
      }
    }

    if (!formDate) {
      setFormError('Transaction date is required');
      return;
    }

    if (formType === 'EXPENSE' && formAllocationCategoryId) {
      const selectedPool = selectableAllocationPools.find(
        (p) => p.category_id === formAllocationCategoryId
      );
      if (selectedPool && amountNum > selectedPool.effectiveAvailable) {
        setFormError(
          `Amount exceeds available balance in ${selectedPool.category_name} allocation (${formatRupiah(selectedPool.effectiveAvailable)})`
        );
        return;
      }
    }

    try {
      setIsSubmitting(true);
      if (editingTx) {
        await updateTransaction(editingTx.id, {
          account_id: formAccountId,
          destination_account_id: formType === 'TRANSFER' ? formDestAccountId : undefined,
          category_id: formType !== 'TRANSFER' && formCategoryId ? formCategoryId : undefined,
          allocation_category_id:
            formType === 'EXPENSE' && formAllocationCategoryId ? formAllocationCategoryId : undefined,
          type: formType,
          amount: amountNum,
          transaction_date: formDate,
          description: formDescription,
        });
      } else {
        await createTransaction({
          account_id: formAccountId,
          destination_account_id: formType === 'TRANSFER' ? formDestAccountId : undefined,
          category_id: formType !== 'TRANSFER' && formCategoryId ? formCategoryId : undefined,
          allocation_category_id:
            formType === 'EXPENSE' && formAllocationCategoryId ? formAllocationCategoryId : undefined,
          type: formType,
          amount: amountNum,
          transaction_date: formDate,
          description: formDescription,
        });
      }

      handleCloseModal();
      await loadData();
      if (onBalanceChange) {
        onBalanceChange();
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save transaction');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!window.confirm('Are you sure you want to delete this transaction? The account balance will be reversed.')) {
      return;
    }
    try {
      await deleteTransaction(id);
      await loadData();
      if (onBalanceChange) {
        onBalanceChange();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete transaction');
    }
  };

  // Summaries
  const { totalIncome, totalExpense, netFlow } = useMemo(() => {
    let inc = 0;
    let exp = 0;
    for (const tx of transactions) {
      if (tx.type === 'INCOME') inc += tx.amount;
      if (tx.type === 'EXPENSE') exp += tx.amount;
    }
    return {
      totalIncome: inc,
      totalExpense: exp,
      netFlow: inc - exp,
    };
  }, [transactions]);

  // Categories filtered for current form type
  const availableCategories = useMemo(() => {
    if (formType === 'TRANSFER') return [];
    return categories.filter((c) => c.type === formType);
  }, [categories, formType]);

  // Cumulative allocation pools available for EXPENSE transactions
  const editingAllocationCategoryId = editingTx?.allocation_category_id;
  const editingAllocationRefund =
    editingTx?.type === 'EXPENSE' && editingTx.allocation_category_id ? editingTx.amount : 0;

  const selectableAllocationPools = allocationPools
    .map((pool) => {
      const ownPreviousAmount =
        editingAllocationCategoryId === pool.category_id ? editingAllocationRefund : 0;
      return {
        ...pool,
        effectiveAvailable: pool.available_balance + ownPreviousAmount,
      };
    })
    .filter(
      (pool) =>
        pool.effectiveAvailable > 0 || editingAllocationCategoryId === pool.category_id
    );

  return (
    <div className="transactions-manager">
      {/* Section Header */}
      <div className="section-header">
        <div>
          <h2 className="section-title">💸 Transactions & Cashflow</h2>
          <p className="section-subtitle">
            Record, categorize, and monitor all money coming in and going out of your financial accounts.
          </p>
        </div>
      </div>

      {/* Summary KPI Banner */}
      <div className="tx-summary-banner">
        <div className="tx-stat-card income">
          <span className="stat-label">Total Income</span>
          <span className="stat-value">+{formatAmount(totalIncome)}</span>
        </div>
        <div className="tx-stat-card expense">
          <span className="stat-label">Total Expense</span>
          <span className="stat-value">-{formatAmount(totalExpense)}</span>
        </div>
        <div className={`tx-stat-card ${netFlow >= 0 ? 'net-positive' : 'net-negative'}`}>
          <div className="tx-stat-header">
            <span className="stat-label">Net Cashflow</span>
            <PrivacyToggle variant="icon" id="tx-privacy-btn" />
          </div>
          <span className="stat-value">
            {netFlow >= 0 ? '+' : ''}
            {formatAmount(netFlow)}
          </span>
        </div>
      </div>

      {/* Control Header & Filters */}
      <div className="tx-control-header">
        <div className="tx-filter-row">
          <div className="filter-group">
            <label htmlFor="filter-type">Type</label>
            <select
              id="filter-type"
              value={selectedType}
              onChange={(e) => setSelectedType(e.target.value)}
              className="filter-select"
            >
              <option value="ALL">All Types</option>
              <option value="EXPENSE">Expense</option>
              <option value="INCOME">Income</option>
              <option value="TRANSFER">Transfer</option>
            </select>
          </div>

          <div className="filter-group">
            <label htmlFor="filter-account">Account</label>
            <select
              id="filter-account"
              value={selectedAccountId}
              onChange={(e) => setSelectedAccountId(e.target.value)}
              className="filter-select"
            >
              <option value="ALL">All Accounts</option>
              {accounts.map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {acc.name}
                </option>
              ))}
            </select>
          </div>

          <div className="filter-group">
            <label htmlFor="filter-category">Category</label>
            <select
              id="filter-category"
              value={selectedCategoryId}
              onChange={(e) => setSelectedCategoryId(e.target.value)}
              className="filter-select"
            >
              <option value="ALL">All Categories</option>
              <option value="NO_CATEGORY">No Category</option>
              {categories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.name}
                </option>
              ))}
            </select>
          </div>

          <div className="filter-group">
            <label htmlFor="filter-allocation">Allocation</label>
            <select
              id="filter-allocation"
              value={selectedAllocationCategoryId}
              onChange={(e) => setSelectedAllocationCategoryId(e.target.value)}
              className="filter-select"
            >
              <option value="ALL">All Sources</option>
              <option value="ONLY_ALLOCATION">Using Allocation</option>
              <option value="NO_ALLOCATION">Non-Allocation</option>
              {allocationPools.map((pool) => (
                <option key={pool.category_id} value={pool.category_id}>
                  {pool.category_name}
                </option>
              ))}
            </select>
          </div>

          <div className="filter-group">
            <label htmlFor="filter-start-date">From</label>
            <input
              id="filter-start-date"
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="filter-date-input"
            />
          </div>

          <div className="filter-group">
            <label htmlFor="filter-end-date">To</label>
            <input
              id="filter-end-date"
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="filter-date-input"
            />
          </div>

          <div className="tx-filter-actions">
            <button onClick={handleApplyFilter} className="btn-filter-apply" type="button" id="btn-apply-filter">
              <Filter size={14} className="btn-icon-svg" />
              <span>Filter</span>
            </button>
            {(selectedType !== 'ALL' ||
              selectedAccountId !== 'ALL' ||
              selectedCategoryId !== 'ALL' ||
              selectedAllocationCategoryId !== 'ALL' ||
              startDate !== '' ||
              endDate !== '') && (
              <button onClick={handleResetFilters} className="btn-filter-reset" type="button" id="btn-reset-filter">
                <RotateCcw size={13} className="btn-icon-svg" />
                <span>Reset</span>
              </button>
            )}
          </div>
        </div>

        <button
          onClick={handleOpenCreateModal}
          className="btn btn--primary btn-action-add btn-record-tx"
          type="button"
          id="btn-record-transaction"
        >
          <Plus size={16} className="btn-icon-svg" />
          <span>Record Transaction</span>
        </button>
      </div>

      {error && <div className="error-banner">{error}</div>}

      {/* Transactions List */}
      {loading ? (
        <div className="tx-loading-spinner">Loading transactions...</div>
      ) : transactions.length === 0 ? (
        <div className="tx-empty-state">
          <span className="empty-icon">💸</span>
          <h3>No transactions recorded</h3>
          <p>Start recording your daily income, expenses, or transfers between accounts.</p>
          <button onClick={handleOpenCreateModal} className="btn-record-tx" type="button">
            Record First Transaction
          </button>
        </div>
      ) : (
        <div className="tx-table-container">
          <table className="tx-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Type</th>
                <th>Account</th>
                <th>Category</th>
                <th>Description</th>
                <th className="th-amount">Amount</th>
                <th className="th-actions">Actions</th>
              </tr>
            </thead>
            <tbody>
              {transactions.map((tx) => {
                let badgeClass = 'tx-type-expense';
                let sign = '-';
                if (tx.type === 'INCOME') {
                  badgeClass = 'tx-type-income';
                  sign = '+';
                } else if (tx.type === 'TRANSFER') {
                  badgeClass = 'tx-type-transfer';
                  sign = '⇄';
                }

                return (
                  <tr key={tx.id} className="tx-row">
                    <td className="td-date">{tx.transaction_date}</td>
                    <td>
                      <span className={`tx-type-badge ${badgeClass}`}>{tx.type}</span>
                    </td>
                    <td className="td-account">
                      {tx.type === 'TRANSFER' ? (
                        <span>
                          {tx.account_name} ➔ {tx.destination_account_name}
                        </span>
                      ) : (
                        tx.account_name
                      )}
                    </td>
                    <td className="td-category">
                      <div className="td-category-stack">
                        {tx.category_name ? (
                          <span className="category-pill">
                            {tx.category_color && (
                              <span
                                className="cat-dot"
                                style={{ backgroundColor: tx.category_color }}
                              />
                            )}
                            {tx.category_name}
                          </span>
                        ) : (
                          !tx.allocation_category_name && <span className="text-muted">—</span>
                        )}
                        {tx.allocation_category_name && (
                          <span className="allocation-used-badge" title="Funded from cumulative allocation pool">
                            🎯 Allocation: {tx.allocation_category_name}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="td-desc">{tx.description || <span className="text-muted">—</span>}</td>
                    <td className={`td-amount ${tx.type.toLowerCase()}`}>
                      {sign} {tx.formatted_amount || formatRupiah(tx.amount)}
                    </td>
                    <td className="td-actions">
                      <button
                        onClick={() => handleOpenEditModal(tx)}
                        className="btn-action btn-action--edit edit"
                        title="Edit transaction"
                        aria-label="Edit transaction"
                        type="button"
                      >
                        <Pencil size={13} />
                      </button>
                      <button
                        onClick={() => handleDelete(tx.id)}
                        className="btn-action btn-action--danger delete"
                        title="Delete transaction"
                        aria-label="Delete transaction"
                        type="button"
                      >
                        <Trash2 size={13} />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Record/Edit Transaction Modal */}
      {isModalOpen &&
        (() => {
          const modalContent = (
            <div
              className="modal-backdrop"
              onClick={(e) => {
                if (e.target === e.currentTarget) handleCloseModal();
              }}
              role="dialog"
              aria-modal="true"
              aria-labelledby="modal-tx-title"
            >
              <div className="modal-card">
                <div className="modal-header">
                  <div className="modal-header-title">
                    <span className="modal-icon-badge">
                      {formType === 'EXPENSE' ? '💸' : formType === 'INCOME' ? '💰' : '🔄'}
                    </span>
                    <h3 id="modal-tx-title">{editingTx ? 'Edit Transaction' : 'Record Transaction'}</h3>
                  </div>
                  <button
                    onClick={handleCloseModal}
                    className="btn-close"
                    type="button"
                    aria-label="Tutup Modal"
                    title="Tutup (Esc)"
                  >
                    <X size={16} />
                  </button>
                </div>

                <form onSubmit={handleFormSubmit} className="modal-form">
                  {formError && (
                    <div className="form-error-banner" role="alert">
                      {formError}
                    </div>
                  )}

                  {/* Type Switcher Tabs */}
                  <div className="form-type-selector">
                    <button
                      type="button"
                      className={`type-tab-btn ${formType === 'EXPENSE' ? 'active expense' : ''}`}
                      onClick={() => {
                        setFormType('EXPENSE');
                        setFormCategoryId('');
                      }}
                    >
                      <ArrowDownRight size={15} />
                      <span>Expense</span>
                    </button>
                    <button
                      type="button"
                      className={`type-tab-btn ${formType === 'INCOME' ? 'active income' : ''}`}
                      onClick={() => {
                        setFormType('INCOME');
                        setFormCategoryId('');
                        setFormAllocationCategoryId('');
                      }}
                    >
                      <ArrowUpRight size={15} />
                      <span>Income</span>
                    </button>
                    <button
                      type="button"
                      className={`type-tab-btn ${formType === 'TRANSFER' ? 'active transfer' : ''}`}
                      onClick={() => {
                        setFormType('TRANSFER');
                        setFormCategoryId('');
                        setFormAllocationCategoryId('');
                      }}
                    >
                      <ArrowLeftRight size={15} />
                      <span>Transfer</span>
                    </button>
                  </div>

                  {/* Source Account */}
                  <div className="form-group">
                    <label htmlFor="tx-account">
                      {formType === 'TRANSFER' ? 'Source Account' : 'Account'} *
                    </label>
                    <select
                      id="tx-account"
                      className="form-select"
                      value={formAccountId}
                      onChange={(e) => setFormAccountId(e.target.value)}
                      required
                    >
                      <option value="" disabled>
                        Select Account
                      </option>
                      {accounts.map((acc) => (
                        <option key={acc.id} value={acc.id}>
                          {acc.name} ({formatRupiah(acc.current_balance)})
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Destination Account (TRANSFER only) */}
                  {formType === 'TRANSFER' && (
                    <div className="form-group">
                      <label htmlFor="tx-dest-account">Destination Account *</label>
                      <select
                        id="tx-dest-account"
                        className="form-select"
                        value={formDestAccountId}
                        onChange={(e) => setFormDestAccountId(e.target.value)}
                        required
                      >
                        <option value="" disabled>
                          Select Destination Account
                        </option>
                        {accounts
                          .filter((acc) => acc.id !== formAccountId)
                          .map((acc) => (
                            <option key={acc.id} value={acc.id}>
                              {acc.name} ({formatRupiah(acc.current_balance)})
                            </option>
                          ))}
                      </select>
                    </div>
                  )}

                  {/* Category (EXPENSE & INCOME) */}
                  {formType !== 'TRANSFER' && (
                    <div className="form-group">
                      <label htmlFor="tx-category">Category (Optional)</label>
                      <select
                        id="tx-category"
                        className="form-select"
                        value={formCategoryId}
                        onChange={(e) => setFormCategoryId(e.target.value)}
                      >
                        <option value="">No Category</option>
                        {availableCategories.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {/* Use Allocation Fund (EXPENSE only) */}
                  {formType === 'EXPENSE' && selectableAllocationPools.length > 0 && (
                    <div className="form-group">
                      <label htmlFor="tx-allocation">Use Allocation Fund (Optional)</label>
                      <select
                        id="tx-allocation"
                        className="form-select"
                        value={formAllocationCategoryId}
                        onChange={(e) => {
                          const nextId = e.target.value;
                          setFormAllocationCategoryId(nextId);
                          if (nextId && !formCategoryId && availableCategories.some((c) => c.id === nextId)) {
                            setFormCategoryId(nextId);
                          }
                        }}
                      >
                        <option value="">Regular Expense / Monthly Budget (No Allocation)</option>
                        {selectableAllocationPools.map((pool) => (
                          <option key={pool.category_id} value={pool.category_id}>
                            {pool.category_name} (Available: {formatRupiah(pool.effectiveAvailable)})
                          </option>
                        ))}
                      </select>
                      <small className="help-text">
                        Uses saved allocation balance from current &amp; past cycles without consuming your monthly category budget.
                      </small>
                    </div>
                  )}

                  {/* Amount */}
                  <div className="form-group">
                    <label htmlFor="tx-amount">Amount (IDR) *</label>
                    <input
                      id="tx-amount"
                      type="text"
                      placeholder="0,00"
                      value={formAmount}
                      onChange={(e) => setFormAmount(e.target.value)}
                      onBlur={() => setFormAmount(formatCurrencyInput(formAmount))}
                      required
                    />
                    <small className="help-text">Format: xxx.xxx,00 (contoh: 50.000,00)</small>
                    {formAmount && parseRupiahToCents(formAmount) > 0 && (
                      <span className="balance-preview">
                        {formatRupiah(parseRupiahToCents(formAmount))}
                      </span>
                    )}
                  </div>

                  {/* Transaction Date (allows backdating) */}
                  <div className="form-group">
                    <label htmlFor="tx-date">Transaction Date *</label>
                    <input
                      id="tx-date"
                      type="date"
                      value={formDate}
                      onChange={(e) => setFormDate(e.target.value)}
                      required
                    />
                    <small className="help-text">
                      You may record backdated transactions to accurately capture past expenses or income.
                    </small>
                  </div>

                  {/* Description */}
                  <div className="form-group">
                    <label htmlFor="tx-description">Description / Notes</label>
                    <textarea
                      id="tx-description"
                      rows={2}
                      placeholder="What was this transaction for?"
                      value={formDescription}
                      onChange={(e) => setFormDescription(e.target.value)}
                    />
                  </div>

                  <div className="modal-actions">
                    <button
                      type="button"
                      onClick={handleCloseModal}
                      className="btn-cancel"
                      disabled={isSubmitting}
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="btn-submit"
                      disabled={isSubmitting}
                    >
                      {isSubmitting ? 'Saving...' : editingTx ? 'Update Transaction' : 'Save Transaction'}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          );
          return typeof document !== 'undefined'
            ? createPortal(modalContent, document.body)
            : modalContent;
        })()}
    </div>
  );
};
