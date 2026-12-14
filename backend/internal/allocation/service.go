package allocation

import (
	"context"
	"time"

	"github.com/google/uuid"

	"github.com/fernando/financial-management-tracking/backend/internal/money"
)

// Service defines allocation business operations.
type Service interface {
	CreateAllocation(ctx context.Context, userID uuid.UUID, input CreateAllocationInput) (*Allocation, error)
	ListAllocations(ctx context.Context, userID uuid.UUID, cycleStart, cycleEnd string) (*AllocationSummary, error)
	ListPools(ctx context.Context, userID uuid.UUID) ([]AllocationPool, error)
	GetAllocation(ctx context.Context, userID, id uuid.UUID) (*Allocation, error)
	UpdateAllocation(ctx context.Context, userID, id uuid.UUID, input UpdateAllocationInput) (*Allocation, error)
	DeleteAllocation(ctx context.Context, userID, id uuid.UUID) error
}

// DefaultService implements Service.
type DefaultService struct {
	repo Repository
}

// NewService creates a new allocation Service.
func NewService(repo Repository) *DefaultService {
	return &DefaultService{repo: repo}
}

func formatAllocation(a *Allocation) {
	if a != nil {
		a.FormattedAllocatedAmount = money.FormatIDR(a.AllocatedAmount)
		a.FormattedAccumulatedAmount = money.FormatIDR(a.AccumulatedAmount)
		a.FormattedUsedAmount = money.FormatIDR(a.UsedAmount)
		a.FormattedAvailableBalance = money.FormatIDR(a.AvailableBalance)
	}
}

func formatPool(p *AllocationPool) {
	if p != nil {
		p.FormattedAccumulatedAmount = money.FormatIDR(p.AccumulatedAmount)
		p.FormattedUsedAmount = money.FormatIDR(p.UsedAmount)
		p.FormattedAvailableBalance = money.FormatIDR(p.AvailableBalance)
	}
}

func (s *DefaultService) enrichAllocationPool(ctx context.Context, userID uuid.UUID, a *Allocation) error {
	if a == nil {
		return nil
	}
	accumulated, used, err := s.repo.GetCategoryPoolTotals(ctx, userID, a.CategoryID, a.CycleEnd)
	if err != nil {
		return err
	}
	if accumulated == 0 && a.AllocatedAmount > 0 {
		accumulated = a.AllocatedAmount
	}
	a.AccumulatedAmount = accumulated
	a.UsedAmount = used
	a.AvailableBalance = accumulated - used
	a.HasCurrentCycleAllocation = true
	formatAllocation(a)
	return nil
}

func (s *DefaultService) CreateAllocation(ctx context.Context, userID uuid.UUID, input CreateAllocationInput) (*Allocation, error) {
	if input.CategoryID == uuid.Nil {
		return nil, ErrInvalidCategoryID
	}

	if input.AllocatedAmount < 0 {
		return nil, ErrInvalidAllocatedAmount
	}

	cycleStart, cycleEnd, err := validateCycleDates(input.CycleStart, input.CycleEnd)
	if err != nil {
		return nil, err
	}

	// Verify category belongs to user
	belongs, err := s.repo.CategoryBelongsToUser(ctx, userID, input.CategoryID)
	if err != nil {
		return nil, err
	}
	if !belongs {
		return nil, ErrCategoryNotFound
	}

	// Validate allocation doesn't exceed available income
	totalIncome, err := s.repo.GetCycleIncome(ctx, userID, cycleStart, cycleEnd)
	if err != nil {
		return nil, err
	}

	currentAllocated, err := s.repo.GetTotalAllocated(ctx, userID, cycleStart, cycleEnd, nil)
	if err != nil {
		return nil, err
	}

	if currentAllocated+input.AllocatedAmount.Int64() > totalIncome {
		return nil, ErrExceedsAvailableIncome
	}

	a := Allocation{
		UserID:          userID,
		CategoryID:      input.CategoryID,
		CycleStart:      cycleStart,
		CycleEnd:        cycleEnd,
		AllocatedAmount: input.AllocatedAmount.Int64(),
	}

	created, err := s.repo.Create(ctx, a)
	if err != nil {
		return nil, err
	}
	if err := s.enrichAllocationPool(ctx, userID, created); err != nil {
		return nil, err
	}
	return created, nil
}

func (s *DefaultService) ListAllocations(ctx context.Context, userID uuid.UUID, cycleStart, cycleEnd string) (*AllocationSummary, error) {
	cs, ce, err := validateCycleDates(cycleStart, cycleEnd)
	if err != nil {
		return nil, err
	}

	allocations, err := s.repo.ListByUserAndCycle(ctx, userID, cs, ce)
	if err != nil {
		return nil, err
	}
	for i := range allocations {
		formatAllocation(&allocations[i])
	}

	totalAllocated, err := s.repo.GetTotalAllocated(ctx, userID, cs, ce, nil)
	if err != nil {
		return nil, err
	}

	totalIncome, err := s.repo.GetCycleIncome(ctx, userID, cs, ce)
	if err != nil {
		return nil, err
	}

	totalAccumulated, totalUsed, err := s.repo.GetSummaryPoolTotals(ctx, userID, ce)
	if err != nil {
		return nil, err
	}
	totalAvailablePool := totalAccumulated - totalUsed

	remainingIncome := totalIncome - totalAllocated
	budgetBuyingPower := remainingIncome
	if budgetBuyingPower < 0 {
		budgetBuyingPower = 0
	}

	return &AllocationSummary{
		Allocations:                 allocations,
		TotalAllocated:              totalAllocated,
		FormattedTotalAllocated:     money.FormatIDR(totalAllocated),
		TotalIncome:                 totalIncome,
		FormattedTotalIncome:        money.FormatIDR(totalIncome),
		RemainingIncome:             remainingIncome,
		FormattedRemainingIncome:    money.FormatIDR(remainingIncome),
		BudgetBuyingPower:           budgetBuyingPower,
		FormattedBudgetBuyingPower:  money.FormatIDR(budgetBuyingPower),
		TotalAccumulated:            totalAccumulated,
		FormattedTotalAccumulated:   money.FormatIDR(totalAccumulated),
		TotalUsed:                   totalUsed,
		FormattedTotalUsed:          money.FormatIDR(totalUsed),
		TotalAvailablePool:          totalAvailablePool,
		FormattedTotalAvailablePool: money.FormatIDR(totalAvailablePool),
	}, nil
}

func (s *DefaultService) ListPools(ctx context.Context, userID uuid.UUID) ([]AllocationPool, error) {
	pools, err := s.repo.ListPools(ctx, userID)
	if err != nil {
		return nil, err
	}
	for i := range pools {
		formatPool(&pools[i])
	}
	return pools, nil
}

func (s *DefaultService) GetAllocation(ctx context.Context, userID, id uuid.UUID) (*Allocation, error) {
	a, err := s.repo.GetByID(ctx, userID, id)
	if err != nil {
		return nil, err
	}
	if err := s.enrichAllocationPool(ctx, userID, a); err != nil {
		return nil, err
	}
	return a, nil
}

func (s *DefaultService) UpdateAllocation(ctx context.Context, userID, id uuid.UUID, input UpdateAllocationInput) (*Allocation, error) {
	if input.AllocatedAmount < 0 {
		return nil, ErrInvalidAllocatedAmount
	}

	// Get existing allocation to find cycle dates
	existing, err := s.repo.GetByID(ctx, userID, id)
	if err != nil {
		return nil, err
	}

	// Validate new total won't exceed income (exclude current allocation from sum)
	totalIncome, err := s.repo.GetCycleIncome(ctx, userID, existing.CycleStart, existing.CycleEnd)
	if err != nil {
		return nil, err
	}

	otherAllocated, err := s.repo.GetTotalAllocated(ctx, userID, existing.CycleStart, existing.CycleEnd, &id)
	if err != nil {
		return nil, err
	}

	if otherAllocated+input.AllocatedAmount.Int64() > totalIncome {
		return nil, ErrExceedsAvailableIncome
	}

	// Validate that reducing this allocation does not leave cumulative balance below already-used amount
	if input.AllocatedAmount.Int64() < existing.AllocatedAmount {
		allAccumulated, allUsed, err := s.repo.GetCategoryPoolTotals(ctx, userID, existing.CategoryID, "")
		if err != nil {
			return nil, err
		}
		if allAccumulated-existing.AllocatedAmount+input.AllocatedAmount.Int64() < allUsed {
			return nil, ErrAllocationInsufficientForUsed
		}
	}

	updated, err := s.repo.Update(ctx, userID, id, input.AllocatedAmount.Int64())
	if err != nil {
		return nil, err
	}
	if err := s.enrichAllocationPool(ctx, userID, updated); err != nil {
		return nil, err
	}
	return updated, nil
}

func (s *DefaultService) DeleteAllocation(ctx context.Context, userID, id uuid.UUID) error {
	existing, err := s.repo.GetByID(ctx, userID, id)
	if err != nil {
		return err
	}

	allAccumulated, allUsed, err := s.repo.GetCategoryPoolTotals(ctx, userID, existing.CategoryID, "")
	if err != nil {
		return err
	}
	if allUsed > 0 && allAccumulated-existing.AllocatedAmount < allUsed {
		return ErrAllocationInsufficientForUsed
	}

	return s.repo.SoftDelete(ctx, userID, id)
}

// validateCycleDates parses and validates cycle date strings.
func validateCycleDates(startStr, endStr string) (string, string, error) {
	start, err := time.Parse("2006-01-02", startStr)
	if err != nil {
		return "", "", ErrInvalidCycleDates
	}
	end, err := time.Parse("2006-01-02", endStr)
	if err != nil {
		return "", "", ErrInvalidCycleDates
	}

	if !start.Before(end) {
		return "", "", ErrInvalidCycleDates
	}

	return start.Format("2006-01-02"), end.Format("2006-01-02"), nil
}
