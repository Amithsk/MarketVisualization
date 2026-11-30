import logging
from datetime import datetime, timedelta
from unittest.mock import patch

import pytest
from sqlalchemy import create_engine, event, text
from sqlalchemy.orm import sessionmaker

from backend.repositories.replay_coach_repository import ReplayCoachRepository
from backend.services.replay_coach_service import (
    ReplayCoachInProgressError, ReplayCoachLifecycle, ReplayCoachPersistenceConflictError,
    ReplayCoachService,
)
from backend.services.replay_coach_openai_service import ReplayCoachOpenAIService


@pytest.fixture
def database():
    engine = create_engine("sqlite:///:memory:")

    @event.listens_for(engine, "before_cursor_execute", retval=True)
    def adapt_json(conn, cursor, statement, parameters, context, executemany):
        return statement.replace("CAST(? AS JSON)", "?"), parameters

    with engine.begin() as conn:
        conn.execute(text("""CREATE TABLE replay_coach_analysis (
            id INTEGER PRIMARY KEY, coach_session_id TEXT, trade_id INTEGER, trade_date TEXT,
            symbol TEXT, normalized_symbol TEXT, context_version TEXT, evidence_hash TEXT,
            evidence_json TEXT, prompt_version TEXT, schema_version TEXT, coach_schema_version TEXT,
            model TEXT, requested_model TEXT, status TEXT, updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            safe_error_code TEXT, failure_reason TEXT, analysis_json TEXT)"""))
        conn.execute(text("""CREATE UNIQUE INDEX old_identity ON replay_coach_analysis
            (trade_date, normalized_symbol, context_version, evidence_hash, prompt_version,
             coach_schema_version, requested_model)"""))
    yield sessionmaker(bind=engine)
    engine.dispose()


def make_context():
    return {"trade_date": "2026-11-26", "context_version": "fixture",
            "stock": {"symbol": "BHARTIARTL"}, "executed_trade": {"trade_id": 219}}


def seed(db, identity, trade_id, status="PROCESSING", updated_at=None, analysis_json=None):
    db.execute(text("""INSERT INTO replay_coach_analysis
        (id, trade_id, trade_date, normalized_symbol, context_version, evidence_hash,
         prompt_version, coach_schema_version, requested_model, status, updated_at, analysis_json)
        VALUES (1, :trade_id, :trade_date, :normalized_symbol, :context_version, :evidence_hash,
         :prompt_version, :coach_schema_version, :requested_model, :status, :updated_at, :analysis_json)"""),
        {**identity, "trade_id": trade_id, "status": status,
         "updated_at": updated_at or datetime.utcnow(), "analysis_json": analysis_json})
    db.commit()


def test_other_trade_index_collision_is_persistence_conflict(database, caplog):
    context = make_context()
    with database() as db:
        seed(db, ReplayCoachService.identity(context), 218)
        lifecycle = ReplayCoachLifecycle(request_id="collision")
        with patch.object(ReplayCoachOpenAIService, "analyze") as provider, caplog.at_level(logging.INFO):
            with pytest.raises(ReplayCoachPersistenceConflictError) as error:
                ReplayCoachService.start(context, db, lifecycle=lifecycle, request_id="collision")
        assert error.value.code == "REPLAY_COACH_PERSISTENCE_CONFLICT"
        assert error.value.status_code == 500
        assert lifecycle.analysis_id is None
        assert "PROCESSING_NOT_STALE" not in caplog.text
        provider.assert_not_called()


def test_exact_processing_is_in_progress_and_logs_id(database, caplog):
    context = make_context()
    with database() as db:
        seed(db, ReplayCoachService.identity(context), 219)
        lifecycle = ReplayCoachLifecycle(request_id="concurrent")
        with patch.object(ReplayCoachOpenAIService, "analyze") as provider, caplog.at_level(logging.INFO):
            with pytest.raises(ReplayCoachInProgressError) as error:
                ReplayCoachService.start(context, db, lifecycle=lifecycle, request_id="concurrent")
        assert error.value.status_code == 409
        assert lifecycle.analysis_id == 1
        assert "analysis_id=1 action=SUPPRESS_CONCURRENT reason=PROCESSING_NOT_STALE" in caplog.text
        provider.assert_not_called()


def test_stale_processing_is_reclaimed(database):
    context = make_context()
    with database() as db:
        identity = ReplayCoachService.identity(context)
        seed(db, identity, 219, updated_at=datetime.utcnow() - timedelta(hours=1))
        record, claimed = ReplayCoachRepository.claim(db, identity, 180)
        assert claimed and record["id"] == 1 and record["status"] == "PROCESSING"


def test_completed_result_is_reused(database):
    context = make_context()
    payload = '{"executed_trade_analysis":{"summary":"review","good":[],"bad":[],"how_to_improve":[]},"key_learning":{"lesson":"lesson","numeric_rule":"rule","example_using_this_trade":"example"},"limitations":[]}'
    with database() as db:
        seed(db, ReplayCoachService.identity(context), 219, status="COMPLETED", analysis_json=payload)
        with patch.object(ReplayCoachOpenAIService, "analyze") as provider, patch.object(ReplayCoachService, "_result", return_value={"result_source": "stored"}):
            assert ReplayCoachService.start(context, db)["result_source"] == "stored"
        provider.assert_not_called()
