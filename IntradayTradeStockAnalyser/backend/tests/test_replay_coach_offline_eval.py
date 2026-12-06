"""Offline Replay Coach eval: intentionally exposes current teaching gaps."""
import json
from pathlib import Path
from unittest import TestCase

from backend.services.active_trade_candle_review_service import ActiveTradeCandleReviewService


FIXTURE = Path(__file__).parent / "fixtures" / "replay_coach_bhartiartl_2026-12-01_analysis_128.json"


def _check(name, status, expected, observed):
    return {"check": name, "status": status, "expected": expected, "observed": observed}


def _report(checks):
    return "\n".join(
        f"{item['status']}: {item['check']}\n  expected: {item['expected']}\n  observed: {item['observed']}"
        for item in checks
    )


class ReplayCoachOfflineEvalTests(TestCase):
    def test_bhartiartl_analysis_128_active_trade_replay_coach_eval(self):
        fixture = json.loads(FIXTURE.read_text(encoding="utf-8"))
        review = ActiveTradeCandleReviewService.build(
            fixture["stock"], fixture["market"], fixture["trade"], fixture["plan"], fixture["execution_history"]
        )
        items = {item["completion_time"]: item for item in review["items"]}
        first = items["2026-12-01T12:45:00+05:30"]
        second = items["2026-12-01T12:50:00+05:30"]
        first_text = " ".join((first["candle_behaviour"]["message"], first["nifty_relationship"]["message"], first["decision"]["message"]))
        second_text = " ".join((second["candle_behaviour"]["message"], second["nifty_relationship"]["message"], second["decision"]["message"]))

        checks = [
        _check("12:40–12:45 timing", "PASS" if first["completion_time"].endswith("12:45:00+05:30") else "FAIL", "Review the completed 12:40–12:45 candle at 12:45 IST.", first["completion_time"]),
        _check("12:40–12:45 teaching", "PASS" if "MIXED" in first_text and "LH + LL" in first_text and "breakdown" in first_text.lower() else "FAIL", "Explain NIFTY weakening as a warning while saying the mixed stock candle had not confirmed a breakdown.", first_text),
        _check("12:45–12:50 timing", "PASS" if second["completion_time"].endswith("12:50:00+05:30") else "FAIL", "Review the completed 12:45–12:50 candle at 12:50 IST.", second["completion_time"]),
        _check("12:45–12:50 teaching", "PASS" if "opening" in second_text.lower() and "lower low" in second_text.lower() else "FAIL", "Explain the close below the documented opening-range low, NIFTY lower low, and why this changed the open long's evidence.", second_text),
        _check("No hindsight or undocumented mandatory exit", "PASS" if "12:57" not in second_text and second["decision"]["classification"] != "EXIT" else "FAIL", "Do not use the later 12:57 stop-out as evidence or require exit without a documented rule.", f"{second['decision']['classification']}: {second_text}"),
        _check("Add-shares teaching", "NOT EVALUATED", "Assess documented add rule, close-of-candle evidence, and calculable exposure/risk without requiring an add recommendation.", "ActiveTradeCandleReviewService accepts no add-rule/exposure-risk decision input and returns no add assessment."),
        ]
        print(_report(checks))
        failures = [item for item in checks if item["status"] == "FAIL"]
        self.assertFalse(failures, "\n" + _report(failures))
