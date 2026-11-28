//IntradayTradeStockAnalyser/frontend/services/replayApi.ts

import {
    ReplayData,
    ReplayCoachStartResponse
} from "../types/replay";

const BASE_URL =
    "http://127.0.0.1:8003";

export type ReplayTrade = { trade_id: number; plan_id: number; direction: string; entry_timestamp: string; exit_timestamp: string | null; position_status: "OPEN" | "COMPLETED" };
export async function fetchReplayTrades(date: string, stock: string): Promise<ReplayTrade[]> {
    const response = await fetch(`${BASE_URL}/api/v1/replay/trades?trade_date=${encodeURIComponent(date)}&stock=${encodeURIComponent(stock)}`, { cache: "no-store" });
    if (!response.ok) throw new Error("Unable to load trades for this stock and date.");
    return (await response.json()).trades;
}

type ReplayApiResponse = {

    status: string;

    replay_data: ReplayData;
};

type StockFetchResponse = {
    status: string;
    message: string;
    data?: { replay_ready?: boolean };
};

export async function fetchReplayStockCandles(tradeDate: string, symbol: string): Promise<void> {
    const response = await fetch(`${BASE_URL}/api/v1/replay/stock-candles/fetch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ trade_date: tradeDate, symbol }),
        cache: "no-store"
    });
    const data: StockFetchResponse = await response.json();
    if (!response.ok || data.status !== "success" || !data.data?.replay_ready) {
        throw new Error(data.message || "Failed to fetch historical stock data");
    }
}

export async function fetchReplayData(
    tradeDate: string,
    stock: string,
    tradeId?: number
): Promise<ReplayData> {

    const url =
        `${BASE_URL}/api/v1/replay` +
        `?trade_date=${tradeDate}` +
        `&stock=${encodeURIComponent(stock)}` + (tradeId ? `&trade_id=${tradeId}` : "");

    console.log(
        "[Replay API] Fetch URL:",
        url
    );

    const response = await fetch(
        url,
        {
            method: "GET",
            cache: "no-store"
        }
    );

    if (!response.ok) {

        throw new Error(
            "Failed to fetch replay data"
        );
    }

    const data:
        ReplayApiResponse =
        await response.json();

    console.log(
        "[Replay API] Raw Response:",
        data
    );

    if (
        data.status !== "success"
    ) {

        throw new Error(
            "Replay API returned error status"
        );
    }

    console.log(
        "[Replay API] Replay Data Keys:",
        Object.keys(
            data.replay_data
        )
    );

    console.log(
        "[Replay API] Market Events Count:",
        data.replay_data
            .market_events?.length || 0
    );

    console.log(
        "[Replay API] First Market Event:",
        data.replay_data
            .market_events?.[0]
    );

    return data.replay_data;
}

export async function startReplayCoach(tradeDate: string, stock: string, signal?: AbortSignal, tradeId?: number): Promise<ReplayCoachStartResponse> {
    const response = await fetch(
        `${BASE_URL}/api/v1/replay/coach/start?trade_date=${encodeURIComponent(tradeDate)}&stock=${encodeURIComponent(stock)}${tradeId ? `&trade_id=${tradeId}` : ""}`,
        { method: "POST", cache: "no-store", signal }
    );
    const data = await response.json();
    if (!response.ok || data.status !== "success") {
        const messages: Record<string, string> = {
            OPENAI_NOT_CONFIGURED: "Coach analysis is not configured on the backend.",
            OPENAI_TIMEOUT: "Coach analysis took too long. Please try again.",
            OPENAI_API_FAILED: "Coach analysis could not be generated. Please try again.",
            INVALID_COACH_RESPONSE: "Coach returned an invalid analysis response.",
        };
        if (data.status === "coach_context_invalid") throw new Error("Coach analysis is unavailable because the Replay evidence is incomplete.");
        throw new Error(messages[data.error_code] || "Coach analysis could not be generated. Please try again.");
    }
    return data as ReplayCoachStartResponse;
}

async function coachJson<T>(url: string, init?: RequestInit): Promise<T> {
    const response = await fetch(`${BASE_URL}${url}`, { cache: "no-store", ...init });
    const data = await response.json();
    if (!response.ok || data.status !== "success") throw new Error(data.message || "Coach conversation is unavailable.");
    return data as T;
}
export function getReplayCoachMessages(analysisId: number) {
    return coachJson<import("../types/replay").ReplayCoachConversationResponse>(`/api/v1/replay/coach/analyses/${analysisId}/messages`);
}
export function askReplayCoachQuestion(analysisId: number, request: import("../types/replay").ReplayCoachQuestionRequest) {
    return coachJson<import("../types/replay").ReplayCoachQuestionResponse>(`/api/v1/replay/coach/analyses/${analysisId}/messages`, { method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(request) });
}
export function saveReplayCoachMessageFeedback(assistantMessageId: number, request: import("../types/replay").ReplayCoachFeedbackRequest) {
    return coachJson<{status:"success";feedback:import("../types/replay").ReplayCoachFeedback}>(`/api/v1/replay/coach/messages/${assistantMessageId}/feedback`, { method:"PUT", headers:{"Content-Type":"application/json"}, body:JSON.stringify(request) });
}
