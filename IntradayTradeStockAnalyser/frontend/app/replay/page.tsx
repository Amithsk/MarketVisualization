//IntradayTradeStockAnalyser/frontend/app/replay/page.tsx

"use client";

import {
    useState,
    useEffect,
    useRef
} from "react";

import SynchronizedCharts from
    "../../components/charts/SynchronizedCharts";

import TradeDateSelector from
    "../../components/selectors/TradeDateSelector";

import StockSelector from
    "../../components/selectors/StockSelector";

import { useReplayData }
    from "../../hooks/useReplayData";

import { useTradeSelection }
    from "../../hooks/useTradeSelection";

import MarketBiasCard from
    "../../components/replay/MarketBiasCard";

import TradePermissionBanner from
    "../../components/replay/TradePermissionBanner";

import RelativeStrengthBadge from
    "../../components/replay/RelativeStrengthBadge";

import StrategyContextPanel from
    "../../components/replay/StrategyContextPanel";

import LearningInsightPanel from
    "../../components/replay/LearningInsightPanel";

import NIFTYRelationshipPanel from
    "../../components/replay/NIFTYRelationshipPanel";

import TimelineNarrationPanel from
    "../../components/replay/TimelineNarrationPanel";


import CandleExplanationPanel from
    "../../components/replay/CandleExplanationPanel";

import useReplayPlayback
    from "../../hooks/useReplayPlayback";

import { fetchReplayStockCandles, startReplayCoach, fetchReplayTrades, ReplayTrade }
    from "../../services/replayApi";

import ReplayCoachPanel
    from "../../components/replay/ReplayCoachPanel";

import { CoachAnalysis }
    from "../../types/replay";


import ReplayControls
    from "../../components/replay/ReplayControls";

import IntradayPanel from
    "../../components/replay/IntradayPanel";


const FEATURES = {

    replayControls: false,

    intradayPanel: false,

    marketBias: false,

    tradePermission: false,

    relativeStrength: false,

    strategyPanel: false,

    learningPanel: false,

    timelinePanel: false,

    niftyRelationship: false,

};







export default function ReplayPage() {

    // -----------------------------------
    // Trade Selection
    // -----------------------------------

    const {

        tradeDates,

        selectedDate,

        selectTradeDate,

        stocks,

        selectedStock,

        setSelectedStock,

        loading: tradeLoading,

        error: tradeError

    } = useTradeSelection();

    const selectionRef = useRef({ date: selectedDate, stock: selectedStock });
    const coachAbortRef = useRef<AbortController | null>(null);
    const completedCoachKeyRef = useRef<string | null>(null);
    const activeCoachKeyRef = useRef<string | null>(null);

    useEffect(() => {
        selectionRef.current = { date: selectedDate, stock: selectedStock };
    }, [selectedDate, selectedStock]);

    // -----------------------------------
    // Replay Hook
    // -----------------------------------

    const {

        replayData,

        loading: replayLoading,

        error: replayError,

        fetchReplayData, invalidate

    } = useReplayData();
    // -----------------------------------
    // Replay Playback Engine
    // -----------------------------------

    const {

        currentCandleIndex,

        isPlaying,

        playbackSpeed,

        replayProgress,

        play,

        pause,

        reset,

        nextCandle,

        previousCandle,

        jumpToCandle,

        setPlaybackSpeed,

    } = useReplayPlayback({

        totalCandles:
            replayData?.stock_candles?.length || 0

    });

    // -----------------------------------
    // Prepared stock-data status
    // -----------------------------------

    const [dataReady, setDataReady] =
        useState(false);

    const [fetchingStockData, setFetchingStockData] = useState(false);

    const [stockFetchError, setStockFetchError] = useState<string | null>(null);
    const [coachAnalysis, setCoachAnalysis] = useState<CoachAnalysis | null>(null);
    const [coachDisplay, setCoachDisplay] = useState<import("../../types/replay").CoachDisplay | null>(null);
    const [coachSessionId, setCoachSessionId] = useState<string | null>(null);
    const [coachAnalysisId, setCoachAnalysisId] = useState<number | null>(null);
    const [openaiResponseId, setOpenaiResponseId] = useState<string | null>(null);
    const [coachLoading, setCoachLoading] = useState(false);
    const [coachError, setCoachError] = useState<string | null>(null);
    const [availableTrades, setAvailableTrades] = useState<ReplayTrade[]>([]);
    const [selectedTradeId, setSelectedTradeId] = useState<number | null>(null);
    const [tradeSelectionError, setTradeSelectionError] = useState<string | null>(null);
    const tradeRequestRef = useRef(0);

    useEffect(() => {
        const params = new URLSearchParams(window.location.search);
        const date = params.get("date"), stock = params.get("stock");
        if (date && stock) {
            selectTradeDate(date).then(() => setSelectedStock(stock));
        }
    }, []);

    useEffect(() => {
        const request = ++tradeRequestRef.current;
        setAvailableTrades([]);
        setSelectedTradeId(null);
        setTradeSelectionError(null);
        if (!selectedDate || !selectedStock) return;
        fetchReplayTrades(selectedDate, selectedStock).then(trades => {
            if (request !== tradeRequestRef.current) return;
            setAvailableTrades(trades);
            const params = new URLSearchParams(window.location.search);
            const stored = params.get("date") === selectedDate && params.get("stock") === selectedStock ? params.get("trade_id") : null;
            if (stored) {
                const id = Number(stored);
                if (trades.some(trade => trade.trade_id === id)) setSelectedTradeId(id);
                else setTradeSelectionError("The trade in the URL does not belong to this date and stock. Select a valid trade.");
            } else if (trades.length === 1) setSelectedTradeId(trades[0].trade_id);
        }).catch(error => { if (request === tradeRequestRef.current) setTradeSelectionError(error.message); });
        return () => { tradeRequestRef.current++; };
    }, [selectedDate, selectedStock]);

    useEffect(() => {
        invalidate();
        coachAbortRef.current?.abort();
        activeCoachKeyRef.current = null;
        completedCoachKeyRef.current = null;
        setCoachAnalysis(null); setCoachDisplay(null); setCoachSessionId(null);
        setCoachAnalysisId(null); setOpenaiResponseId(null); setCoachLoading(false); setCoachError(null);
    }, [selectedTradeId]);

    const [

        selectedCandleIndex,

        setSelectedCandleIndex

    ] = useState<number>(0);

    useEffect(() => {
        invalidate();
        coachAbortRef.current?.abort();
        activeCoachKeyRef.current = null;
        completedCoachKeyRef.current = null;
        setDataReady(false);
        setStockFetchError(null);
        setCoachAnalysis(null);
        setCoachDisplay(null);
        setCoachSessionId(null);
        setCoachAnalysisId(null);
        setOpenaiResponseId(null);
        setCoachLoading(false);
        setCoachError(null);
    }, [selectedDate, selectedStock]);

    useEffect(() => () => coachAbortRef.current?.abort(), []);

    const runCoachAnalysis = async (tradeDate: string, stock: string, tradeId: string | number, retry = false) => {
        const key = `${tradeDate}:${stock}:${tradeId}`;
        if ((!retry && (activeCoachKeyRef.current === key || completedCoachKeyRef.current === key)) || selectionRef.current.date !== tradeDate || selectionRef.current.stock !== stock) return;
        coachAbortRef.current?.abort();
        const controller = new AbortController();
        coachAbortRef.current = controller;
        activeCoachKeyRef.current = key;
        setCoachLoading(true);
        setCoachError(null);
        try {
            const response = await startReplayCoach(tradeDate, stock, controller.signal, Number(tradeId));
            if (!controller.signal.aborted && selectionRef.current.date === tradeDate && selectionRef.current.stock === stock && activeCoachKeyRef.current === key) {
                setCoachAnalysis(response.analysis);
                setCoachDisplay(response.coach_display);
                setCoachSessionId(response.coach_session_id);
                setCoachAnalysisId(response.analysis_id);
                setOpenaiResponseId(response.openai_response_id);
                completedCoachKeyRef.current = key;
            }
        } catch (error: any) {
            if (error?.name !== "AbortError" && !controller.signal.aborted && activeCoachKeyRef.current === key) setCoachError(error?.message || "Coach analysis could not be generated. Please try again.");
        } finally {
            if (activeCoachKeyRef.current === key) {
                activeCoachKeyRef.current = null;
                setCoachLoading(false);
            }
        }
    };

    const handleFetchStockData = async () => {
        if (!selectedDate || !selectedStock || fetchingStockData) return;
        const requestDate = selectedDate;
        const requestStock = selectedStock;
        try {
            setFetchingStockData(true);
            setDataReady(false);
            setStockFetchError(null);
            await fetchReplayStockCandles(requestDate, requestStock);
            if (selectionRef.current.date === requestDate && selectionRef.current.stock === requestStock) setDataReady(true);
        } catch (error: any) {
            if (selectionRef.current.date === requestDate && selectionRef.current.stock === requestStock) {
                setStockFetchError(error.message || "Failed to fetch stock data");
            }
        } finally {
            setFetchingStockData(false);
        }
    };

    // -----------------------------------
    // Load Replay
    // -----------------------------------

    const handleLoadReplay = async () => {

        if (
            !selectedDate ||
            !selectedStock
        ) {

            alert(
                "Select trade date and stock"
            );

            return;
        }

        const loadedReplay = await fetchReplayData({

            tradeDate:
                selectedDate,

            stock:
                selectedStock,
            tradeId: selectedTradeId ?? undefined,
        });

    };


    const selectedCandleEvents =

        replayData?.market_events?.filter(

            (event) =>

                event.candle_index ===
                selectedCandleIndex

        ) || [];



    const candleExplanations =

        replayData
            ?.explanation_context
            ?.candle_explanations || {};

    const selectedExplanation =

        candleExplanations[
        String(selectedCandleIndex)
        ] || null;





    return (

        <div
            className="
                min-h-screen
                bg-gray-950
                text-white
                p-6
            "
        >

            {/* -------------------------------- */}
            {/* PAGE HEADER */}
            {/* -------------------------------- */}

            <div
                className="
                    mb-6
                "
            >

                <h1
                    className="
                        text-2xl
                        font-bold
                    "
                >

                    Replay System

                </h1>

            </div>

            {/* -------------------------------- */}
            {/* CONTROLS */}
            {/* -------------------------------- */}

                        <div
                            className="
                    flex
                    gap-4
                    mb-6
                    items-end
                    flex-wrap
                "
                        >

                            {/* -------------------------------- */}
                            {/* Trade Date Selector */}
                            {/* -------------------------------- */}

                            <TradeDateSelector

                                tradeDates={
                                    tradeDates
                                }

                                selectedDate={
                                    selectedDate
                                }

                                onSelectDate={
                                    (date) => { invalidate(); selectionRef.current = { date, stock: "" }; selectTradeDate(date); }
                                }

                                loading={
                                    false
                                }

                            />

                            {availableTrades.length > 1 && <label className="text-sm">Trade
                                <select value={selectedTradeId ?? ""} onChange={event => {
                                    invalidate(); coachAbortRef.current?.abort();
                                    activeCoachKeyRef.current = null; completedCoachKeyRef.current = null;
                                    setCoachAnalysis(null); setCoachDisplay(null); setCoachAnalysisId(null);
                                    const id = event.target.value ? Number(event.target.value) : null;
                                    setSelectedTradeId(id); setTradeSelectionError(null);
                                    const params = new URLSearchParams(window.location.search);
                                    params.set("date", selectedDate); params.set("stock", selectedStock);
                                    if (id) params.set("trade_id", String(id)); else params.delete("trade_id");
                                    window.history.pushState(null, "", `?${params}`);
                                }} className="ml-2 rounded bg-slate-700 p-2">
                                    <option value="">Select a trade</option>
                                    {availableTrades.map(trade => <option key={trade.trade_id} value={trade.trade_id}>{trade.direction} · {trade.entry_timestamp.slice(11, 16)} · Trade {trade.trade_id} · {trade.position_status === "COMPLETED" ? "Completed" : "Open"}</option>)}
                                </select>
                            </label>}
                            {tradeSelectionError && <span role="alert" className="text-red-300 text-sm">{tradeSelectionError}</span>}

                            {/* -------------------------------- */}
                            {/* Stock Selector */}
                            {/* -------------------------------- */}

                            <StockSelector

                                stocks={
                                    stocks
                                }

                                selectedStock={
                                    selectedStock
                                }

                                onSelectStock={
                                    (stock) => { invalidate(); selectionRef.current = { date: selectedDate, stock }; setSelectedStock(stock); }
                                }

                                disabled={
                                    !selectedDate
                                }

                                loading={
                                    tradeLoading
                                }

                            />

                            <button
                                onClick={handleFetchStockData}
                                disabled={!selectedDate || !selectedStock || fetchingStockData}
                                className="
                        bg-slate-700 hover:bg-slate-600 disabled:bg-gray-700
                        disabled:cursor-not-allowed px-4 py-2 rounded-md text-sm font-medium
                    "
                            >
                                {fetchingStockData ? "Fetching…" : "Fetch Stock Data"}
                            </button>

                            <button

                                onClick={
                                    handleLoadReplay
                                }

                                disabled={
                                    !selectedDate ||
                                    !selectedStock ||
                                    !selectedTradeId ||
                                    !dataReady ||
                                    fetchingStockData
                                }

                                className="
                        bg-blue-600
                        hover:bg-blue-700
                        disabled:bg-gray-700
                        disabled:cursor-not-allowed
                        px-4
                        py-2
                        rounded-md
                        text-sm
                        font-medium
                    "
                            >

                                Load Replay

                            </button>

                        </div>

                        {/* -------------------------------- */}
                        {/* LOADING */}
                        {/* -------------------------------- */}

                        {

                            (tradeLoading || replayLoading || fetchingStockData) && (

                                <div
                                    className="
                            mb-4
                            text-blue-400
                        "
                                >

                                    Loading...

                                </div>
                            )
                        }

                        {/* -------------------------------- */}
                        {/* ERROR */}
                        {/* -------------------------------- */}

                        {

                            (tradeError || replayError || stockFetchError) && (

                                <div
                                    className="
                            mb-4
                            text-red-400
                        "
                                >

                                    {

                                        tradeError ||
                                        replayError ||
                                        stockFetchError
                                    }

                                </div>
                            )
                        }

            {/* -------------------------------- */}
            {/* REPLAY CONTROLS */}
            {/* -------------------------------- */}

            {

                FEATURES.replayControls &&
                replayData && (

                    <div
                        className="
                            mb-6
                        "
                    >
                        <ReplayControls

                            isPlaying={
                                isPlaying
                            }

                            playbackSpeed={
                                playbackSpeed
                            }

                            replayProgress={
                                replayProgress
                            }

                            currentCandleIndex={
                                currentCandleIndex
                            }

                            totalCandles={
                                replayData
                                    .stock_candles
                                    .length
                            }

                            onPlay={
                                play
                            }

                            onPause={
                                pause
                            }

                            onReset={
                                reset
                            }

                            onNext={
                                nextCandle
                            }

                            onPrevious={
                                previousCandle
                            }

                            onSpeedChange={
                                setPlaybackSpeed
                            }

                        />

                        {
                            FEATURES.intradayPanel &&
                            replayData && (


                                <IntradayPanel

                                    tradeData={
                                        replayData.trade_data
                                    }

                                />
                            )
                        }

                    </div>
                )
            }

            {/* -------------------------------- */}
            {/* CHARTS */}
            {/* -------------------------------- */}

            {

                replayData && (

                    <div
                        className="
                            mb-6
                        "
                    >

                        <SynchronizedCharts

                            niftyCandles={
                                replayData
                                    .nifty_candles
                            }

                            stockCandles={
                                replayData
                                    .stock_candles
                            }

                            marketEvents={
                                replayData
                                    .market_events
                            }

                            executedTrade={
                                replayData.executed_trade
                            }
                            executionHistory={replayData.execution_history}

                            stockName={
                                selectedStock
                            }

                            currentCandleIndex={
                                undefined
                            }
                            onCandleSelect={
                                setSelectedCandleIndex
                            }

                        />

                    </div>
                )
            }

            {replayData && <ReplayCoachPanel
                analysis={coachAnalysis}
                coachDisplay={coachDisplay}
                analysisId={coachAnalysisId}
                loading={coachLoading}
                error={coachError}
                onEvidenceTime={(time) => {
                    const index = replayData.stock_candles.findIndex((candle) => String(candle.time) === time);
                    if (index >= 0) setSelectedCandleIndex(index);
                }}
                onRetry={() => {
                    if (selectedDate && selectedStock && replayData.executed_trade?.trade_id !== undefined) {
                        completedCoachKeyRef.current = null;
                        runCoachAnalysis(selectedDate, selectedStock, replayData.executed_trade.trade_id, true);
                    }
                }}
            />}


            {/* -------------------------------- */}
            {/* CURRENT MARKET MOMENT */}
            {/* -------------------------------- */}

            {


                replayData && (


                    <CandleExplanationPanel

                        compact={
                            isPlaying
                        }

                        selectedEvents={
                            selectedCandleEvents
                        }


                        selectedExplanation={selectedExplanation
                        }

                    />
                )
            }

            {/* -------------------------------- */}
            {/* LEARNING INSIGHT PANEL */}
            {/* -------------------------------- */}

            {

                FEATURES.learningPanel &&
                replayData && (

                    <LearningInsightPanel

                        learningInsight={
                            replayData
                                ?.narrative_context
                                ?.learning_insight
                        }

                        executionSummary={
                            replayData
                                ?.narrative_context
                                ?.execution_summary
                        }

                        tradeConstructionSummary={
                            replayData
                                ?.narrative_context
                                ?.trade_construction_summary
                        }

                        compact={
                            isPlaying
                        }

                        tradeCoaching={
                            replayData
                                ?.explanation_context
                                ?.trade_coaching
                        }

                    />
                )
            }

            {/* -------------------------------- */}
            {/* PAUSED MODE ANALYSIS */}
            {/* -------------------------------- */}

            {

                replayData &&

                !isPlaying && (

                    <>
                        {/* -------------------------------- */}
                        {/* MARKET CONTEXT */}
                        {/* -------------------------------- */}

                        {
                            FEATURES.marketBias && (

                                <MarketBiasCard
                                    marketContext={
                                        replayData.market_context
                                    }
                                />

                            )
                        }

                        {/* -------------------------------- */}
                        {/* TRADE PERMISSION */}
                        {/* -------------------------------- */}

                        {
                            FEATURES.tradePermission && (

                                <TradePermissionBanner
                                    tradePermission={
                                        replayData
                                            .execution_control
                                            .trade_permission
                                    }
                                    executionAllowed={
                                        replayData
                                            .execution_control
                                            .execution_allowed
                                    }
                                />

                            )
                        }

                        {/* -------------------------------- */}
                        {/* RELATIVE STRENGTH */}
                        {/* -------------------------------- */}

                        {
                            FEATURES.relativeStrength && (

                                <RelativeStrengthBadge
                                    rsValue={
                                        replayData
                                            .stock_selection_context
                                            .rs_value
                                    }
                                    tradable={
                                        replayData
                                            .stock_selection_context
                                            .tradable
                                    }
                                />

                            )
                        }

                        {/* -------------------------------- */}
                        {/* STRATEGY CONTEXT */}
                        {/* -------------------------------- */}

                        {
                            FEATURES.strategyPanel && (

                                <StrategyContextPanel
                                    strategyUsed={
                                        replayData
                                            .trade_construction
                                            .strategy_used
                                    }
                                    structureValid={
                                        replayData
                                            .trade_construction
                                            .structure_valid
                                    }
                                    reason={
                                        replayData
                                            .stock_selection_context
                                            .reason
                                    }
                                    strategySummary={
                                        replayData
                                            .narrative_context
                                            .strategy_summary
                                    }
                                    strategyExplanation={
                                        replayData
                                            .explanation_context
                                            .strategy_explanations
                                    }
                                />

                            )
                        }

                        {/* -------------------------------- */}
                        {/* NIFTY RELATIONSHIP PANEL */}
                        {/* -------------------------------- */}

                        {
                            FEATURES.niftyRelationship && (

                                <NIFTYRelationshipPanel
                                    niftyRelationshipAnalysis={
                                        replayData
                                            ?.explanation_context
                                            ?.nifty_relationship_analysis
                                    }
                                />

                            )
                        }

                        {/* -------------------------------- */}
                        {/* TIMELINE NARRATION PANEL */}
                        {/* -------------------------------- */}
                        {
                            FEATURES.timelinePanel && (

                                <TimelineNarrationPanel
                                    timelineNarration={
                                        replayData
                                            ?.explanation_context
                                            ?.timeline_narration
                                    }
                                    currentCandleIndex={
                                        currentCandleIndex
                                    }
                                    compact={false}
                                    onJumpToCandle={
                                        jumpToCandle
                                    }
                                />

                            )
                        }


                    </>
                )
            }


        </div >

    );

}
