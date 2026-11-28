#IntradayTradeStockAnalyser/backend/repositories/replay_repository.py

from sqlalchemy import text
from sqlalchemy.orm import Session


class ExecutedTradeNotFoundError(Exception):
    pass


class MultipleExecutedTradesError(Exception):
    def __init__(self, trade_ids: list[int]):
        self.trade_ids = trade_ids
        super().__init__("Multiple executed TradeJournal trades found")


class ExecutionHistoryReadError(Exception):
    """Journal execution rows could not be read; legacy summary remains valid."""
    pass


class ReplayRepository:

    @staticmethod
    def list_executed_trades(db: Session, trade_date: str, stock: str):
        symbol = stock.strip().upper().removeprefix("NSE:")
        rows = db.execute(text("""
            SELECT p.id AS plan_id, t.id AS trade_id, p.position_type AS direction,
                   t.timestamp AS entry_timestamp, t.exit_timestamp, t.entry_price,
                   t.exit_price, t.pnl_amount, t.trade_result
            FROM trade_plan p JOIN trade_log t ON p.trade_id = t.id
            WHERE p.plan_date = :trade_date AND p.symbol = :stock
              AND p.plan_status = 'EXECUTED'
            ORDER BY t.timestamp, t.id
        """), {"trade_date": trade_date, "stock": symbol}).mappings().all()
        def val(value):
            if hasattr(value, "value"): return value.value
            if hasattr(value, "isoformat"): return value.isoformat()
            if value is not None and not isinstance(value, (str, int, float)): return float(value)
            return value
        return [{**{key: val(value) for key, value in row.items()},
                 "position_status": "COMPLETED" if row["exit_timestamp"] else "OPEN"} for row in rows]

    @staticmethod
    def get_execution_history(db: Session, trade_id: int):
        """Read Phase-1 Journal events without changing the legacy trade selector."""
        try:
            rows = db.execute(text("""
                SELECT sequence, event_type, side, quantity, price,
                       execution_timestamp, reason, note
                FROM trade_execution
                WHERE trade_id = :trade_id
                ORDER BY execution_timestamp ASC, sequence ASC
            """), {"trade_id": trade_id}).mappings().all()
        except Exception as error:
            raise ExecutionHistoryReadError(str(error)) from error

        def value(row, key):
            item = row[key]
            return item.value if hasattr(item, "value") else item

        return [{
            "sequence": int(row["sequence"]), "event_type": value(row, "event_type"),
            "side": value(row, "side"), "quantity": int(row["quantity"]),
            "price": float(row["price"]),
            "execution_timestamp": row["execution_timestamp"].isoformat(),
            "reason": row["reason"], "note": row["note"],
        } for row in rows]

    @staticmethod
    def get_executed_trade(
        db: Session,
        trade_date: str,
        stock: str,
        trade_id: int | None = None,
    ):
        normalized_symbol = stock.strip().upper().removeprefix("NSE:")

        query = text("""
            SELECT
                trade_plan.id AS trade_plan_id,
                trade_plan.trade_id AS trade_id,
                trade_log.timestamp AS entry_timestamp,
                trade_log.symbol AS symbol,
                trade_log.order_id AS order_id,
                trade_log.side AS side,
                trade_log.quantity AS quantity,
                trade_log.price AS price,
                trade_log.status AS status,
                trade_log.entry_price AS entry_price,
                trade_log.exit_price AS exit_price,
                trade_log.exit_timestamp AS exit_timestamp,
                trade_log.pnl_amount AS pnl_amount,
                trade_log.pnl_pct AS pnl_pct,
                trade_log.trade_result AS trade_result,
                trade_log.exit_reason AS exit_reason
                ,trade_log.is_phase1_position AS is_phase1_position
                ,trade_log.open_quantity AS journal_open_quantity
                ,trade_log.remaining_avg_entry_price AS journal_remaining_avg_entry_price
                ,trade_log.realized_gross_pnl AS journal_realized_gross_pnl
            FROM trade_plan
            INNER JOIN trade_log
                ON trade_plan.trade_id = trade_log.id
            WHERE trade_plan.plan_date = :trade_date
              AND trade_plan.symbol = :stock
              AND trade_plan.plan_status = 'EXECUTED'
              AND trade_plan.trade_id IS NOT NULL
              AND (:trade_id IS NULL OR trade_plan.trade_id = :trade_id)
        """)

        rows = db.execute(
            query,
            {"trade_date": trade_date, "stock": normalized_symbol, "trade_id": trade_id},
        ).mappings().all()

        if not rows:
            raise ExecutedTradeNotFoundError()

        if len(rows) > 1:
            raise MultipleExecutedTradesError(
                [int(row["trade_id"]) for row in rows]
            )

        row = rows[0]

        def as_float(value):
            return float(value) if value is not None else None

        def as_timestamp(value):
            return value.isoformat() if value is not None else None

        return {
            "trade_plan_id": int(row["trade_plan_id"]),
            "trade_id": int(row["trade_id"]),
            "symbol": row["symbol"],
            "side": row["side"].value if hasattr(row["side"], "value") else row["side"],
            "entry_price": as_float(row["entry_price"]),
            "entry_timestamp": as_timestamp(row["entry_timestamp"]),
            "exit_price": as_float(row["exit_price"]),
            "exit_timestamp": as_timestamp(row["exit_timestamp"]),
            "quantity": int(row["quantity"]),
            "status": row["status"].value if hasattr(row["status"], "value") else row["status"],
            "pnl_amount": as_float(row["pnl_amount"]),
            "pnl_pct": as_float(row["pnl_pct"]),
            "trade_result": row["trade_result"].value if hasattr(row["trade_result"], "value") else row["trade_result"],
            "exit_reason": row["exit_reason"],
            "order_id": row["order_id"],
            "execution_source": "TRADE_JOURNAL",
            # Phase 1 only persists the current aggregate on trade_log, not a
            # snapshot for every execution.  Replay exposes it explicitly so
            # consumers never mistake a derived per-event value for Journal data.
            "journal_position_snapshot": {
                "available": bool(row.get("is_phase1_position")),
                "open_quantity": int(row["journal_open_quantity"]) if row.get("journal_open_quantity") is not None else None,
                "weighted_average": as_float(row.get("journal_remaining_avg_entry_price")),
                "realized_gross_pnl": as_float(row.get("journal_realized_gross_pnl")),
            },
        }

    @staticmethod
    def get_trade_metadata(
        db: Session,
        trade_plan_id: int,
    ):

        query = text("""

            SELECT
                strategy,
                position_type,
                trade_mode,
                setup_description,
                planned_entry_price,
                planned_stop_price,
                planned_target_price,
                plan_status

            FROM trade_plan

            WHERE id = :trade_plan_id

        """)

        result = db.execute(
            query,
            {
                "trade_plan_id": trade_plan_id,
            }
        )

        row = result.fetchone()

        if not row:
            return {}

        return {

            "strategy": row[0],

            "position_type": row[1],

            "trade_mode": row[2],

            "setup_description": row[3],

            "planned_entry_price": float(row[4]),

            "planned_stop_price": float(row[5]),

            "planned_target_price": float(row[6]),

            "plan_status": row[7]

        }

    @staticmethod
    def get_market_context(
        db: Session,
        trade_date: str
    ):

        query = text("""

            SELECT
                preopen_price,
                gap_pct,
                gap_class,
                prior_range_size,
                prior_day_overlap,
                prior_structure_state,
                final_market_context,
                final_reason

            FROM step1_market_context

            WHERE trade_date = :trade_date

            LIMIT 1

        """)

        result = db.execute(
            query,
            {
                "trade_date": trade_date
            }
        )

        row = result.fetchone()

        if not row:
            return {}

        return {

            "preopen_price": (
                float(row[0])
                if row[0] is not None
                else None
            ),

            "gap_pct": (
                float(row[1])
                if row[1] is not None
                else None
            ),

            "gap_class": row[2],

            "prior_range_size": row[3],

            "prior_day_overlap": row[4],

            "prior_structure_state": row[5],

            "final_market_context": row[6],

            "final_reason": row[7]

        }

    @staticmethod
    def get_market_behavior(
        db: Session,
        trade_date: str
    ):

        query = text("""

            SELECT
                index_open_behavior,
                early_volatility,
                market_participation,
                trade_allowed

            FROM step2_market_behavior

            WHERE trade_date = :trade_date

            LIMIT 1

        """)

        result = db.execute(
            query,
            {
                "trade_date": trade_date
            }
        )

        row = result.fetchone()

        if not row:
            return {}

        return {

            "index_open_behavior": row[0],

            "early_volatility": row[1],

            "market_participation": row[2],

            "trade_allowed": bool(row[3])

        }

    @staticmethod
    def get_market_open_behavior(
        db: Session,
        trade_date: str
    ):

        query = text("""

            SELECT
                ir_high,
                ir_low,
                ir_range,
                ir_ratio,
                volatility_state,
                vwap_cross_count,
                vwap_state,
                range_hold_status,
                trade_permission,
                reason

            FROM step2_market_open_behavior

            WHERE trade_date = :trade_date

            LIMIT 1

        """)

        result = db.execute(
            query,
            {
                "trade_date": trade_date
            }
        )

        row = result.fetchone()

        if not row:
            return {}

        return {

            "ir_high": (
                float(row[0])
                if row[0] is not None
                else None
            ),

            "ir_low": (
                float(row[1])
                if row[1] is not None
                else None
            ),

            "ir_range": (
                float(row[2])
                if row[2] is not None
                else None
            ),

            "ir_ratio": (
                float(row[3])
                if row[3] is not None
                else None
            ),

            "volatility_state": row[4],

            "vwap_cross_count": row[5],

            "vwap_state": row[6],

            "range_hold_status": row[7],

            "trade_permission": row[8],

            "reason": row[9]

        }

    @staticmethod
    def get_execution_control(
        db: Session,
        trade_date: str
    ):

        query = text("""

            SELECT
                market_context,
                trade_permission,
                allowed_strategies,
                max_trades_allowed,
                execution_allowed

            FROM step3_execution_control

            WHERE trade_date = :trade_date

            LIMIT 1

        """)

        result = db.execute(
            query,
            {
                "trade_date": trade_date
            }
        )

        row = result.fetchone()

        if not row:
            return {}

        return {

            "market_context": row[0],

            "trade_permission": row[1],

            "allowed_strategies": (
                row[2].split(",")
                if row[2]
                else []
            ),

            "max_trades_allowed": row[3],

            "execution_allowed": bool(row[4])

        }

    @staticmethod
    def get_stock_selection_context(
        db: Session,
        trade_date: str,
        stock: str
    ):

        query = text("""

            SELECT
                direction,
                strategy_used,
                rs_value,
                gap_high,
                gap_low,
                intraday_high,
                intraday_low,
                last_higher_low,
                yesterday_close,
                vwap_value,
                structure_valid,
                reason,
                tradable,
                rejection_tag

            FROM step3_stock_selection

            WHERE trade_date = :trade_date

            AND symbol = :stock

            LIMIT 1

        """)

        result = db.execute(
            query,
            {
                "trade_date": trade_date,
                "stock": stock
            }
        )

        row = result.fetchone()

        if not row:
            return {}

        return {

            "direction": row[0],

            "strategy_used": row[1],

            "rs_value": (
                float(row[2])
                if row[2] is not None
                else None
            ),

            "gap_high": (
                float(row[3])
                if row[3] is not None
                else None
            ),

            "gap_low": (
                float(row[4])
                if row[4] is not None
                else None
            ),

            "intraday_high": (
                float(row[5])
                if row[5] is not None
                else None
            ),

            "intraday_low": (
                float(row[6])
                if row[6] is not None
                else None
            ),

            "last_higher_low": (
                float(row[7])
                if row[7] is not None
                else None
            ),

            "yesterday_close": (
                float(row[8])
                if row[8] is not None
                else None
            ),

            "vwap_value": (
                float(row[9])
                if row[9] is not None
                else None
            ),

            "structure_valid": bool(row[10]),

            "reason": row[11],

            "tradable": bool(row[12]),

            "rejection_tag": row[13]

        }

    @staticmethod
    def get_trade_construction(
        db: Session,
        trade_date: str,
        stock: str
    ):

        query = text("""

            SELECT
                strategy_used,
                direction,
                structure_valid,
                entry_price,
                stop_loss,
                risk_per_share,
                quantity,
                target_price,
                trade_status,
                block_reason

            FROM step4_trade_construction

            WHERE trade_date = :trade_date

            AND symbol = :stock

            LIMIT 1

        """)

        result = db.execute(
            query,
            {
                "trade_date": trade_date,
                "stock": stock
            }
        )

        row = result.fetchone()

        if not row:
            return {}

        return {

            "strategy_used": row[0],

            "direction": row[1],

            "structure_valid": bool(row[2]),

            "entry_price": (
                float(row[3])
                if row[3] is not None
                else None
            ),

            "stop_loss": (
                float(row[4])
                if row[4] is not None
                else None
            ),

            "risk_per_share": (
                float(row[5])
                if row[5] is not None
                else None
            ),

            "quantity": row[6],

            "target_price": (
                float(row[7])
                if row[7] is not None
                else None
            ),

            "trade_status": row[8],

            "block_reason": row[9]

        }
