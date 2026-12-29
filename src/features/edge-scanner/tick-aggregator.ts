import { getSocketURL } from '@/components/shared';
import { VOLATILITY_MARKETS } from '@/constants/dcircles-markets';
import { getDigitDistribution } from '@/utils/digit-statistics';
import { getMarketPipSize, getPipSize } from '@/utils/market-pip-size';
import { computeDigitTrendsFromDigits, extractLastDigit } from './rules';
import type { MarketDigitStats } from './types';

interface MarketBuffer {
    symbol: string;
    label: string;
    shortLabel: string;
    pipSize: number;
    digits: number[];
    lastPrice: number | null;
    lastDigit: number | null;
    previousPercentages: number[] | null;
    subscriptionId: string | null;
    hasHistory: boolean;
    pendingTicks: Array<{ quote: number; pip_size?: number }>;
    stats: MarketDigitStats;
}

export type TickAggregatorListener = (
    snapshot: Record<string, MarketDigitStats>,
    updatedSymbol?: string
) => void;

export type TickConnectionListener = (connected: boolean, error?: string | null) => void;

const MAX_BUFFER_SIZE = 1000;

const FALLBACK_PIP_SIZES: Record<string, number> = {
    R_10: 3,
    R_25: 3,
    R_50: 4,
    R_75: 4,
    R_100: 2,
    '1HZ10V': 2,
    '1HZ15V': 3,
    '1HZ25V': 2,
    '1HZ30V': 3,
    '1HZ50V': 2,
    '1HZ75V': 2,
    '1HZ90V': 3,
    '1HZ100V': 2,
};

/**
 * Single shared WebSocket tick aggregator for all Volatility synthetic indices
 * (including 1s indices). Avoids duplicate subscriptions across EdgeScanner views.
 */
class EdgeScannerTickAggregator {
    private ws: WebSocket | null = null;
    private isRunning = false;
    private isConnected = false;
    private scanDepth = 100;
    private generation = 0;
    private reconnectAttempt = 0;
    private reconnectTimer: number | null = null;
    private reqIdCounter = 810_000_000;
    private buffers: Map<string, MarketBuffer> = new Map();
    private requestedSymbols: Set<string> = new Set();
    private listeners: Set<TickAggregatorListener> = new Set();
    private connectionListeners: Set<TickConnectionListener> = new Set();

    constructor() {
        this.initBuffers();
    }

    private initBuffers() {
        this.buffers.clear();
        for (const market of VOLATILITY_MARKETS) {
            const emptyPcts = new Array<number>(10).fill(0);
            const emptyTrends = new Array<'constant'>(10).fill('constant');
            this.buffers.set(market.value, {
                symbol: market.value,
                label: market.label,
                shortLabel: market.shortLabel,
                pipSize: FALLBACK_PIP_SIZES[market.value] ?? 2,
                digits: [],
                lastPrice: null,
                lastDigit: null,
                previousPercentages: null,
                subscriptionId: null,
                hasHistory: false,
                pendingTicks: [],
                stats: {
                    symbol: market.value,
                    label: market.label,
                    shortLabel: market.shortLabel,
                    pipSize: FALLBACK_PIP_SIZES[market.value] ?? 2,
                    lastPrice: null,
                    lastDigit: null,
                    tickCount: 0,
                    percentages: emptyPcts,
                    previousPercentages: emptyPcts,
                    trends: emptyTrends,
                    rankMap: {},
                    updatedAt: 0,
                },
            });
        }
    }

    public getSnapshot(): Record<string, MarketDigitStats> {
        const result: Record<string, MarketDigitStats> = {};
        this.buffers.forEach((buf, symbol) => {
            result[symbol] = buf.stats;
        });
        return result;
    }

    public getMarketStats(symbol: string): MarketDigitStats | null {
        return this.buffers.get(symbol)?.stats ?? null;
    }

    public getIsConnected(): boolean {
        return this.isConnected;
    }

    public getIsRunning(): boolean {
        return this.isRunning;
    }

    public getMarkets() {
        return VOLATILITY_MARKETS;
    }

    public subscribe(listener: TickAggregatorListener): () => void {
        this.listeners.add(listener);
        listener(this.getSnapshot());
        return () => {
            this.listeners.delete(listener);
        };
    }

    public subscribeConnection(listener: TickConnectionListener): () => void {
        this.connectionListeners.add(listener);
        listener(this.isConnected, null);
        return () => {
            this.connectionListeners.delete(listener);
        };
    }

    public setScanDepth(depth: number) {
        const clamped = Math.max(20, Math.min(MAX_BUFFER_SIZE, Math.round(depth)));
        if (clamped === this.scanDepth) return;
        this.scanDepth = clamped;

        // Recompute stats immediately from existing rolling buffers without reconnecting
        this.buffers.forEach(buf => {
            if (buf.digits.length > 0) {
                this.recomputeStats(buf, false);
            }
        });
        this.emitSnapshot();
    }

    public start(scanDepth?: number) {
        if (typeof scanDepth === 'number') {
            this.scanDepth = Math.max(20, Math.min(MAX_BUFFER_SIZE, Math.round(scanDepth)));
        }

        if (this.isRunning && this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
            return;
        }

        this.isRunning = true;
        this.connect();
    }

    public stop() {
        this.isRunning = false;
        this.generation += 1;
        this.clearReconnectTimer();
        this.forgetAllAndClose();
        this.isConnected = false;
        this.emitConnection(false, null);
    }

    private clearReconnectTimer() {
        if (this.reconnectTimer !== null) {
            window.clearTimeout(this.reconnectTimer);
            this.reconnectTimer = null;
        }
    }

    private forgetAllAndClose() {
        const socket = this.ws;
        if (socket && socket.readyState === WebSocket.OPEN) {
            this.buffers.forEach(buf => {
                if (buf.subscriptionId) {
                    try {
                        socket.send(JSON.stringify({ forget: buf.subscriptionId }));
                    } catch {
                        // ignore send errors during teardown
                    }
                    buf.subscriptionId = null;
                }
            });
            try {
                socket.send(JSON.stringify({ forget_all: 'ticks' }));
            } catch {
                // ignore
            }
        }

        this.buffers.forEach(buf => {
            buf.subscriptionId = null;
            buf.hasHistory = false;
            buf.pendingTicks = [];
        });
        this.requestedSymbols.clear();
        this.ws = null;

        if (socket) {
            try {
                socket.close();
            } catch {
                // ignore
            }
        }
    }

    private async connect() {
        this.generation += 1;
        const currentGen = this.generation;
        this.clearReconnectTimer();
        this.forgetAllAndClose();

        try {
            const socketUrl = await getSocketURL();
            if (!this.isRunning || currentGen !== this.generation) return;

            const ws = new WebSocket(socketUrl);
            this.ws = ws;

            ws.addEventListener('open', () => {
                if (!this.isRunning || currentGen !== this.generation || this.ws !== ws) return;
                this.reconnectAttempt = 0;
                this.isConnected = true;
                this.emitConnection(true, null);

                // Resolve exact pip sizes first
                ws.send(
                    JSON.stringify({
                        active_symbols: 'brief',
                        req_id: this.reqIdCounter++,
                    })
                );
            });

            ws.addEventListener('message', event => {
                if (!this.isRunning || currentGen !== this.generation || this.ws !== ws) return;
                this.handleMessage(ws, event);
            });

            ws.addEventListener('close', () => {
                if (currentGen !== this.generation || this.ws !== ws) return;
                this.ws = null;
                this.isConnected = false;
                this.requestedSymbols.clear();
                this.buffers.forEach(buf => {
                    buf.subscriptionId = null;
                    buf.hasHistory = false;
                    buf.pendingTicks = [];
                });
                this.emitConnection(false, null);

                if (this.isRunning) {
                    this.scheduleReconnect();
                }
            });

            ws.addEventListener('error', () => {
                if (!this.isRunning || currentGen !== this.generation) return;
                this.emitConnection(false, 'Tick stream connection error');
            });
        } catch (err: any) {
            if (!this.isRunning || currentGen !== this.generation) return;
            this.emitConnection(false, err?.message || 'Unable to connect tick stream');
            this.scheduleReconnect();
        }
    }

    private scheduleReconnect() {
        if (!this.isRunning || this.reconnectTimer !== null) return;
        const delay = Math.min(1000 * 2 ** this.reconnectAttempt, 20000);
        this.reconnectAttempt += 1;
        this.reconnectTimer = window.setTimeout(() => {
            this.reconnectTimer = null;
            if (this.isRunning) {
                this.connect();
            }
        }, delay);
    }

    private subscribeAllMarkets(ws: WebSocket) {
        if (ws.readyState !== WebSocket.OPEN) return;

        for (const market of VOLATILITY_MARKETS) {
            const symbol = market.value;
            if (this.requestedSymbols.has(symbol)) continue;
            this.requestedSymbols.add(symbol);

            ws.send(
                JSON.stringify({
                    ticks_history: symbol,
                    count: MAX_BUFFER_SIZE,
                    end: 'latest',
                    subscribe: 1,
                    style: 'ticks',
                    req_id: this.reqIdCounter++,
                })
            );
        }
    }

    private handleMessage(ws: WebSocket, event: MessageEvent) {
        let data: any;
        try {
            data = JSON.parse(event.data);
        } catch {
            return;
        }

        if (data.error) {
            // If active_symbols fails, still subscribe using fallback pip sizes
            if (data.echo_req?.active_symbols) {
                this.subscribeAllMarkets(ws);
            }
            return;
        }

        if (data.msg_type === 'active_symbols' && Array.isArray(data.active_symbols)) {
            for (const item of data.active_symbols) {
                const sym = item.symbol || item.underlying_symbol;
                const buf = sym ? this.buffers.get(sym) : undefined;
                if (buf) {
                    const resolved = getMarketPipSize(item);
                    if (resolved !== null) {
                        buf.pipSize = resolved;
                    }
                }
            }
            this.subscribeAllMarkets(ws);
            return;
        }

        if (data.msg_type === 'history') {
            const sym: string | undefined = data.echo_req?.ticks_history;
            const buf = sym ? this.buffers.get(sym) : undefined;
            if (!buf) return;

            if (data.subscription?.id) {
                buf.subscriptionId = data.subscription.id;
            }

            const pipSize = getPipSize(data.pip_size) ?? buf.pipSize;
            buf.pipSize = pipSize;

            const prices: number[] = Array.isArray(data.history?.prices) ? data.history.prices : [];
            const digits: number[] = [];
            let lastPrice: number | null = null;

            for (const rawPrice of prices) {
                const price = Number(rawPrice);
                if (!Number.isFinite(price)) continue;
                digits.push(extractLastDigit(price, pipSize));
                lastPrice = price;
            }

            buf.digits = digits.slice(-MAX_BUFFER_SIZE);
            buf.lastPrice = lastPrice;
            buf.lastDigit = digits.length > 0 ? digits[digits.length - 1] : null;
            buf.hasHistory = true;

            // Compute initial snapshot from earlier half vs full window so trends are meaningful immediately
            const windowDigits = buf.digits.slice(-this.scanDepth);
            const splitIndex = Math.max(10, windowDigits.length - Math.max(5, Math.floor(windowDigits.length * 0.15)));
            if (windowDigits.length > splitIndex) {
                buf.previousPercentages = computeDigitPercentages(windowDigits.slice(0, splitIndex));
            } else {
                buf.previousPercentages = computeDigitPercentages(windowDigits);
            }

            this.recomputeStats(buf, false);

            // Replay any live ticks that arrived before history finished
            const pending = buf.pendingTicks.splice(0, buf.pendingTicks.length);
            for (const tick of pending) {
                this.appendTick(buf, tick);
            }

            this.emitSnapshot(sym);
            return;
        }

        if (data.msg_type === 'tick' && data.tick?.symbol) {
            const sym: string = data.tick.symbol;
            const buf = this.buffers.get(sym);
            if (!buf) return;

            if (data.subscription?.id) {
                buf.subscriptionId = data.subscription.id;
            }

            if (!buf.hasHistory) {
                buf.pendingTicks.push(data.tick);
                return;
            }

            this.appendTick(buf, data.tick);
            this.emitSnapshot(sym);
        }
    }

    private appendTick(buf: MarketBuffer, tick: { quote: number; pip_size?: number }) {
        const price = Number(tick.quote);
        if (!Number.isFinite(price)) return;

        const pipSize = getPipSize(tick.pip_size) ?? buf.pipSize;
        buf.pipSize = pipSize;

        const digit = extractLastDigit(price, pipSize);
        buf.lastPrice = price;
        buf.lastDigit = digit;
        buf.digits.push(digit);

        if (buf.digits.length > MAX_BUFFER_SIZE) {
            buf.digits = buf.digits.slice(-MAX_BUFFER_SIZE);
        }

        this.recomputeStats(buf, true);
    }

    private recomputeStats(buf: MarketBuffer, shiftSnapshot: boolean) {
        const windowDigits = buf.digits.slice(-this.scanDepth);
        const { percentages, rankMap } = getDigitDistribution(windowDigits);
        const currentPercentages = windowDigits.length
            ? percentages.map(pct => Number(pct))
            : new Array<number>(10).fill(0);
        const previousPercentages = shiftSnapshot
            ? buf.stats.percentages
            : buf.previousPercentages ?? currentPercentages;

        const trends = computeDigitTrendsFromDigits(windowDigits);

        buf.previousPercentages = previousPercentages;
        buf.stats = {
            symbol: buf.symbol,
            label: buf.label,
            shortLabel: buf.shortLabel,
            pipSize: buf.pipSize,
            lastPrice: buf.lastPrice,
            lastDigit: buf.lastDigit,
            tickCount: windowDigits.length,
            percentages: currentPercentages,
            previousPercentages,
            trends,
            rankMap,
            updatedAt: Date.now(),
        };
    }

    private emitSnapshot(updatedSymbol?: string) {
        const snapshot = this.getSnapshot();
        this.listeners.forEach(listener => listener(snapshot, updatedSymbol));
    }

    private emitConnection(connected: boolean, error: string | null) {
        this.connectionListeners.forEach(listener => listener(connected, error));
    }
}

export const edgeScannerTickAggregator = new EdgeScannerTickAggregator();
