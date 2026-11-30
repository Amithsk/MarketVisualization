"""Exercise the proposed index changes without touching the application database."""
import unittest

from sqlalchemy import create_engine, event, text
from sqlalchemy.orm import sessionmaker

from backend.repositories.replay_coach_repository import ReplayCoachRepository


class IdentityMigrationTest(unittest.TestCase):
    def test_trade_and_context_identities(self):
        engine = create_engine("sqlite:///:memory:")

        @event.listens_for(engine, "before_cursor_execute", retval=True)
        def adapt_json(conn, cursor, statement, parameters, context, executemany):
            return statement.replace("CAST(? AS JSON)", "?"), parameters

        with engine.begin() as conn:
            conn.execute(text("""CREATE TABLE replay_coach_analysis (
                id INTEGER PRIMARY KEY, coach_session_id TEXT, trade_id INTEGER NOT NULL,
                trade_date TEXT, symbol TEXT, normalized_symbol TEXT, context_version TEXT,
                evidence_hash TEXT, evidence_json TEXT, prompt_version TEXT, schema_version TEXT,
                coach_schema_version TEXT, model TEXT, requested_model TEXT, status TEXT,
                generation_key TEXT DEFAULT 'default', updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                safe_error_code TEXT, failure_reason TEXT)"""))
            conn.execute(text("CREATE UNIQUE INDEX uq_replay_coach_analysis_identity ON replay_coach_analysis (trade_id,evidence_hash,prompt_version,schema_version,model,generation_key)"))
            conn.execute(text("CREATE UNIQUE INDEX uq_replay_coach_phase_b_identity ON replay_coach_analysis (trade_date,normalized_symbol,context_version,evidence_hash,prompt_version,coach_schema_version,requested_model)"))
            # SQLite equivalents of the two MySQL ALTER TABLE migrations.
            conn.execute(text("DROP INDEX uq_replay_coach_phase_b_identity"))
            conn.execute(text("CREATE UNIQUE INDEX uq_replay_coach_phase_b_identity ON replay_coach_analysis (trade_id,trade_date,normalized_symbol,context_version,evidence_hash,prompt_version,coach_schema_version,requested_model)"))
            conn.execute(text("DROP INDEX uq_replay_coach_analysis_identity"))

        identity = {"trade_id": 219, "trade_date": "2026-11-26", "normalized_symbol": "BHARTIARTL",
                    "context_version": "v1", "evidence_hash": "a" * 64, "evidence_json": "{}",
                    "prompt_version": "p1", "coach_schema_version": "s1", "requested_model": "model"}
        sessions = sessionmaker(bind=engine)
        with sessions() as db:
            first, won = ReplayCoachRepository.claim(db, identity, 180)
            self.assertTrue(won)
            second, won = ReplayCoachRepository.claim(db, {**identity, "trade_id": 220}, 180)
            self.assertTrue(won)
            self.assertNotEqual(first["id"], second["id"])
            duplicate, won = ReplayCoachRepository.claim(db, identity, 180)
            self.assertFalse(won)
            self.assertEqual(first["id"], duplicate["id"])
            distinct, won = ReplayCoachRepository.claim(db, {**identity, "context_version": "v2"}, 180)
            self.assertTrue(won)
            self.assertNotEqual(first["id"], distinct["id"])
            self.assertEqual(db.execute(text("SELECT COUNT(*) FROM replay_coach_analysis")).scalar_one(), 3)
        engine.dispose()


if __name__ == "__main__":
    unittest.main()
