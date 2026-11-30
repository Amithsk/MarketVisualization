from datetime import datetime, timedelta

from backend.services.full_session_evaluator import FullSessionEvaluator


def candles(values):
    start = datetime.fromisoformat("2026-11-26T09:15:00+05:30")
    return [{"time": (start + timedelta(minutes=5*i)).isoformat(), "open": o, "high": h, "low": l, "close": c, "vwap": v, "volume": 1000} for i,(o,h,l,c,v) in enumerate(values)]


def session(values):
    return candles(values + [(100,101,99,100,100)] * (72 - len(values)))


def test_independent_both_sides_and_risk_gate():
    data = session([(100,110,90,99,100),(99,101,98,99,100),(99,101,98,100.87,100),(100.87,101,98,99,100)])
    result = FullSessionEvaluator.evaluate(data, data, 4)
    assert result["selected"] is None and result["hypothetical_outcome"] is None
    assert all(x["status"] == "NOT_ASSESSED" for x in result["assessments"])
    assert FullSessionEvaluator.evaluate(data, data, 4) == result


def test_missing_evidence_is_not_no_trade():
    assert FullSessionEvaluator.evaluate([], [], 4)["verdict"] == "INSUFFICIENT_EVIDENCE"


def test_exit_touch_and_ambiguity():
    plan = {"direction": "LONG", "confirmation_time": "2026-11-26T09:15:00+05:30", "stop": 99, "target": 104}
    target = candles([(100, 105, 99.5, 104, 100)])
    result = FullSessionEvaluator.simulate(plan, target)
    assert result["reason"] == "TARGET" and result["window_end"].endswith("09:20:00+05:30")
    ambiguous = candles([(100, 105, 98, 100, 100)])
    assert FullSessionEvaluator.simulate(plan, ambiguous)["state"] == "AMBIGUOUS"


def test_cancel_and_no_fill():
    plan = {"direction": "SHORT", "confirmation_time": "2026-11-26T09:15:00+05:30", "stop": 101, "target": 96}
    assert FullSessionEvaluator.simulate(plan, [])["state"] == "NO_FILL"
    assert FullSessionEvaluator.simulate(plan, candles([(101, 102, 100, 101, 100)]))["state"] == "CANCELLED"


def test_pipeline_prefix_deduplicates_and_preserves_attempts():
    from unittest.mock import patch
    from types import SimpleNamespace
    from backend.constants.event_types import EventType
    data = session([(100,101,99,100,100)] * 6)
    def events(stock, market, symbol):
        return [SimpleNamespace(event_type=EventType.ORB_BREAKDOWN, candle_index=i, timestamp=stock[i].time, explanation="Range breakdown") for i in (1, 3) if i < len(stock)]
    with patch("backend.services.full_session_evaluator.generate_market_events", side_effect=events):
        result = FullSessionEvaluator.evaluate(data, data)
    assert len(result["assessments"]) == 2
    assert all(x["family"] == "ORB_BREAKDOWN" and x["direction"] == "SHORT" for x in result["assessments"])
    assert result["assessments"][0]["confirmation_time"] == data[2]["time"]
    assert result["families_assessed"] == [] and result["selected"] is None


def test_real_detector_directional_coverage():
    from backend.services.event_detection.vwap_event_detector import detect_vwap_events
    from types import SimpleNamespace
    data = candles([(100,101,98,99,100),(99,102,99,101,100),(101,102,98,99,100)])
    events = detect_vwap_events([SimpleNamespace(**c) for c in data], "TEST")
    assert {e.event_type.value for e in events} == {"VWAP_RECLAIM", "VWAP_REJECTION"}


def test_breakout_assessment_is_stable_with_later_candles():
    data = session([(100,101,99,100,100)] * 6 + [(100,105,99,104,100), (104,106,103,105,100)])
    earlier = FullSessionEvaluator.evaluate(data[:7] + session([])[7:], data[:7] + session([])[7:])
    later = FullSessionEvaluator.evaluate(data, data)
    signal = next(x for x in earlier["assessments"] if x["family"] == "BREAKOUT")
    assert signal in later["assessments"]
    assert signal["confirmation_time"] == data[7]["time"]
    assert signal["status"] == "NOT_ASSESSED" and later["selected"] is None


def test_missing_volume_is_evidence_failure_not_missing_rule():
    data = session([(100,101,99,100,100)] * 3)
    data[0]["volume"] = None
    assert FullSessionEvaluator.evaluate(data, data)["verdict"] == "INSUFFICIENT_EVIDENCE"


def test_timestamp_mismatch_reports_source_and_stops_before_detection():
    stock = session([(100,101,99,100,100)] * 4)
    nifty = stock[:-1]
    result = FullSessionEvaluator.evaluate(stock, nifty)
    assert result["verdict"] == "INSUFFICIENT_EVIDENCE"
    assert result["timestamp_mismatch"]["stock_only"] == [stock[-1]["time"]]
    assert result["timestamp_mismatch"]["nifty_only"] == []
    assert result["detection_status"] == "NOT_STARTED" and result["assessments"] == []


def test_cutoff_and_expected_grid():
    from unittest.mock import patch
    stock = session([])
    extra = candles([(100,101,99,100,100)] * 74)[72:]
    with patch("backend.services.full_session_evaluator.generate_market_events", return_value=[]) as detector:
        result = FullSessionEvaluator.evaluate(stock, stock + extra[:1], trade_date="2026-11-26")
        assert result["verdict"] == "NO_SIGNAL_DETECTED"
        final_stock, final_nifty, _ = detector.call_args.args
        assert final_stock[-1].time.endswith("15:10:00+05:30")
        assert final_nifty[-1].time.endswith("15:10:00+05:30")
        assert len(final_stock) == len(final_nifty) == 72
    with patch("backend.services.full_session_evaluator.generate_market_events", return_value=[]) as detector:
        assert FullSessionEvaluator.evaluate(stock + extra, stock + extra)["verdict"] == "NO_SIGNAL_DETECTED"
        assert len(detector.call_args.args[0]) == 72
    missing = stock[20]["time"]
    one = FullSessionEvaluator.evaluate(stock, stock[:20] + stock[21:])
    assert one["verdict"] == "INSUFFICIENT_EVIDENCE" and one["series_issues"]["nifty"]["missing"] == [missing]
    both = FullSessionEvaluator.evaluate(stock[:20] + stock[21:], stock[:20] + stock[21:])
    assert both["series_issues"]["stock"]["missing"] == [missing] and both["series_issues"]["nifty"]["missing"] == [missing]


def test_normalized_offsets_and_invalid_candle_diagnostic():
    from datetime import timezone
    from unittest.mock import patch
    stock = session([])
    nifty = [{**c, "time": datetime.fromisoformat(c["time"]).astimezone(timezone.utc).isoformat()} for c in stock]
    with patch("backend.services.full_session_evaluator.generate_market_events", return_value=[]) as detector:
        assert FullSessionEvaluator.evaluate(stock, nifty, trade_date="2026-11-26")["verdict"] == "NO_SIGNAL_DETECTED"
        assert detector.call_args.args[1][-1].time == stock[-1]["time"]
    stock[10] = {**stock[10], "high": 1}
    result = FullSessionEvaluator.evaluate(stock, nifty)
    assert result["verdict"] == "INSUFFICIENT_EVIDENCE" and "stock candle" in result["reason"] and stock[10]["time"] in result["reason"]


def test_followup_receives_independent_assessment():
    from backend.services.replay_coach_follow_up_service import ReplayCoachFollowUpService
    assessment = {"version": FullSessionEvaluator.VERSION, "verdict": "SIGNALS_NOT_ASSESSED", "selected": None}
    snapshot = {"analysis_json": {"independent_full_session": assessment, "best_full_session_plan": {"decision": "TAKE"}}, "evidence_json": {}, "evidence_hash": "fixture"}
    context = ReplayCoachFollowUpService._context(snapshot, [], {"sequence_number": 1, "analysis_id": 1, "content": "Explain"})
    stored = context["SECTION 1 — AUTHORITATIVE STORED ANALYSIS"]
    assert stored["independent_full_session"] == assessment and "best_full_session_plan" not in stored
