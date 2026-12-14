import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { TransactionsManager } from './TransactionsManager';
import * as transactionsApi from '../api/transactions';
import * as accountsApi from '../api/accounts';
import * as categoriesApi from '../api/categories';
import * as allocationsApi from '../api/allocations';

describe('TransactionsManager Component', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  const mockAccounts = [
    {
      id: 'acc-1',
      user_id: 'user-1',
      name: 'BCA Checking',
      type: 'BANK' as const,
      opening_balance: 1000000,
      current_balance: 1000000,
      status: 'ACTIVE' as const,
      created_at: '2026-10-04T00:00:00Z',
      updated_at: '2026-10-04T00:00:00Z',
    },
    {
      id: 'acc-2',
      user_id: 'user-1',
      name: 'Cash Wallet',
      type: 'CASH' as const,
      opening_balance: 500000,
      current_balance: 500000,
      status: 'ACTIVE' as const,
      created_at: '2026-10-04T00:00:00Z',
      updated_at: '2026-10-04T00:00:00Z',
    },
  ];

  const mockCategories = [
    {
      id: 'cat-1',
      user_id: 'user-1',
      name: 'Food & Dining',
      type: 'EXPENSE' as const,
      icon: '🍔',
      color: '#ef4444',
      created_at: '2026-10-04T00:00:00Z',
      updated_at: '2026-10-04T00:00:00Z',
    },
  ];

  it('renders transactions list and summary metrics', async () => {
    vi.spyOn(accountsApi, 'listAccounts').mockResolvedValue(mockAccounts);
    vi.spyOn(categoriesApi, 'listCategories').mockResolvedValue(mockCategories);
    vi.spyOn(transactionsApi, 'listTransactions').mockResolvedValue([
      {
        id: 'tx-1',
        user_id: 'user-1',
        account_id: 'acc-1',
        category_id: 'cat-1',
        type: 'EXPENSE',
        amount: 50000,
        transaction_date: '2026-10-05',
        description: 'Lunch at cafe',
        account_name: 'BCA Checking',
        category_name: 'Food & Dining',
        created_at: '2026-10-05T00:00:00Z',
        updated_at: '2026-10-05T00:00:00Z',
      },
    ]);

    render(<TransactionsManager />);

    await waitFor(() => {
      expect(screen.getByText('Lunch at cafe')).toBeInTheDocument();
      expect(screen.getAllByText('BCA Checking').length).toBeGreaterThan(0);
      expect(screen.getAllByText('Food & Dining').length).toBeGreaterThan(0);
      expect(screen.getByText('Total Expense')).toBeInTheDocument();
    });
  });

  it('validates and records a new transfer transaction', async () => {
    vi.spyOn(accountsApi, 'listAccounts').mockResolvedValue(mockAccounts);
    vi.spyOn(categoriesApi, 'listCategories').mockResolvedValue(mockCategories);
    vi.spyOn(transactionsApi, 'listTransactions').mockResolvedValue([]);
    const createSpy = vi.spyOn(transactionsApi, 'createTransaction').mockResolvedValue({
      id: 'tx-transfer',
      user_id: 'user-1',
      account_id: 'acc-1',
      destination_account_id: 'acc-2',
      type: 'TRANSFER',
      amount: 100000,
      transaction_date: '2026-10-05',
      description: 'ATM withdrawal',
      created_at: '2026-10-05T00:00:00Z',
      updated_at: '2026-10-05T00:00:00Z',
    });

    render(<TransactionsManager />);

    await waitFor(() => {
      expect(screen.getByText(/No transactions recorded/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Record Transaction/i }));

    // Switch to Transfer tab
    fireEvent.click(screen.getByRole('button', { name: /^Transfer$/i }));

    const amountInput = screen.getByLabelText(/Amount \(IDR\)/i);
    fireEvent.change(amountInput, { target: { value: '100000' } });

    const submitBtn = screen.getByRole('button', { name: /Save Transaction/i });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(createSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'TRANSFER',
          amount: 10000000,
          account_id: 'acc-1',
          destination_account_id: 'acc-2',
        })
      );
    });
  });

  it('allows recording an EXPENSE transaction funded by an allocation pool', async () => {
    vi.spyOn(accountsApi, 'listAccounts').mockResolvedValue(mockAccounts);
    vi.spyOn(categoriesApi, 'listCategories').mockResolvedValue(mockCategories);
    vi.spyOn(transactionsApi, 'listTransactions').mockResolvedValue([]);
    vi.spyOn(allocationsApi, 'listAllocationPools').mockResolvedValue([
      {
        category_id: 'cat-1',
        category_name: 'Food & Dining',
        accumulated_amount: 50000000,
        used_amount: 10000000,
        available_balance: 40000000, // Rp 400.000,00
      },
    ]);
    const createSpy = vi.spyOn(transactionsApi, 'createTransaction').mockResolvedValue({
      id: 'tx-alloc',
      user_id: 'user-1',
      account_id: 'acc-1',
      category_id: 'cat-1',
      allocation_category_id: 'cat-1',
      allocation_category_name: 'Food & Dining',
      type: 'EXPENSE',
      amount: 15000000,
      transaction_date: '2026-10-05',
      description: 'Special dinner from saved allocation',
      created_at: '2026-10-05T00:00:00Z',
      updated_at: '2026-10-05T00:00:00Z',
    });

    render(<TransactionsManager />);

    await waitFor(() => {
      expect(screen.getByText(/No transactions recorded/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Record Transaction/i }));

    const allocSelect = screen.getByLabelText(/Use Allocation Fund/i);
    fireEvent.change(allocSelect, { target: { value: 'cat-1' } });

    const amountInput = screen.getByLabelText(/Amount \(IDR\)/i);
    fireEvent.change(amountInput, { target: { value: '150000' } });

    fireEvent.click(screen.getByRole('button', { name: /Save Transaction/i }));

    await waitFor(() => {
      expect(createSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'EXPENSE',
          amount: 15000000,
          account_id: 'acc-1',
          category_id: 'cat-1',
          allocation_category_id: 'cat-1',
        })
      );
    });
  });

  it('filters transactions by category and allocation pool', async () => {
    vi.spyOn(accountsApi, 'listAccounts').mockResolvedValue(mockAccounts);
    vi.spyOn(categoriesApi, 'listCategories').mockResolvedValue(mockCategories);
    vi.spyOn(allocationsApi, 'listAllocationPools').mockResolvedValue([
      {
        category_id: 'cat-1',
        category_name: 'Food & Dining',
        accumulated_amount: 50000000,
        used_amount: 10000000,
        available_balance: 40000000,
      },
    ]);
    const listSpy = vi.spyOn(transactionsApi, 'listTransactions').mockResolvedValue([]);

    render(<TransactionsManager />);

    await waitFor(() => {
      expect(screen.getByLabelText(/^Category$/i)).toBeInTheDocument();
      expect(screen.getByLabelText(/^Allocation$/i)).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText(/^Category$/i), { target: { value: 'cat-1' } });
    fireEvent.change(screen.getByLabelText(/^Allocation$/i), { target: { value: 'cat-1' } });
    fireEvent.click(screen.getByRole('button', { name: /^Filter$/i }));

    await waitFor(() => {
      expect(listSpy).toHaveBeenLastCalledWith(
        expect.objectContaining({
          category_id: 'cat-1',
          allocation_category_id: 'cat-1',
        })
      );
    });

    // Also test filtering all allocation-funded transactions
    fireEvent.change(screen.getByLabelText(/^Category$/i), { target: { value: 'ALL' } });
    fireEvent.change(screen.getByLabelText(/^Allocation$/i), { target: { value: 'ONLY_ALLOCATION' } });
    fireEvent.click(screen.getByRole('button', { name: /^Filter$/i }));

    await waitFor(() => {
      expect(listSpy).toHaveBeenLastCalledWith(
        expect.objectContaining({
          allocation_only: true,
        })
      );
    });
  });

  it('filters transactions by non-category and non-allocation', async () => {
    vi.spyOn(accountsApi, 'listAccounts').mockResolvedValue(mockAccounts);
    vi.spyOn(categoriesApi, 'listCategories').mockResolvedValue(mockCategories);
    vi.spyOn(allocationsApi, 'listAllocationPools').mockResolvedValue([]);
    const listSpy = vi.spyOn(transactionsApi, 'listTransactions').mockResolvedValue([]);

    render(<TransactionsManager />);

    await waitFor(() => {
      expect(screen.getByLabelText(/^Category$/i)).toBeInTheDocument();
      expect(screen.getByLabelText(/^Allocation$/i)).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText(/^Category$/i), { target: { value: 'NO_CATEGORY' } });
    fireEvent.change(screen.getByLabelText(/^Allocation$/i), { target: { value: 'NO_ALLOCATION' } });
    fireEvent.click(screen.getByRole('button', { name: /^Filter$/i }));

    await waitFor(() => {
      expect(listSpy).toHaveBeenLastCalledWith(
        expect.objectContaining({
          no_category: true,
          no_allocation: true,
        })
      );
    });
  });
});
