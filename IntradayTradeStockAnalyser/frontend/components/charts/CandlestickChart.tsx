//IntradayTradeStockAnalyser/frontend/components/charts/CandlestickChart.tsx
"use client";

import {
    createChart,
    UTCTimestamp,
    ColorType,
    CandlestickSeries,
    createSeriesMarkers,
    HistogramSeries,
    Coordinate,
} from "lightweight-charts";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { Candle } from "../../types/candle";
import { ExecutedTrade, MarketEvent } from "../../types/replay";
import type {
    LiveTradePlan,
} from "../live/LiveTradePlanPanel";

type Props = {
    candles: Candle[];
    marketEvents?: MarketEvent[];
    title: string;
    onCrosshairMove?: (timestamp: number | null) => void;
    synchronizedTimestamp?: number | null;
    currentCandleIndex?: number;
    onCandleSelect?: (index: number) => void;
    showTimeline?: boolean;
    tradePlans?: LiveTradePlan[];
    executedTrade?: ExecutedTrade;
    executionHistory?: import("../../types/replay").ExecutionEvent[];

    // -----------------------------------
    // Chart Mode
    // -----------------------------------

    mode?: "live" | "replay";
    marketContext?: MarketContext | null;
    headerAccessory?: ReactNode;
};

type MarketContext = {
    current_price?: number | null;
    vwap?: { value?: number | null; distance?: number | null } | null;
    orb?: { high?: number | null; low?: number | null } | null;
    nearest_active_support?: { zone_high?: number | null } | null;
    nearest_active_resistance?: { zone_low?: number | null } | null;
};

type MarketContextLevel = {
    key: string;
    label: string;
    price: number;
    color: string;
    distance?: number | null;
    anchorY: Coordinate;
    labelY: number;
};

const EMPTY_MARKET_EVENTS: MarketEvent[] = [];
const LIVE_CONTEXT_RAIL_WIDTH = 220;
const LIVE_METADATA_ROW_GAP = 22;
const LIVE_METADATA_TIME_BOTTOM = 16;
const LIVE_METADATA_BOTTOM_MARGIN = 0.29;

// -----------------------------------
// LIVE CANDLE METADATA HELPERS
// -----------------------------------

function formatVolume(volume: number): string {

    if (!Number.isFinite(volume)) {
        return "0";
    }

    if (volume >= 1_000_000) {
        return `${(volume / 1_000_000).toFixed(2)}M`;
    }

    if (volume >= 1_000) {
        return `${(volume / 1_000).toFixed(0)}K`;
    }

    return volume.toString();
}


function calculateVolumeChange(
    candles: Candle[],
    index: number
): number | null {

    if (index === 0) {
        return null;
    }

    const currentVolume =
        Number(candles[index]?.volume);

    const previousVolume =
        Number(candles[index - 1]?.volume);

    if (
        !Number.isFinite(currentVolume) ||
        !Number.isFinite(previousVolume) ||
        previousVolume === 0
    ) {
        return null;
    }

    return (
        ((currentVolume - previousVolume) /
            previousVolume) *
        100
    );
}

type LiveMetadataItem = {

    key: string;

    x: Coordinate;

    top: number;

    high: number;

    low: number;

    close: number;

    range: number;

    bodyCenterY: number;

    volume: number;

    volumeChange: number | null;

    highY: Coordinate;

    lowY: Coordinate;
};

type LifecycleSegmentItem = {
    key: string;
    left: number;
    width: number;
    color: string;
};

function LiveCandleMetadata({
    metadata,
    showStockCandleDetails,
}: {
    metadata: LiveMetadataItem[];
    showStockCandleDetails: boolean;
}) {
    if (!metadata.length) {
        return null;
    }

    return (
        <div
            className="
                pointer-events-none
                absolute
                inset-0
                z-10
            "
        >
            {metadata.map((item) => (
                <div
                    key={item.key}
                    className="
                        absolute
                        text-[14px]
                        leading-none
                        whitespace-nowrap
                        text-slate-950
                        text-center
                        font-black
                        tracking-tight
                    "
                    style={{
                        left: `${item.x}px`,
                        top: "0px",
                        height: "100%",
                        transform: "translateX(-50%)",
                    }}
                >
                    <div
                        className="absolute"
                        style={{
                            top: `${item.highY - 11 - Math.min(Math.max(Math.abs(item.lowY - item.highY) * 0.15, 4), 12)}px`,
                            left: "50%",
                            transform: "translateX(-50%)",
                            textShadow: "0 1px 1px #FFFFFF, 0 -1px 1px #FFFFFF",
                        }}
                    >
                        {Number(item.high).toFixed(1)}
                    </div>

                    <div
                        className="absolute"
                        style={{
                            top: `${item.lowY + Math.min(Math.max(Math.abs(item.lowY - item.highY) * 0.15, 4), 12)}px`,
                            left: "50%",
                            transform: "translateX(-50%)",
                            textShadow: "0 1px 1px #FFFFFF, 0 -1px 1px #FFFFFF",
                        }}
                    >
                        {Number(item.low).toFixed(1)}
                    </div>

                    {showStockCandleDetails && (
                        <div
                            className="absolute"
                            style={{
                                top: `${item.bodyCenterY - 7}px`,
                                left: "50%",
                                transform: "translateX(-50%)",
                                textShadow: "0 1px 1px #FFFFFF, 0 -1px 1px #FFFFFF",
                            }}
                        >
                            {item.range.toFixed(1)}
                        </div>
                    )}

                    <div
                        className="
                            absolute
                            font-black
                        "
                        style={{
                            bottom: `${LIVE_METADATA_TIME_BOTTOM + LIVE_METADATA_ROW_GAP * 3}px`,
                            left: "50%",
                            transform: "translateX(-50%)",
                        }}
                    >
                        {formatVolume(item.volume)}
                    </div>

                    {item.volumeChange !== null && (
                        <div
                            className={`
                                absolute
                                font-medium
                                ${item.volumeChange > 0
                                    ? "text-green-400"
                                    : item.volumeChange < 0
                                        ? "text-red-400"
                                        : "text-gray-300"}
                            `}
                            style={{
                                bottom: `${LIVE_METADATA_TIME_BOTTOM + LIVE_METADATA_ROW_GAP * 2}px`,
                                left: "50%",
                                transform: "translateX(-50%)",
                            }}
                        >
                            {item.volumeChange > 0
                                ? `▲ ${Math.abs(item.volumeChange).toFixed(0)}%`
                                : item.volumeChange < 0
                                    ? `▼ ${Math.abs(item.volumeChange).toFixed(0)}%`
                                    : "— 0%"}
                        </div>
                    )}

                    <div
                        className="absolute"
                        style={{
                            bottom: `${LIVE_METADATA_TIME_BOTTOM + LIVE_METADATA_ROW_GAP}px`,
                            left: "50%",
                            transform: "translateX(-50%)",
                            textShadow: "0 1px 1px #FFFFFF, 0 -1px 1px #FFFFFF",
                        }}
                    >
                        C {Number(item.close).toFixed(1)}
                    </div>

                </div>
            ))}
        </div>
    );
}

function MarketContextLevelOverlay({ levels }: { levels: MarketContextLevel[] }) {
    if (!levels.length) return null;

    return <div className="pointer-events-none absolute inset-0 z-30 overflow-hidden">
        {levels.map((level) => <div key={level.key} className="absolute right-0 border-t border-dashed" style={{ top: `${level.anchorY}px`, width: `${LIVE_CONTEXT_RAIL_WIDTH}px`, borderColor: level.color }}>
            <div className="absolute right-2 rounded bg-white/95 px-1.5 py-0.5 text-[12px] font-sans font-bold leading-none shadow-sm" style={{ top: `${level.labelY - level.anchorY}px`, transform: "translateY(-50%)", color: level.color }}>
                {level.label} {level.price.toFixed(1)}
            </div>
        </div>)}
    </div>;
}
// -----------------------------------
// IST SAFE TIMESTAMP
// -----------------------------------

function createISTTimestamp(dateTime: string): number {

    const match = dateTime
        .trim()
        .match(
            /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/
        );

    if (!match) {
        throw new Error(
            `Invalid candle timestamp format: ${dateTime}`
        );
    }

    const [
        ,
        year,
        month,
        day,
        hours,
        minutes,
        seconds = "0",
    ] = match;

    return Math.floor(
        Date.UTC(
            Number(year),
            Number(month) - 1,
            Number(day),
            Number(hours),
            Number(minutes),
            Number(seconds)
        ) / 1000
    );
}

export default function CandlestickChart({
    candles,
    marketEvents: providedMarketEvents,
    title,
    onCrosshairMove,
    synchronizedTimestamp,
    currentCandleIndex,
    onCandleSelect,
    showTimeline = true,
    tradePlans = [],
    executedTrade,
    executionHistory = [],
    mode = "replay",
    marketContext,
    headerAccessory,
}: Props) {
    const chartContainerRef = useRef<HTMLDivElement | null>(null);
    const marketEvents = providedMarketEvents ?? EMPTY_MARKET_EVENTS;
    const isStockChart = providedMarketEvents !== undefined;

    // -----------------------------------
    // Live Metadata Position State
    // -----------------------------------

    const [liveMetadata, setLiveMetadata] = useState<LiveMetadataItem[]>([]);
    const [lifecycleSegments, setLifecycleSegments] =
        useState<LifecycleSegmentItem[]>([]);
    const [marketContextLevels, setMarketContextLevels] = useState<MarketContextLevel[]>([]);

    // -----------------------------------
    // Hover State
    // -----------------------------------

    const [hoverData, setHoverData] = useState<any>(null);
    const [hoveredEvent, setHoveredEvent] = useState<MarketEvent | null>(null);
    const [tooltipPosition, setTooltipPosition] = useState({ x: 0, y: 0 });

    // -----------------------------------
    // Event Hover Debug
    // -----------------------------------

    useEffect(() => {
        console.log("[EVENT HOVER STATE]", hoveredEvent);
    }, [hoveredEvent]);

    // Keep the latest candle's OHLC summary visible before the user hovers
    // the chart. Crosshair movement continues to replace it with the candle
    // under the pointer.
    useEffect(() => {
        const latestCandle = candles[candles.length - 1];

        if (!latestCandle) {
            setHoverData(null);
            return;
        }

        setHoverData({
            time: latestCandle.time,
            open: latestCandle.open,
            high: latestCandle.high,
            low: latestCandle.low,
            close: latestCandle.close,
            volume: latestCandle.volume,
        });
    }, [candles]);

    // -----------------------------------
    // Synchronized Hover Effect
    // -----------------------------------

    useEffect(() => {
        if (synchronizedTimestamp === null) {
            return;
        }

        const matchedCandle = candles.find((candle) => {
            const convertedTimestamp = createISTTimestamp(candle.time);
            return convertedTimestamp === synchronizedTimestamp;
        });

        if (!matchedCandle) {
            return;
        }

        setHoverData({
            time: matchedCandle.time,
            open: matchedCandle.open,
            high: matchedCandle.high,
            low: matchedCandle.low,
            close: matchedCandle.close,
            volume: matchedCandle.volume,
        });
    }, [synchronizedTimestamp, candles]);

    useEffect(() => {
        if (!chartContainerRef.current) {
            return;
        }

        // -----------------------------------
        // Create chart
        // -----------------------------------

        const chart = createChart(chartContainerRef.current, {
            width: chartContainerRef.current.clientWidth,
            height: 400,
            layout: {
                background: { type: ColorType.Solid, color: "#FFFFFF" },
                textColor: "#111827",
                fontSize: 13,
                fontFamily: "Arial Black, Arial, sans-serif",
            },
            grid: {
                vertLines: { color: "#E5E7EB" },
                horzLines: { color: "#E5E7EB" },
            },
            crosshair: { mode: 1 },
            handleScroll: {
                mouseWheel: mode !== "live",
            },
            handleScale: {
                mouseWheel: mode !== "live",
            },
            rightPriceScale: {
                borderColor: "#CBD5E1",
                visible: mode !== "live",
            },
            timeScale: {
                visible: showTimeline,
                borderColor: "#CBD5E1",
                timeVisible: true,
                secondsVisible: false,
                rightOffset: mode === "live" ? 2 : 0,
            rightOffsetPixels: mode === "live" ? LIVE_CONTEXT_RAIL_WIDTH : undefined,
            },
        });

        // -----------------------------------
        // Candlestick series
        // -----------------------------------

        const candleSeries = chart.addSeries(CandlestickSeries, {
            upColor: "#22C55E",
            downColor: "#EF4444",
            borderVisible: false,
            wickUpColor: "#22C55E",
            wickDownColor: "#EF4444",
        });

        // Keep the Live-only candle plot above the four metadata rows. This
        // reserves fixed visual space without changing candle data or chart height.
        if (mode === "live") {
            candleSeries.priceScale().applyOptions({
                scaleMargins: {
                    top: 0.05,
                    bottom: LIVE_METADATA_BOTTOM_MARGIN,
                },
            });
        }

        // -----------------------------------
        // Volume series
        // -----------------------------------

        const volumeSeries = chart.addSeries(HistogramSeries, {
            priceFormat: { type: "volume" },
            priceScaleId: "",
            color: "#3B82F6",
        });
        volumeSeries.priceScale().applyOptions({

            scaleMargins: {

                top: 0.78,

                bottom: 0,
            },
        });

        // -----------------------------------
        // Format candle data
        // -----------------------------------

        const formattedCandles = candles.map((candle) => ({
            time: createISTTimestamp(
                candle.time
            ) as UTCTimestamp,

            open: candle.open,

            high: candle.high,

            low: candle.low,

            close: candle.close,
        }));

        // -----------------------------------
        // Format volume data
        // -----------------------------------

        const formattedVolume = candles.map((candle) => ({
            time: createISTTimestamp(candle.time) as UTCTimestamp,
            value: candle.volume,
            color: candle.close >= candle.open ? "#26a69a" : "#ef5350",
        }));

        // -----------------------------------
        // Set chart data
        // -----------------------------------

        candleSeries.setData(formattedCandles);
        if (mode !== "live") {
            volumeSeries.setData(formattedVolume);
        }

        // Live candles need a deliberately tight price window. The default
        // autoscale reserves more room than this compact view can afford,
        // making nearby levels (for example 986 and 988) look almost equal.
        if (mode === "live" && formattedCandles.length > 0) {
            const lows = formattedCandles.map((candle) => Number(candle.low));
            const highs = formattedCandles.map((candle) => Number(candle.high));
            const lowestPrice = Math.min(...lows);
            const highestPrice = Math.max(...highs);
            const priceRange = highestPrice - lowestPrice;
            const pricePadding = Math.max(priceRange * 0.06, 0.25);

            candleSeries.priceScale().setVisibleRange({
                from: lowestPrice - pricePadding,
                to: highestPrice + pricePadding,
            });
        }
        // -----------------------------------
        // Replay Auto Follow
        // -----------------------------------

        chart.timeScale().scrollToRealTime();
        // -----------------------------------
        // Create Event Markers
        // -----------------------------------

        if (
            marketEvents &&
            marketEvents.length > 0
        ) {
            // -----------------------------------
            // Group Events By Candle
            // -----------------------------------

            const eventsByCandle =
                new Map<
                    number,
                    MarketEvent[]
                >();

            marketEvents.forEach(
                (event) => {

                    if (
                        event.candle_index === undefined ||
                        event.candle_index === null
                    ) {
                        return;
                    }

                    const existingEvents =
                        eventsByCandle.get(
                            event.candle_index
                        ) || [];

                    existingEvents.push(
                        event
                    );

                    eventsByCandle.set(
                        event.candle_index,
                        existingEvents
                    );
                }
            );

            const markers =

                Array.from(
                    eventsByCandle.entries()
                )

                    .map(

                        ([

                            candleIndex,

                            candleEvents

                        ]) => {

                            const matchingCandle =
                                formattedCandles[
                                candleIndex
                                ];

                            if (
                                !matchingCandle
                            ) {

                                return null;
                            }

                            const eventCount =
                                candleEvents.length;

                            const isActiveReplayEvent =

                                currentCandleIndex !== undefined &&

                                candleIndex ===
                                currentCandleIndex;

                            return {

                                time:
                                    matchingCandle.time,

                                position:
                                    "aboveBar" as const,

                                color:

                                    isActiveReplayEvent

                                        ? "#00E5FF"

                                        : "#f59e0b",

                                shape:
                                    "square" as const,

                                text:

                                    eventCount > 1

                                        ? `★${eventCount}`

                                        : "★",
                            };
                        }
                    )

                    .filter(Boolean);

            console.log(
                "[FIRST CANDLE TIME]",
                formattedCandles[0]
            );


            console.log(
                "[FIRST MARKER TIME]",
                markers[0]
            );

            console.log(
                "[MARKERS APPLIED]",
                markers
            );
            const matchingCandleCheck =
                formattedCandles.find(
                    (
                        candle
                    ) =>
                        candle.time ===
                        markers[0]?.time
                );

            console.log(
                "[MATCHING CANDLE]",
                matchingCandleCheck
            );
            createSeriesMarkers(
                candleSeries,
                markers as any
            );
        }

        if (isStockChart && executedTrade) {
            const markerTimeFor = (timestamp: string) => {
                const executionTimestamp = createISTTimestamp(timestamp);

                return [...formattedCandles]
                    .reverse()
                    .find((candle) => Number(candle.time) <= executionTimestamp)
                    ?.time;
            };

            const entryTime = markerTimeFor(executedTrade.entry_timestamp);
            const exitTime = executedTrade.exit_timestamp
                ? markerTimeFor(executedTrade.exit_timestamp)
                : undefined;

            // Same-candle fills stay separate markers in their Journal sequence.
            const executionMarkers = executionHistory.length ? [...executionHistory]
                .sort((left, right) => left.execution_timestamp.localeCompare(right.execution_timestamp) || left.sequence - right.sequence)
                .map((event) => {
                const time = markerTimeFor(event.execution_timestamp);
                const isExit = event.event_type === "EXIT";
                return time && { time, position: isExit ? "aboveBar" as const : "belowBar" as const,
                    color: isExit ? "#EF4444" : event.event_type === "ADD" ? "#F59E0B" : "#22C55E",
                    shape: isExit ? "arrowDown" as const : "arrowUp" as const,
                    // The Journal sequence is the shared pointer to the detailed Position executions row.
                    // Keep the event semantics in the marker itself; only its permanent label is compact.
                    text: `#${event.sequence}` };
            }).filter(Boolean) : [
                entryTime && {
                    time: entryTime,
                    position: "belowBar" as const,
                    color: "#22C55E",
                    shape: "arrowUp" as const,
                    text: "#1",
                },
                exitTime && executedTrade.exit_price !== null && {
                    time: exitTime,
                    position: "aboveBar" as const,
                    color: "#EF4444",
                    shape: "arrowDown" as const,
                    text: "#2",
                },
            ].filter(Boolean);

            if (executionMarkers.length) {
                createSeriesMarkers(candleSeries, executionMarkers as any);
            }
        }

        // -----------------------------------
        // Crosshair Hover (named handler for proper cleanup)
        // -----------------------------------

        const handleCrosshairMove = (param) => {
            if (!param || !param.time || !param.point) {
                setHoverData(null);
                setHoveredEvent(null);
                return;
            }

            const candleData = param.seriesData.get(candleSeries) as any;
            if (!candleData) {
                setHoverData(null);
                setHoveredEvent(null);
                return;
            }
            // -----------------------------------
            // Selected Candle Index
            // -----------------------------------

            const candleIndex = candles.findIndex((c) => {

                return (
                    createISTTimestamp(c.time) ===
                    Number(param.time)
                );
            });


            const matchedCandle = candles.find((c) => {

                return (
                    createISTTimestamp(c.time) ===
                    Number(param.time)
                );
            });

            setHoverData({
                ttime: matchedCandle?.time,
                open: candleData.open,
                high: candleData.high,
                low: candleData.low,
                close: candleData.close,
                volume: matchedCandle?.volume
            });

            if (onCrosshairMove) {
                onCrosshairMove(Number(param.time));
            }

            const mouseX = param.point.x;
            const mouseY = param.point.y;

            const matchedEvent = marketEvents.find((event) => {
                if (
                    typeof event.trade_date !== "string" ||
                    !event.trade_date.trim() ||
                    typeof event.candle_time !== "string" ||
                    !event.candle_time.trim()
                ) {
                    return false;
                }

                const eventTimestamp = createISTTimestamp(
                    `${event.trade_date} ${event.candle_time}`
                );

                const markerX = chart.timeScale().timeToCoordinate(eventTimestamp as any);
                if (markerX === null) {
                    return false;
                }

                const candle = candles.find((c) => {
                    const candleTimestamp = createISTTimestamp(c.time);
                    return candleTimestamp === eventTimestamp;
                });

                if (!candle) {
                    return false;
                }

                const markerY = candleSeries.priceToCoordinate(candle.high);
                if (markerY === null) {
                    return false;
                }

                const distanceX = Math.abs(mouseX - markerX);
                const distanceY = Math.abs(mouseY - markerY);

                return distanceX < 12 && distanceY < 12;
            });

            if (matchedEvent) {
                console.log("[EVENT DETECTED]", matchedEvent);
                setHoveredEvent(matchedEvent);
                setTooltipPosition({ x: param.point.x, y: param.point.y });
            } else {
                setHoveredEvent(null);
            }
        };

        chart.subscribeCrosshairMove(handleCrosshairMove);
        // -----------------------------------
        // Candle Click Selection
        // -----------------------------------

        const handleChartClick = (
            param: any
        ) => {

            if (
                !param.time ||
                !onCandleSelect
            ) {
                return;
            }

            const candleIndex =
                candles.findIndex(

                    (candle) =>

                        createISTTimestamp(
                            candle.time
                        ) ===
                        Number(param.time)
                );

            if (
                candleIndex !== -1
            ) {

                console.log(
                    "[CLICKED CANDLE]",
                    candleIndex
                );

                onCandleSelect(
                    candleIndex
                );
            }
        };

        chart.subscribeClick(
            handleChartClick
        );

        // -----------------------------------
        // Fit content
        // -----------------------------------

        chart.timeScale().fitContent();

        const updateLiveMetadata = () => {
            const nextLiveMetadata: LiveMetadataItem[] = candles
                .map((candle, index) => {
                    const timestamp = createISTTimestamp(candle.time) as UTCTimestamp;
                    const x = chart.timeScale().timeToCoordinate(timestamp);
                    const highY = candleSeries.priceToCoordinate(Number(candle.high));
                    const lowY = candleSeries.priceToCoordinate(Number(candle.low));
                    const openY = candleSeries.priceToCoordinate(Number(candle.open));
                    const closeY = candleSeries.priceToCoordinate(Number(candle.close));

                    if (
                        x === null ||
                        highY === null ||
                        lowY === null ||
                        openY === null ||
                        closeY === null
                    ) {
                        return null;
                    }

                    const range = Number(candle.high) - Number(candle.low);
                    const volumeChange = calculateVolumeChange(candles, index);
                    const bodyCenterY = (openY + closeY) / 2;

                    return {
                        key: `${candle.time}-${index}`,
                        x,
                        top: highY - 18,
                        high: Number(candle.high),
                        low: Number(candle.low),
                        close: Number(candle.close),
                        range,
                        bodyCenterY,
                        volume: Number(candle.volume),
                        volumeChange,
                        highY,
                        lowY,
                    };
                })
                .filter((item): item is LiveMetadataItem => item !== null);

            setLiveMetadata(nextLiveMetadata);
        };

        const updateMarketContextLevels = () => {
            if (mode !== "live" || !marketContext) {
                setMarketContextLevels([]);
                return;
            }

            const availableLevels: MarketContextLevel[] = [
                { key: "resistance", label: "Resistance", price: marketContext.nearest_active_resistance?.zone_low, color: "#DC2626" },
                { key: "orb-high", label: "ORB High", price: marketContext.orb?.high, color: "#D97706" },
                { key: "vwap", label: "VWAP", price: marketContext.vwap?.value, distance: marketContext.vwap?.distance, color: "#7C3AED" },
                { key: "current", label: "CURRENT", price: marketContext.current_price, color: "#0891B2" },
                { key: "orb-low", label: "ORB Low", price: marketContext.orb?.low, color: "#D97706" },
                { key: "support", label: "Support", price: marketContext.nearest_active_support?.zone_high, color: "#16A34A" },
            ].flatMap((level) => {
                if (typeof level.price !== "number" || !Number.isFinite(level.price)) return [];
                const anchorY = candleSeries.priceToCoordinate(level.price);
                return anchorY === null ? [] : [{ ...level, price: level.price, anchorY, labelY: Number(anchorY) }];
            }).sort((left, right) => left.anchorY - right.anchorY);

            const minimumLabelGap = 22;
            for (let index = 1; index < availableLevels.length; index += 1) {
                availableLevels[index].labelY = Math.max(availableLevels[index].anchorY, availableLevels[index - 1].labelY + minimumLabelGap);
            }
            const maximumLabelY = (chartContainerRef.current?.clientHeight ?? 400) - 12;
            const overflow = availableLevels.length
                ? Math.max(0, availableLevels[availableLevels.length - 1].labelY - maximumLabelY)
                : 0;
            if (overflow) availableLevels.forEach((level) => { level.labelY -= overflow; });
            setMarketContextLevels(availableLevels);
        };

        const updateLifecycleSegments = () => {
            if (
                mode !== "live" ||
                !isStockChart ||
                !candles.length ||
                !tradePlans.length
            ) {
                setLifecycleSegments([]);
                return;
            }

            const visibleStart =
                createISTTimestamp(candles[0].time);
            const visibleEnd =
                createISTTimestamp(candles[candles.length - 1].time);

            const createSegment = (
                key: string,
                startTime: string,
                endTime: string,
                color: string
            ): LifecycleSegmentItem | null => {
                let startTimestamp: number;
                let endTimestamp: number;

                try {
                    startTimestamp = createISTTimestamp(startTime);
                    endTimestamp = createISTTimestamp(endTime);
                } catch {
                    return null;
                }

                if (
                    endTimestamp < visibleStart ||
                    startTimestamp > visibleEnd
                ) {
                    return null;
                }

                const clippedStart =
                    Math.max(startTimestamp, visibleStart);
                const clippedEnd =
                    Math.min(endTimestamp, visibleEnd);

                const startX =
                    chart
                        .timeScale()
                        .timeToCoordinate(clippedStart as UTCTimestamp);
                const endX =
                    chart
                        .timeScale()
                        .timeToCoordinate(clippedEnd as UTCTimestamp);

                if (startX === null || endX === null) {
                    return null;
                }

                // Extend from the centre of the first candle cell to the
                // centre of the last so both endpoint timestamps are colored.
                const firstCandleX = candles.length > 1
                    ? chart.timeScale().timeToCoordinate(
                        createISTTimestamp(candles[0].time) as UTCTimestamp
                    )
                    : null;
                const secondCandleX = candles.length > 1
                    ? chart.timeScale().timeToCoordinate(
                        createISTTimestamp(candles[1].time) as UTCTimestamp
                    )
                    : null;
                const measuredCellWidth =
                    firstCandleX !== null && secondCandleX !== null
                        ? Math.abs(secondCandleX - firstCandleX)
                        : 36;
                const cellWidth = Math.max(
                    18,
                    Math.min(
                        measuredCellWidth,
                        48
                    )
                );
                const left = Math.min(startX, endX) - cellWidth / 2;
                const width = Math.max(
                    Math.abs(endX - startX) + cellWidth,
                    cellWidth
                );

                return {
                    key,
                    left,
                    width,
                    color,
                };
            };

            const nextLifecycleSegments =
                tradePlans
                    .flatMap((plan) => {
                        const currentCandleTime =
                            candles[candles.length - 1].time;

                        if (plan.status === "ACTIVE") {
                            return [
                                createSegment(
                                    `${plan.id}-active`,
                                    plan.decisionTime,
                                    currentCandleTime,
                                    "#FACC15"
                                ),
                            ];
                        }

                        if (plan.status === "CANCELLED") {
                            if (!plan.cancelledAt) {
                                return [];
                            }

                            return [
                                createSegment(
                                    `${plan.id}-cancelled`,
                                    plan.decisionTime,
                                    plan.cancelledAt,
                                    "#EF4444"
                                ),
                            ];
                        }

                        if (plan.status === "EXECUTED") {
                            if (!plan.executedAt) {
                                return [];
                            }

                            return [
                                createSegment(
                                    `${plan.id}-planned`,
                                    plan.decisionTime,
                                    plan.executedAt,
                                    "#FACC15"
                                ),
                                createSegment(
                                    `${plan.id}-executed`,
                                    plan.executedAt,
                                    currentCandleTime,
                                    "#3B82F6"
                                ),
                            ];
                        }

                        if (plan.status === "EXITED") {
                            if (
                                !plan.executedAt ||
                                !plan.exitedAt
                            ) {
                                return [];
                            }

                            return [
                                createSegment(
                                    `${plan.id}-planned`,
                                    plan.decisionTime,
                                    plan.executedAt,
                                    "#FACC15"
                                ),
                                createSegment(
                                    `${plan.id}-exited`,
                                    plan.executedAt,
                                    plan.exitedAt,
                                    "#3B82F6"
                                ),
                            ];
                        }

                        return [];
                    })
                    .filter(
                        (segment): segment is LifecycleSegmentItem =>
                            segment !== null
                    );

            setLifecycleSegments(nextLifecycleSegments);
        };

        const updateLiveOverlays = () => {
            updateLiveMetadata();
            updateLifecycleSegments();
            updateMarketContextLevels();
        };

        let metadataAnimationFrame =
            requestAnimationFrame(updateLiveOverlays);

        // -----------------------------------
        // Resize handling
        // -----------------------------------

        const handleResize = () => {
            if (!chartContainerRef.current) {
                return;
            }
            chart.applyOptions({ width: chartContainerRef.current.clientWidth });
            cancelAnimationFrame(metadataAnimationFrame);
            metadataAnimationFrame = requestAnimationFrame(updateLiveOverlays);
        };

        window.addEventListener("resize", handleResize);

        // -----------------------------------
        // Cleanup
        // -----------------------------------

        return () => {

            window.removeEventListener(
                "resize",
                handleResize
            );

            chart.unsubscribeCrosshairMove(
                handleCrosshairMove
            );

            chart.unsubscribeClick(
                handleChartClick
            );

            cancelAnimationFrame(metadataAnimationFrame);

            chart.remove();
        };
    }, [candles, marketEvents, mode, onCrosshairMove, synchronizedTimestamp, tradePlans, executedTrade, marketContext]);

    const summaryData = hoverData ?? candles[candles.length - 1];

    return (
        <div className="relative w-full h-full">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-sm font-semibold text-gray-300">
                <span>{title}</span>
                {headerAccessory}
            </div>
            {summaryData && (
                <div className="w-full">
                    <div
                        className="
                            mb-3
                            flex
                            flex-wrap
                            items-baseline
                            gap-x-7
                            gap-y-2
                            rounded-md
                            border
                            border-gray-800
                            bg-gray-900
                            px-4
                            py-2.5
                            text-gray-300
                        "
                    >
                        <div className="whitespace-nowrap text-sm font-semibold leading-5 text-white">{title}</div>

                        <div className="whitespace-nowrap text-xs leading-5">
                            O:
                            <span className="ml-1 text-sm font-semibold tabular-nums text-green-300">{summaryData.open}</span>
                        </div>

                        <div className="whitespace-nowrap text-xs leading-5">
                            H:
                            <span className="ml-1 text-sm font-semibold tabular-nums text-green-300">{summaryData.high}</span>
                        </div>

                        <div className="whitespace-nowrap text-xs leading-5">
                            L:
                            <span className="ml-1 text-sm font-semibold tabular-nums text-red-300">{summaryData.low}</span>
                        </div>

                        <div className="whitespace-nowrap text-xs leading-5">
                            C:
                            <span className="ml-1 text-sm font-semibold tabular-nums text-white">{summaryData.close}</span>
                        </div>

                        <div className="whitespace-nowrap text-xs leading-5">
                            Vol:
                            <span className="ml-1 text-sm font-semibold tabular-nums text-cyan-300">{summaryData.volume}</span>
                        </div>
                    </div>
                </div>
            )}

            <div className="relative">
                <div
                    ref={chartContainerRef}
                    className="relative h-[400px]"
                />

                {mode === "live" && (
                    <LiveCandleMetadata
                        metadata={liveMetadata}
                        showStockCandleDetails={isStockChart}
                    />
                )}

                {mode === "live" && <MarketContextLevelOverlay levels={marketContextLevels} />}

                {mode === "live" && isStockChart && lifecycleSegments.length > 0 && (
                    <div
                        className="
                            pointer-events-none
                            absolute
                            inset-0
                            z-20
                        "
                    >
                        {lifecycleSegments.map((segment) => (
                            <div
                                key={segment.key}
                                className="
                                    absolute
                                "
                                style={{
                                    left: `${segment.left}px`,
                                    width: `${segment.width}px`,
                                    bottom: "2px",
                                    height: "3px",
                                    backgroundColor: segment.color,
                                    opacity: 0.7,
                                    borderRadius: "2px",
                                }}
                            />
                        ))}
                    </div>
                )}

            </div>

            {hoveredEvent && tooltipPosition && (
                <div
                    className="
                        absolute
                        z-50
                        pointer-events-none
                        bg-zinc-900
                        border
                        border-zinc-700
                        rounded-lg
                        shadow-2xl
                        px-4
                        py-3
                        text-white
                        text-xs
                        min-w-65
                    "
                    style={{
                        left: tooltipPosition.x + 15,
                        top: tooltipPosition.y - 20,
                    }}
                >
                    <div
                        className="
                            mb-2
                            text-sm
                            font-semibold
                            text-cyan-400
                        "
                    >
                        {hoveredEvent.event_type}
                    </div>

                    <div
                        className="
                            mb-2
                            leading-relaxed
                            text-zinc-200
                        "
                    >
                        {hoveredEvent.explanation}
                    </div>

                    <div
                        className="
                            mb-2
                            italic
                            text-amber-300
                        "
                    >
                        {hoveredEvent.trading_implication}
                    </div>

                    <div
                        className="
                            mt-2
                            flex
                            justify-between
                            text-zinc-400
                        "
                    >
                        <span>Strength</span>
                        <span>{hoveredEvent.strength_score}</span>
                    </div>

                    <div
                        className="
                            mt-1
                            flex
                            justify-between
                            text-zinc-400
                        "
                    >
                        <span>NIFTY</span>
                        <span>{hoveredEvent.nifty_context_data?.direction}</span>
                    </div>
                </div>
            )}
        </div>
    );
}
