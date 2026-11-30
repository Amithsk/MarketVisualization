"""Synthetic integration: real repository, evaluator, simulator and API mapping."""
import asyncio
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from sqlalchemy import create_engine, event, text
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import NullPool

from backend.api.replay import start_replay_coach
from backend.models.replay_coach_model import ReplayCoachAnalysis
from backend.services.full_session_evaluator import FullSessionEvaluator
from backend.services.replay_coach_service import ReplayCoachService
from backend.tests.test_full_session_evaluator import session


class IndependentIntegrationTest(unittest.TestCase):
    def test_persisted_exit_and_cancelled_entry(self):
        for cancelled in (False, True):
            with self.subTest(cancelled=cancelled), tempfile.TemporaryDirectory() as temp:
                engine = create_engine(f"sqlite:///{Path(temp) / 'coach.sqlite'}", poolclass=NullPool)
                @event.listens_for(engine, "before_cursor_execute", retval=True)
                def sqlite_json(conn, cursor, statement, parameters, context, executemany):
                    return statement.replace("CAST(? AS JSON)", "?"), parameters
                with engine.begin() as conn:
                    conn.execute(text("""CREATE TABLE replay_coach_analysis (
                        id INTEGER PRIMARY KEY AUTOINCREMENT, coach_session_id TEXT, trade_id INTEGER,
                        trade_date TEXT, symbol TEXT, normalized_symbol TEXT, context_version TEXT,
                        evidence_hash TEXT, evidence_json TEXT, prompt_version TEXT, schema_version TEXT,
                        coach_schema_version TEXT, model TEXT, requested_model TEXT, status TEXT,
                        analysis_json TEXT, actual_model TEXT, openai_response_id TEXT, input_tokens INTEGER,
                        output_tokens INTEGER, total_tokens INTEGER, cached_tokens INTEGER, reasoning_tokens INTEGER,
                        duration_ms INTEGER, evidence_bytes INTEGER, completed_at TEXT, updated_at TEXT,
                        safe_error_code TEXT, failure_reason TEXT)"""))
                    conn.execute(text("CREATE UNIQUE INDEX coach_identity ON replay_coach_analysis (trade_id, trade_date, normalized_symbol, context_version, evidence_hash, prompt_version, coach_schema_version, requested_model)"))
                sessions = sessionmaker(bind=engine)
                stock = session([(100,101,99,100,100)] * 6 + [(100,105,99,104,100),
                    (99 if cancelled else 104,105,98 if cancelled else 103.5,104,100),
                    (104,109,103.5,108,100)])
                ctx = {"context_version": "fixture", "trade_date": "2026-11-26", "stock": {"symbol": "TEST", "candles": stock},
                       "market": {"symbol": "NIFTY_FUTURES", "candles": stock},
                       "executed_trade": {"trade_id": 219, "side": "BUY", "entry_price": 100, "exit_price": 90, "entry_timestamp": stock[0]["time"], "exit_timestamp": stock[1]["time"]}}
                provider = ReplayCoachAnalysis.model_validate({"executed_trade_analysis": {"summary": "Fixture", "good": [], "bad": [], "how_to_improve": []}, "key_learning": {"lesson": "Fixture", "numeric_rule": "Fixture", "example_using_this_trade": "Fixture"}, "limitations": []})
                real_evaluate = FullSessionEvaluator.evaluate
                def evaluate(stock, nifty, ratio, **kwargs):
                    return real_evaluate(stock, nifty, ratio, **kwargs, _test_rules=lambda record: {"entry": 104, "stop": 103, "target": 108} if record["family"] == "BREAKOUT" and record["signal_candle"] == stock[6]["time"] else None)
                real_start = ReplayCoachService.start.__func__
                def start(cls, context, db, **kwargs):
                    return real_start(cls, context, db, session_factory=sessions, **kwargs)
                usage = {k: 0 for k in ("input_tokens", "output_tokens", "total_tokens", "cached_input_tokens", "reasoning_tokens", "duration_ms", "evidence_bytes")}
                with patch("backend.api.replay.ReplayService.get_replay_data", return_value={}), patch("backend.api.replay.ReplayCoachContextService.build_context", return_value=ctx), patch.object(ReplayCoachService, "start", classmethod(start)), patch("backend.services.replay_coach_openai_service.ReplayCoachOpenAIService.analyze", return_value=(provider, "stub", usage)), patch.object(FullSessionEvaluator, "evaluate", side_effect=evaluate):
                    response = asyncio.run(start_replay_coach("2026-11-26", "TEST", db=sessions(), trade_id=219))
                    self.assertEqual(response.status_code, 200, response.body)
                    generated = json.loads(response.body)
                    analysis_id = generated["analysis_id"]
                    with sessions() as fresh:
                        saved = fresh.execute(text("SELECT analysis_json FROM replay_coach_analysis WHERE id=:id"), {"id": analysis_id}).scalar_one()
                    stored = json.loads(saved)["independent_full_session"]
                    with sessions() as fresh:
                        from backend.repositories.replay_coach_repository import ReplayCoachRepository
                        record = ReplayCoachRepository.find(fresh, ReplayCoachService.identity(ctx))
                    reloaded = ReplayCoachService._result(ctx, ReplayCoachAnalysis.model_validate(json.loads(record["analysis_json"])), "stub", usage, "stored", record)
                    with sessions() as request_db:
                        fresh_response = asyncio.run(start_replay_coach("2026-11-26", "TEST", db=request_db, trade_id=219))
                    self.assertEqual(fresh_response.status_code, 200, fresh_response.body)
                    fresh_api = json.loads(fresh_response.body)
                    self.assertEqual(fresh_api["analysis_id"], analysis_id)
                    self.assertTrue(fresh_api["reused"])
                    api_result = generated["analysis"]["independent_full_session"]
                    self.assertEqual(api_result, stored)
                    self.assertEqual(api_result, reloaded["analysis"]["independent_full_session"])
                    self.assertEqual(api_result, fresh_api["analysis"]["independent_full_session"])
                    self.assertEqual(api_result["selected"]["status"], "QUALIFIED")
                    outcome = api_result["hypothetical_outcome"]
                    if cancelled:
                        self.assertEqual(outcome["state"], "CANCELLED")
                        self.assertNotIn("window_start", outcome)
                        self.assertNotIn("exit_price", outcome)
                    else:
                        self.assertEqual(outcome["fill_price"], 104)
                        self.assertEqual(outcome["reason"], "TARGET")
                        self.assertEqual(outcome["window_start"], "2026-11-26T09:55:00+05:30")
                        self.assertEqual(outcome["window_end"], "2026-11-26T10:00:00+05:30")
                        self.assertNotEqual(outcome["exit_price"], ctx["executed_trade"]["exit_price"])
                    print("CANCELLED" if cancelled else "TARGET", json.dumps(outcome))
                engine.dispose()


if __name__ == "__main__":
    unittest.main()
