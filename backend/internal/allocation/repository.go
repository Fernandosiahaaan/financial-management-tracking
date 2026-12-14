package allocation

import (
	"context"
	"errors"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Repository defines data access methods for allocations.
type Repository interface {
	Create(ctx context.Context, a Allocation) (*Allocation, error)
	ListByUserAndCycle(ctx context.Context, userID uuid.UUID, cycleStart, cycleEnd string) ([]Allocation, error)
	GetByID(ctx context.Context, userID, id uuid.UUID) (*Allocation, error)
	Update(ctx context.Context, userID, id uuid.UUID, allocatedAmount int64) (*Allocation, error)
	SoftDelete(ctx context.Context, userID, id uuid.UUID) error
	GetTotalAllocated(ctx context.Context, userID uuid.UUID, cycleStart, cycleEnd string, excludeID *uuid.UUID) (int64, error)
	GetCycleIncome(ctx context.Context, userID uuid.UUID, cycleStart, cycleEnd string) (int64, error)
	CategoryBelongsToUser(ctx context.Context, userID, categoryID uuid.UUID) (bool, error)
	GetCategoryPoolTotals(ctx context.Context, userID, categoryID uuid.UUID, upToDate string) (accumulated int64, used int64, err error)
	GetSummaryPoolTotals(ctx context.Context, userID uuid.UUID, upToDate string) (accumulated int64, used int64, err error)
	ListPools(ctx context.Context, userID uuid.UUID) ([]AllocationPool, error)
}

// PostgresRepository implements Repository using pgxpool.
type PostgresRepository struct {
	pool *pgxpool.Pool
}

// NewRepository creates a new PostgresRepository for allocations.
func NewRepository(pool *pgxpool.Pool) *PostgresRepository {
	return &PostgresRepository{pool: pool}
}

// Create inserts a new allocation scoped to the user.
func (r *PostgresRepository) Create(ctx context.Context, a Allocation) (*Allocation, error) {
	query := `
		INSERT INTO allocations (user_id, category_id, cycle_start, cycle_end, allocated_amount)
		VALUES ($1, $2, $3, $4, $5)
		RETURNING id, user_id, category_id, cycle_start::text, cycle_end::text, allocated_amount, created_at, updated_at, deleted_at;
	`

	var created Allocation
	err := r.pool.QueryRow(ctx, query,
		a.UserID,
		a.CategoryID,
		a.CycleStart,
		a.CycleEnd,
		a.AllocatedAmount,
	).Scan(
		&created.ID,
		&created.UserID,
		&created.CategoryID,
		&created.CycleStart,
		&created.CycleEnd,
		&created.AllocatedAmount,
		&created.CreatedAt,
		&created.UpdatedAt,
		&created.DeletedAt,
	)
	if err != nil {
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "23505" {
			return nil, ErrAllocationAlreadyExists
		}
		if errors.As(err, &pgErr) && pgErr.Code == "23503" {
			return nil, ErrCategoryNotFound
		}
		return nil, fmt.Errorf("create allocation: %w", err)
	}

	return &created, nil
}

// ListByUserAndCycle returns active allocations for the given cycle as well as carried-over
// cumulative allocations with remaining available balance or activity in this cycle.
func (r *PostgresRepository) ListByUserAndCycle(ctx context.Context, userID uuid.UUID, cycleStart, cycleEnd string) ([]Allocation, error) {
	query := `
		WITH cycle_allocs AS (
			SELECT id, category_id, cycle_start::text AS cycle_start, cycle_end::text AS cycle_end,
			       allocated_amount, created_at, updated_at
			FROM allocations
			WHERE user_id = $1
			  AND cycle_start = $2
			  AND cycle_end = $3
			  AND deleted_at IS NULL
		),
		cum_allocs AS (
			SELECT category_id,
			       COALESCE(SUM(allocated_amount), 0) AS accumulated_amount,
			       MIN(created_at) AS first_created_at,
			       MAX(updated_at) AS last_updated_at
			FROM allocations
			WHERE user_id = $1
			  AND cycle_start <= $3
			  AND deleted_at IS NULL
			GROUP BY category_id
		),
		cum_used AS (
			SELECT allocation_category_id AS category_id,
			       COALESCE(SUM(amount), 0) AS used_amount
			FROM transactions
			WHERE user_id = $1
			  AND type = 'EXPENSE'
			  AND allocation_category_id IS NOT NULL
			  AND transaction_date <= $3
			  AND deleted_at IS NULL
			GROUP BY allocation_category_id
		)
		SELECT
			ca.id,
			$1::uuid AS user_id,
			c.id AS category_id,
			COALESCE(ca.cycle_start, $2::text) AS cycle_start,
			COALESCE(ca.cycle_end, $3::text) AS cycle_end,
			COALESCE(ca.allocated_amount, 0) AS allocated_amount,
			COALESCE(cum.accumulated_amount, 0) AS accumulated_amount,
			COALESCE(used.used_amount, 0) AS used_amount,
			(COALESCE(cum.accumulated_amount, 0) - COALESCE(used.used_amount, 0)) AS available_balance,
			(ca.id IS NOT NULL) AS has_current_cycle_allocation,
			COALESCE(ca.created_at, cum.first_created_at) AS created_at,
			COALESCE(ca.updated_at, cum.last_updated_at) AS updated_at,
			c.name AS category_name,
			c.icon AS category_icon,
			c.color AS category_color
		FROM cum_allocs cum
		JOIN categories c ON c.id = cum.category_id AND c.deleted_at IS NULL
		LEFT JOIN cycle_allocs ca ON ca.category_id = cum.category_id
		LEFT JOIN cum_used used ON used.category_id = cum.category_id
		WHERE ca.id IS NOT NULL
		   OR (COALESCE(cum.accumulated_amount, 0) - COALESCE(used.used_amount, 0)) > 0
		   OR EXISTS (
			   SELECT 1
			   FROM transactions t
			   WHERE t.user_id = $1
			     AND t.allocation_category_id = cum.category_id
			     AND t.type = 'EXPENSE'
			     AND t.transaction_date >= $2
			     AND t.transaction_date <= $3
			     AND t.deleted_at IS NULL
		   )
		ORDER BY c.name ASC;
	`

	rows, err := r.pool.Query(ctx, query, userID, cycleStart, cycleEnd)
	if err != nil {
		return nil, fmt.Errorf("list allocations: %w", err)
	}
	defer rows.Close()

	var allocations []Allocation
	for rows.Next() {
		var a Allocation
		var currentID *uuid.UUID
		err := rows.Scan(
			&currentID, &a.UserID, &a.CategoryID,
			&a.CycleStart, &a.CycleEnd, &a.AllocatedAmount,
			&a.AccumulatedAmount, &a.UsedAmount, &a.AvailableBalance,
			&a.HasCurrentCycleAllocation,
			&a.CreatedAt, &a.UpdatedAt,
			&a.CategoryName, &a.CategoryIcon, &a.CategoryColor,
		)
		if err != nil {
			return nil, fmt.Errorf("scan allocation: %w", err)
		}
		if currentID != nil {
			a.ID = *currentID
		}
		allocations = append(allocations, a)
	}

	if allocations == nil {
		allocations = []Allocation{}
	}

	return allocations, nil
}

// GetByID finds an active allocation by its ID and UserID.
func (r *PostgresRepository) GetByID(ctx context.Context, userID, id uuid.UUID) (*Allocation, error) {
	query := `
		SELECT a.id, a.user_id, a.category_id, a.cycle_start::text, a.cycle_end::text, a.allocated_amount,
		       a.created_at, a.updated_at, a.deleted_at,
		       c.name AS category_name, c.icon AS category_icon, c.color AS category_color
		FROM allocations a
		JOIN categories c ON c.id = a.category_id AND c.deleted_at IS NULL
		WHERE a.id = $1 AND a.user_id = $2 AND a.deleted_at IS NULL;
	`

	var a Allocation
	err := r.pool.QueryRow(ctx, query, id, userID).Scan(
		&a.ID, &a.UserID, &a.CategoryID,
		&a.CycleStart, &a.CycleEnd, &a.AllocatedAmount,
		&a.CreatedAt, &a.UpdatedAt, &a.DeletedAt,
		&a.CategoryName, &a.CategoryIcon, &a.CategoryColor,
	)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrAllocationNotFound
		}
		return nil, fmt.Errorf("get allocation by id: %w", err)
	}

	return &a, nil
}

// Update modifies the allocated amount of an existing allocation.
func (r *PostgresRepository) Update(ctx context.Context, userID, id uuid.UUID, allocatedAmount int64) (*Allocation, error) {
	query := `
		UPDATE allocations
		SET allocated_amount = $3, updated_at = NOW()
		WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL
		RETURNING id, user_id, category_id, cycle_start::text, cycle_end::text, allocated_amount, created_at, updated_at, deleted_at;
	`

	var a Allocation
	err := r.pool.QueryRow(ctx, query, id, userID, allocatedAmount).Scan(
		&a.ID, &a.UserID, &a.CategoryID,
		&a.CycleStart, &a.CycleEnd, &a.AllocatedAmount,
		&a.CreatedAt, &a.UpdatedAt, &a.DeletedAt,
	)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrAllocationNotFound
		}
		return nil, fmt.Errorf("update allocation: %w", err)
	}

	return &a, nil
}

// SoftDelete sets deleted_at on an allocation.
func (r *PostgresRepository) SoftDelete(ctx context.Context, userID, id uuid.UUID) error {
	query := `
		UPDATE allocations
		SET deleted_at = NOW(), updated_at = NOW()
		WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL;
	`

	tag, err := r.pool.Exec(ctx, query, id, userID)
	if err != nil {
		return fmt.Errorf("soft delete allocation: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return ErrAllocationNotFound
	}

	return nil
}

// GetTotalAllocated calculates the sum of all active allocations for a cycle, optionally excluding one allocation.
func (r *PostgresRepository) GetTotalAllocated(ctx context.Context, userID uuid.UUID, cycleStart, cycleEnd string, excludeID *uuid.UUID) (int64, error) {
	var query string
	var args []interface{}

	if excludeID != nil {
		query = `
			SELECT COALESCE(SUM(allocated_amount), 0)
			FROM allocations
			WHERE user_id = $1
			  AND cycle_start = $2
			  AND cycle_end = $3
			  AND id != $4
			  AND deleted_at IS NULL;
		`
		args = []interface{}{userID, cycleStart, cycleEnd, *excludeID}
	} else {
		query = `
			SELECT COALESCE(SUM(allocated_amount), 0)
			FROM allocations
			WHERE user_id = $1
			  AND cycle_start = $2
			  AND cycle_end = $3
			  AND deleted_at IS NULL;
		`
		args = []interface{}{userID, cycleStart, cycleEnd}
	}

	var total int64
	err := r.pool.QueryRow(ctx, query, args...).Scan(&total)
	if err != nil {
		return 0, fmt.Errorf("get total allocated: %w", err)
	}

	return total, nil
}

// GetCycleIncome calculates total INCOME transactions within the cycle.
func (r *PostgresRepository) GetCycleIncome(ctx context.Context, userID uuid.UUID, cycleStart, cycleEnd string) (int64, error) {
	query := `
		SELECT COALESCE(SUM(amount), 0)
		FROM transactions
		WHERE user_id = $1
		  AND type = 'INCOME'
		  AND transaction_date >= $2
		  AND transaction_date <= $3
		  AND deleted_at IS NULL;
	`

	var total int64
	err := r.pool.QueryRow(ctx, query, userID, cycleStart, cycleEnd).Scan(&total)
	if err != nil {
		return 0, fmt.Errorf("get cycle income: %w", err)
	}

	return total, nil
}

// CategoryBelongsToUser checks if a category exists and belongs to the given user.
func (r *PostgresRepository) CategoryBelongsToUser(ctx context.Context, userID, categoryID uuid.UUID) (bool, error) {
	query := `
		SELECT EXISTS(
			SELECT 1 FROM categories
			WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL
		);
	`

	var exists bool
	err := r.pool.QueryRow(ctx, query, categoryID, userID).Scan(&exists)
	if err != nil {
		return false, fmt.Errorf("check category ownership: %w", err)
	}

	return exists, nil
}

// GetCategoryPoolTotals returns cumulative allocated and used amounts for a category.
// When upToDate is non-empty, only allocations starting <= upToDate and transactions dated <= upToDate are counted.
func (r *PostgresRepository) GetCategoryPoolTotals(ctx context.Context, userID, categoryID uuid.UUID, upToDate string) (int64, int64, error) {
	var allocQuery, usedQuery string
	var allocArgs, usedArgs []interface{}

	if upToDate != "" {
		allocQuery = `
			SELECT COALESCE(SUM(allocated_amount), 0)
			FROM allocations
			WHERE user_id = $1 AND category_id = $2 AND cycle_start <= $3 AND deleted_at IS NULL;
		`
		allocArgs = []interface{}{userID, categoryID, upToDate}

		usedQuery = `
			SELECT COALESCE(SUM(amount), 0)
			FROM transactions
			WHERE user_id = $1 AND allocation_category_id = $2 AND type = 'EXPENSE' AND transaction_date <= $3 AND deleted_at IS NULL;
		`
		usedArgs = []interface{}{userID, categoryID, upToDate}
	} else {
		allocQuery = `
			SELECT COALESCE(SUM(allocated_amount), 0)
			FROM allocations
			WHERE user_id = $1 AND category_id = $2 AND deleted_at IS NULL;
		`
		allocArgs = []interface{}{userID, categoryID}

		usedQuery = `
			SELECT COALESCE(SUM(amount), 0)
			FROM transactions
			WHERE user_id = $1 AND allocation_category_id = $2 AND type = 'EXPENSE' AND deleted_at IS NULL;
		`
		usedArgs = []interface{}{userID, categoryID}
	}

	var accumulated, used int64
	if err := r.pool.QueryRow(ctx, allocQuery, allocArgs...).Scan(&accumulated); err != nil {
		return 0, 0, fmt.Errorf("get category accumulated allocations: %w", err)
	}
	if err := r.pool.QueryRow(ctx, usedQuery, usedArgs...).Scan(&used); err != nil {
		return 0, 0, fmt.Errorf("get category used allocations: %w", err)
	}

	return accumulated, used, nil
}

// GetSummaryPoolTotals returns total cumulative allocated and used amounts across all categories up to upToDate.
func (r *PostgresRepository) GetSummaryPoolTotals(ctx context.Context, userID uuid.UUID, upToDate string) (int64, int64, error) {
	allocQuery := `
		SELECT COALESCE(SUM(allocated_amount), 0)
		FROM allocations
		WHERE user_id = $1 AND cycle_start <= $2 AND deleted_at IS NULL;
	`
	usedQuery := `
		SELECT COALESCE(SUM(amount), 0)
		FROM transactions
		WHERE user_id = $1 AND allocation_category_id IS NOT NULL AND type = 'EXPENSE' AND transaction_date <= $2 AND deleted_at IS NULL;
	`

	var accumulated, used int64
	if err := r.pool.QueryRow(ctx, allocQuery, userID, upToDate).Scan(&accumulated); err != nil {
		return 0, 0, fmt.Errorf("get summary accumulated allocations: %w", err)
	}
	if err := r.pool.QueryRow(ctx, usedQuery, userID, upToDate).Scan(&used); err != nil {
		return 0, 0, fmt.Errorf("get summary used allocations: %w", err)
	}

	return accumulated, used, nil
}

// ListPools returns all allocation category pools across all cycles with their live available balance.
func (r *PostgresRepository) ListPools(ctx context.Context, userID uuid.UUID) ([]AllocationPool, error) {
	query := `
		WITH cum_allocs AS (
			SELECT category_id, COALESCE(SUM(allocated_amount), 0) AS accumulated_amount
			FROM allocations
			WHERE user_id = $1 AND deleted_at IS NULL
			GROUP BY category_id
		),
		cum_used AS (
			SELECT allocation_category_id AS category_id, COALESCE(SUM(amount), 0) AS used_amount
			FROM transactions
			WHERE user_id = $1
			  AND type = 'EXPENSE'
			  AND allocation_category_id IS NOT NULL
			  AND deleted_at IS NULL
			GROUP BY allocation_category_id
		)
		SELECT
			c.id AS category_id,
			c.name AS category_name,
			COALESCE(c.icon, '') AS category_icon,
			COALESCE(c.color, '') AS category_color,
			cum.accumulated_amount,
			COALESCE(u.used_amount, 0) AS used_amount,
			(cum.accumulated_amount - COALESCE(u.used_amount, 0)) AS available_balance
		FROM cum_allocs cum
		JOIN categories c ON c.id = cum.category_id AND c.deleted_at IS NULL
		LEFT JOIN cum_used u ON u.category_id = cum.category_id
		WHERE cum.accumulated_amount > 0
		ORDER BY c.name ASC;
	`

	rows, err := r.pool.Query(ctx, query, userID)
	if err != nil {
		return nil, fmt.Errorf("list allocation pools: %w", err)
	}
	defer rows.Close()

	var pools []AllocationPool
	for rows.Next() {
		var p AllocationPool
		if err := rows.Scan(
			&p.CategoryID,
			&p.CategoryName,
			&p.CategoryIcon,
			&p.CategoryColor,
			&p.AccumulatedAmount,
			&p.UsedAmount,
			&p.AvailableBalance,
		); err != nil {
			return nil, fmt.Errorf("scan allocation pool: %w", err)
		}
		pools = append(pools, p)
	}

	if pools == nil {
		pools = []AllocationPool{}
	}

	return pools, nil
}
