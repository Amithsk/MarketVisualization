"""Independent assessments of Replay signals, without invented plan rules."""
from datetime import date, datetime, time, timedelta
from math import isfinite
from types import SimpleNamespace
from zoneinfo import ZoneInfo
from backend.services.event_detection.market_event_engine import generate_market_events
from backend.validators.candle_validator import CandleValidator


class FullSessionEvaluator:
    VERSION = "full_session_assessment_v3"
    SESSION_START = time.fromisoformat(CandleValidator.MARKET_START)
    LAST_CANDLE_START = time(15, 10)
    IST = ZoneInfo("Asia/Kolkata")
    FAMILIES = {"ORB_BREAKOUT": "LONG", "ORB_BREAKDOWN": "SHORT", "BREAKOUT": "LONG", "PULLBACK_CONTINUATION": "LONG", "MOMENTUM_CONTINUATION": "LONG", "VWAP_RECLAIM": "LONG", "VWAP_REJECTION": "SHORT"}

    @staticmethod
    def alignment_evidence(stock, nifty):
        """Describe the exact timestamp-set mismatch used by the evaluator."""
        if not isinstance(stock, list) or not isinstance(nifty, list):
            return None
        try:
            stock_times = {c["time"] for c in stock}
            nifty_times = {c["time"] for c in nifty}
            if stock_times == nifty_times:
                return None
            return {"stock_only": sorted(stock_times - nifty_times), "nifty_only": sorted(nifty_times - stock_times)}
        except (KeyError, TypeError):
            return None

    @staticmethod
    def evaluate(stock, nifty, minimum_ratio=4.0, *, trade_date=None, _test_rules=None):
        if not stock or not nifty or minimum_ratio <= 0:
            return {"verdict": "INSUFFICIENT_EVIDENCE", "reason": "Stock candles, NIFTY candles and a valid minimum ratio are required."}
        try:
            first = datetime.fromisoformat(stock[0]["time"].replace("Z", "+00:00"))
            first = first.astimezone(FullSessionEvaluator.IST) if first.tzinfo else first.replace(tzinfo=FullSessionEvaluator.IST)
            requested = date.fromisoformat(trade_date) if trade_date else first.date()
            start = datetime.combine(requested, FullSessionEvaluator.SESSION_START, FullSessionEvaluator.IST)
            last = datetime.combine(requested, FullSessionEvaluator.LAST_CANDLE_START, FullSessionEvaluator.IST)
            expected = {start + timedelta(minutes=5*i) for i in range(int((last-start).total_seconds() // 300) + 1)}
            filtered = []
            issues = {}
            for name, series in (("stock", stock), ("nifty", nifty)):
                rows = []
                for c in series:
                    stamp = datetime.fromisoformat(str(c["time"]).replace("Z", "+00:00"))
                    stamp = stamp.astimezone(FullSessionEvaluator.IST) if stamp.tzinfo else stamp.replace(tzinfo=FullSessionEvaluator.IST)
                    if stamp.date() != requested or not start <= stamp <= last:
                        continue
                    rows.append({**c, "time": stamp.isoformat(timespec="seconds")})
                times = [datetime.fromisoformat(c["time"]) for c in rows]
                missing = sorted(expected - set(times))
                invalid = sorted(set(t for t in times if t not in expected) | {t for t in times if times.count(t) > 1})
                if missing or invalid:
                    issues[name] = {"missing": [t.isoformat() for t in missing], "invalid": [t.isoformat() for t in invalid]}
                rows.sort(key=lambda c: c["time"])
                filtered.append(rows)
            if issues:
                stock_times = {c["time"] for c in filtered[0]}
                nifty_times = {c["time"] for c in filtered[1]}
                return {"version": FullSessionEvaluator.VERSION, "verdict": "INSUFFICIENT_EVIDENCE", "reason": "Missing or invalid five-minute candles in the assessment window.", "validation_code": "SESSION_GRID_INVALID", "series_issues": issues, "timestamp_mismatch": {"stock_only": sorted(stock_times - nifty_times), "nifty_only": sorted(nifty_times - stock_times)}, "detection_status": "NOT_STARTED", "families_checked": [], "assessments": []}
            stock, nifty = filtered
            for name, series in (("stock", stock), ("nifty", nifty)):
                for c in series:
                    try:
                        o,h,l,close = (float(c[k]) for k in ("open", "high", "low", "close"))
                    except (KeyError, TypeError, ValueError):
                        raise ValueError(f"{name} candle {c['time']} has invalid OHLC")
                    if not all(isfinite(x) for x in (o,h,l,close)) or not l <= min(o,close) <= max(o,close) <= h:
                        raise ValueError(f"{name} candle {c['time']} has invalid OHLC")
            for c in stock:
                try:
                    if not isfinite(float(c["vwap"])):
                        raise ValueError()
                except (KeyError, TypeError, ValueError):
                    raise ValueError(f"stock candle {c['time']} has unavailable or invalid VWAP")
                try:
                    if not isfinite(float(c["volume"])) or float(c["volume"]) < 0:
                        raise ValueError()
                except (KeyError, TypeError, ValueError):
                    raise ValueError(f"stock candle {c['time']} has unavailable or invalid volume")
        except (KeyError, ValueError, TypeError, OverflowError) as error:
            return {"version": FullSessionEvaluator.VERSION, "verdict": "INSUFFICIENT_EVIDENCE", "reason": str(error), "detection_status": "NOT_STARTED", "families_checked": [], "assessments": []}

        assessments = {}
        try:
            for end in range(2, len(stock) + 1):
                stocks = [SimpleNamespace(**c) for c in stock[:end]]
                markets = [SimpleNamespace(**c) for c in nifty[:end]]
                for event in generate_market_events(stocks, markets, "STOCK"):
                    family = event.event_type.value
                    if family not in FullSessionEvaluator.FAMILIES:
                        continue
                    index = event.candle_index
                    if index < 0 or index >= end or str(stocks[index].time) != event.timestamp:
                        continue
                    key = (family, event.timestamp)
                    if key in assessments:
                        continue
                    confirmation = datetime.fromisoformat(stock[end-1]["time"]) + timedelta(minutes=5)
                    start = max(0, index - (3 if family == "PULLBACK_CONTINUATION" else 2 if family == "MOMENTUM_CONTINUATION" else 1))
                    assessments[key] = {"id": f"{family}:{event.timestamp}", "family": family, "direction": FullSessionEvaluator.FAMILIES[family], "signal_candle": event.timestamp, "confirmation_time": confirmation.isoformat(), "status": "NOT_ASSESSED", "reason": "No approved executable entry, protective stop and target rules for this family.", "explanation": event.explanation, "supporting_candles": [c["time"] for c in stock[start:end]], "stock_context": {"close": stock[end-1]["close"], "vwap": stock[end-1].get("vwap")}, "nifty_context": {"symbol": "NIFTY_FUTURES", "candle": nifty[end-1]["time"], "open": nifty[end-1]["open"], "close": nifty[end-1]["close"]}}
        except (AttributeError, TypeError, ValueError, ZeroDivisionError, KeyError) as error:
            return {"version": FullSessionEvaluator.VERSION, "verdict": "INSUFFICIENT_EVIDENCE", "reason": f"Signal evaluation failed: {error}", "detection_status": "PARTIAL", "families_checked": [], "families_assessed": [], "assessments": sorted(assessments.values(), key=lambda x: (x["confirmation_time"], x["family"], x["signal_candle"])), "selected": None, "hypothetical_outcome": None}
        records = sorted(assessments.values(), key=lambda x: (x["confirmation_time"], x["family"], x["signal_candle"]))
        if _test_rules is not None:
            for record in records:
                plan = _test_rules(record)
                if plan is None:
                    continue
                side = record["direction"]
                entry, stop, target = (float(plan[k]) for k in ("entry", "stop", "target"))
                risk = entry - stop if side == "LONG" else stop - entry
                reward = target - entry if side == "LONG" else entry - target
                record.update(plan, eligible=risk > 0 and reward > 0 and reward / risk >= minimum_ratio)
                record["status"] = "QUALIFIED" if record["eligible"] else "REJECTED"
            qualified = [r for r in records if r.get("eligible")]
            if qualified:
                selected = qualified[0]
                return {"version": FullSessionEvaluator.VERSION, "verdict": "QUALIFIED", "families_checked": list(FullSessionEvaluator.FAMILIES), "families_assessed": sorted({r["family"] for r in records if r.get("eligible") is not None}), "assessments": records, "selected": selected, "hypothetical_outcome": FullSessionEvaluator.simulate(selected, stock, minimum_ratio)}
        return {"version": FullSessionEvaluator.VERSION, "coverage": "Replay setup signals; no approved plan rules", "verdict": "SIGNALS_NOT_ASSESSED" if records else "NO_SIGNAL_DETECTED", "reason": "Signals are not trade plans; no approved entry, protective stop and target rules are available." if records else "No signal detected among the checked families.", "families_checked": list(FullSessionEvaluator.FAMILIES), "families_assessed": [], "assessments": records, "candidates": records, "selected": None, "minimum_ratio": minimum_ratio, "hypothetical_outcome": None}

    @staticmethod
    def simulate(plan, candles, minimum_ratio=4.0):
        """Next candle open fill; touch exits use candle windows, never exact times."""
        if not plan:
            return None
        confirmation = datetime.fromisoformat(plan["confirmation_time"])
        rows = [c for c in candles if datetime.fromisoformat(c["time"]) >= confirmation]
        if not rows or datetime.fromisoformat(rows[0]["time"]) != confirmation:
            return {"state": "NO_FILL", "reason": "The next expected candle is unavailable."}
        fill = float(rows[0]["open"])
        stop, target, side = plan["stop"], plan["target"], plan["direction"]
        risk = fill-stop if side == "LONG" else stop-fill
        reward = target-fill if side == "LONG" else fill-target
        if risk <= 0 or reward <= 0 or reward/risk < minimum_ratio:
            return {"state": "CANCELLED", "reason": "Next open is at or beyond a level, or reward-to-risk is below the minimum.", "observed_open": fill}
        for index, candle in enumerate(rows):
            start = datetime.fromisoformat(candle["time"])
            if start != confirmation + timedelta(minutes=5*index):
                return {"state": "EXIT_UNAVAILABLE", "fill_price": fill, "fill_time": rows[0]["time"], "reason": "A required candle is missing."}
            opening, high, low = (float(candle[k]) for k in ("open", "high", "low"))
            stop_gap = opening <= stop if side == "LONG" else opening >= stop
            target_gap = opening >= target if side == "LONG" else opening <= target
            stop_hit = low <= stop if side == "LONG" else high >= stop
            target_hit = high >= target if side == "LONG" else low <= target
            base = {"fill_price": fill, "fill_time": rows[0]["time"], "window_start": candle["time"], "window_end": (start + timedelta(minutes=5)).isoformat()}
            if stop_gap or target_gap:
                return base | {"state": "EXITED", "reason": "STOP" if stop_gap else "TARGET", "trigger_price": stop if stop_gap else target, "exit_price": opening, "execution_assumption": "Gap at candle open"}
            if stop_hit and target_hit:
                return base | {"state": "AMBIGUOUS", "reason": "Exit order unclear"}
            if stop_hit or target_hit:
                return base | {"state": "EXITED", "reason": "STOP" if stop_hit else "TARGET", "trigger_price": stop if stop_hit else target, "exit_price": stop if stop_hit else target, "execution_assumption": "Touch within candle window"}
        return {"state": "EXIT_UNAVAILABLE", "fill_price": fill, "fill_time": rows[0]["time"], "reason": "No exit observed; session-end completeness is not established."}
