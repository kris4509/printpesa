import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '@/hooks/useStore';
import { api_base } from '@/external/bot-skeleton';
import {
    computeNextStake,
    DEFAULT_EDGE_SCANNER_CONFIG,
    evaluateMarketQualification,
    getContractForLossCount,
    getTargetDigitsForMode,
} from './rules';
import { edgeScannerTickAggregator } from './tick-aggregator';
import { executeEdgeScannerTrade } from './trade-executor';
import type {
    EdgeScannerConfig,
    EdgeScannerLogEntry,
    EdgeScannerState,
    EdgeScannerTradeRecord,
    MarketDigitStats,
    MarketQualificationResult,
} from './types';

const CONFIG_STORAGE_KEY = 'edge_scanner_config_v1';
const MAX_LOGS = 80;
const MAX_TRADES = 50;

const loadSavedConfig = (): EdgeScannerConfig => {
    try {
        const raw = localStorage.getItem(CONFIG_STORAGE_KEY);
        if (!raw) return DEFAULT_EDGE_SCANNER_CONFIG;
        const parsed = JSON.parse(raw);
        return {
            mode: parsed.mode === 'under_8' ? 'under_8' : 'over_1',
            scanDepth: Math.max(20, Math.min(1000, Number(parsed.scanDepth) || DEFAULT_EDGE_SCANNER_CONFIG.scanDepth)),
            baseStake: Math.max(0.35, Number(parsed.baseStake) || DEFAULT_EDGE_SCANNER_CONFIG.baseStake),
            takeProfit: Math.max(0.1, Number(parsed.takeProfit) || DEFAULT_EDGE_SCANNER_CONFIG.takeProfit),
            stopLoss: Math.max(0.1, Number(parsed.stopLoss) || DEFAULT_EDGE_SCANNER_CONFIG.stopLoss),
            martingaleMultiplier: Math.max(
                1,
                Number(parsed.martingaleMultiplier) || DEFAULT_EDGE_SCANNER_CONFIG.martingaleMultiplier
            ),
            cooldownSeconds: Math.max(
                1,
                Math.min(60, Number(parsed.cooldownSeconds) || DEFAULT_EDGE_SCANNER_CONFIG.cooldownSeconds)
            ),
            maxConsecutiveLosses: Math.max(
                1,
                Math.min(20, Number(parsed.maxConsecutiveLosses) || DEFAULT_EDGE_SCANNER_CONFIG.maxConsecutiveLosses)
            ),
            resetStakeOnRotate:
                typeof parsed.resetStakeOnRotate === 'boolean'
                    ? parsed.resetStakeOnRotate
                    : DEFAULT_EDGE_SCANNER_CONFIG.resetStakeOnRotate,
        };
    } catch {
        return DEFAULT_EDGE_SCANNER_CONFIG;
    }
};

const formatTime = (): string => {
    const now = new Date();
    return now.toTimeString().slice(0, 8);
};

export interface EdgeScannerContextValue {
    // UI state
    isModalOpen: boolean;
    openModal: () => void;
    closeModal: () => void;
    toggleModal: () => void;
    positionResetSignal: number;
    resetButtonPosition: () => void;

    // Config
    config: EdgeScannerConfig;
    updateConfig: (patch: Partial<EdgeScannerConfig>) => void;

    // Engine status
    engineState: EdgeScannerState;
    isPaused: boolean;
    isAutoTrading: boolean;
    isStreamConnected: boolean;
    streamError: string | null;
    cooldownRemaining: number;
    selectedMarket: string | null;
    activeContractId: number | null;
    activeContractLabel: string | null;

    // Live market data
    marketSnapshots: Record<string, MarketDigitStats>;
    activeMarketStats: MarketDigitStats | null;
    activeQualification: MarketQualificationResult | null;
    qualifiedMarketsCount: number;

    // Session metrics
    sessionProfit: number;
    currentStake: number;
    consecutiveLosses: number;
    tradesCount: number;
    winsCount: number;
    lossesCount: number;
    logs: EdgeScannerLogEntry[];
    recentTrades: EdgeScannerTradeRecord[];

    // Actions
    startScanning: () => void;
    toggleAutoTrade: () => void;
    stopEngine: () => void;
    clearLogs: () => void;
}

const EdgeScannerContext = createContext<EdgeScannerContextValue | null>(null);

export const EdgeScannerProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const store = useStore();
    const client = store?.client;

    const [isModalOpen, setIsModalOpen] = useState(false);
    const [positionResetSignal, setPositionResetSignal] = useState(0);
    const [config, setConfig] = useState<EdgeScannerConfig>(loadSavedConfig);

    const [engineState, setEngineState] = useState<EdgeScannerState>('IDLE');
    const [isPaused, setIsPaused] = useState(false);
    const [isAutoTrading, setIsAutoTrading] = useState(false);
    const [isStreamConnected, setIsStreamConnected] = useState(false);
    const [streamError, setStreamError] = useState<string | null>(null);
    const [cooldownRemaining, setCooldownRemaining] = useState(0);

    const [selectedMarket, setSelectedMarket] = useState<string | null>(null);
    const [activeContractId, setActiveContractId] = useState<number | null>(null);
    const [activeContractLabel, setActiveContractLabel] = useState<string | null>(null);
    const [marketSnapshots, setMarketSnapshots] = useState<Record<string, MarketDigitStats>>({});

    const [sessionProfit, setSessionProfit] = useState(0);
    const [currentStake, setCurrentStake] = useState(config.baseStake);
    const [consecutiveLosses, setConsecutiveLosses] = useState(0);
    const [tradesCount, setTradesCount] = useState(0);
    const [winsCount, setWinsCount] = useState(0);
    const [lossesCount, setLossesCount] = useState(0);
    const [logs, setLogs] = useState<EdgeScannerLogEntry[]>([]);
    const [recentTrades, setRecentTrades] = useState<EdgeScannerTradeRecord[]>([]);

    // Refs to keep execution loop and watchdog strictly synchronized without stale closures
    const configRef = useRef<EdgeScannerConfig>(config);
    const stateRef = useRef<EdgeScannerState>(engineState);
    const isPausedRef = useRef<boolean>(isPaused);
    const isAutoTradingRef = useRef<boolean>(isAutoTrading);
    const selectedMarketRef = useRef<string | null>(selectedMarket);
    const sessionProfitRef = useRef<number>(sessionProfit);
    const currentStakeRef = useRef<number>(currentStake);
    const consecutiveLossesRef = useRef<number>(consecutiveLosses);
    const isOrderInFlightRef = useRef<boolean>(false);
    const cooldownTimerRef = useRef<number | null>(null);
    const cooldownIntervalRef = useRef<number | null>(null);
    const recentlyDroppedMarketsRef = useRef<Map<string, number>>(new Map());
    const lastRotateAttemptRef = useRef<number>(0);

    configRef.current = config;
    stateRef.current = engineState;
    isPausedRef.current = isPaused;
    isAutoTradingRef.current = isAutoTrading;
    selectedMarketRef.current = selectedMarket;
    sessionProfitRef.current = sessionProfit;
    currentStakeRef.current = currentStake;
    consecutiveLossesRef.current = consecutiveLosses;

    const addLog = useCallback((level: EdgeScannerLogEntry['level'], message: string) => {
        const entry: EdgeScannerLogEntry = {
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            timestamp: formatTime(),
            level,
            message,
        };
        setLogs(prev => [entry, ...prev].slice(0, MAX_LOGS));
    }, []);

    const clearCooldownTimers = useCallback(() => {
        if (cooldownTimerRef.current !== null) {
            window.clearTimeout(cooldownTimerRef.current);
            cooldownTimerRef.current = null;
        }
        if (cooldownIntervalRef.current !== null) {
            window.clearInterval(cooldownIntervalRef.current);
            cooldownIntervalRef.current = null;
        }
        setCooldownRemaining(0);
    }, []);

    const setStateSynced = useCallback((next: EdgeScannerState) => {
        stateRef.current = next;
        setEngineState(next);
    }, []);

    const setMarketSynced = useCallback((symbol: string | null) => {
        selectedMarketRef.current = symbol;
        setSelectedMarket(symbol);
    }, []);

    const stopEngineInternal = useCallback(
        (reason?: string, level: EdgeScannerLogEntry['level'] = 'info') => {
            clearCooldownTimers();
            isAutoTradingRef.current = false;
            isPausedRef.current = false;
            setIsAutoTrading(false);
            setIsPaused(false);
            setActiveContractId(null);
            setActiveContractLabel(null);
            setStateSynced('STOPPED');
            edgeScannerTickAggregator.stop();

            if (reason) {
                addLog(level, reason);
            }
        },
        [addLog, clearCooldownTimers, setStateSynced]
    );

    /**
     * Find the best qualifying Volatility market from the latest snapshot.
     * Deprioritizes markets dropped within the last 15s so rotation moves cleanly.
     */
    const pickBestQualifyingMarket = useCallback(
        (snapshot: Record<string, MarketDigitStats>, excludeSymbol?: string | null): MarketDigitStats | null => {
            const mode = configRef.current.mode;
            const now = Date.now();
            const candidates: Array<{ stats: MarketDigitStats; score: number; penalized: boolean }> = [];

            Object.values(snapshot).forEach(stats => {
                if (excludeSymbol && stats.symbol === excludeSymbol) return;
                const evalResult = evaluateMarketQualification(stats, mode);
                if (!evalResult.qualified) return;

                const droppedAt = recentlyDroppedMarketsRef.current.get(stats.symbol) ?? 0;
                const penalized = now - droppedAt < 15000;
                candidates.push({ stats, score: evalResult.score, penalized });
            });

            if (candidates.length === 0) return null;

            candidates.sort((a, b) => {
                if (a.penalized !== b.penalized) return a.penalized ? 1 : -1;
                return a.score - b.score;
            });

            return candidates[0].stats;
        },
        []
    );

    const enterCooldown = useCallback(
        (symbol: string, reasons: string[]) => {
            if (stateRef.current === 'COOLDOWN' || stateRef.current === 'STOPPED' || stateRef.current === 'IDLE') {
                return;
            }
            // Never enter cooldown mid-flight while a contract is open
            if (isOrderInFlightRef.current) return;

            clearCooldownTimers();
            const seconds = configRef.current.cooldownSeconds;
            setStateSynced('COOLDOWN');
            setCooldownRemaining(seconds);

            const reasonText = reasons.length > 0 ? reasons.join('; ') : 'conditions flipped unfavorable';
            addLog('warn', `Watchdog paused ${symbol}: ${reasonText}. Cooling down for ${seconds}s...`);

            let remaining = seconds;
            cooldownIntervalRef.current = window.setInterval(() => {
                remaining -= 1;
                setCooldownRemaining(Math.max(0, remaining));
            }, 1000);

            cooldownTimerRef.current = window.setTimeout(() => {
                clearCooldownTimers();
                if (stateRef.current !== 'COOLDOWN') return;

                const currentSym = selectedMarketRef.current;
                const latestStats = currentSym ? edgeScannerTickAggregator.getMarketStats(currentSym) : null;
                const check = evaluateMarketQualification(latestStats, configRef.current.mode);

                if (currentSym && check.qualified) {
                    addLog('success', `${currentSym} recovered after cooldown. Resuming QUALIFIED state.`);
                    setStateSynced('QUALIFIED');
                    return;
                }

                // Still unfavorable after cooldown -> ROTATE market
                if (currentSym) {
                    recentlyDroppedMarketsRef.current.set(currentSym, Date.now());
                }
                setStateSynced('ROTATING');
                lastRotateAttemptRef.current = Date.now();

                if (configRef.current.resetStakeOnRotate && consecutiveLossesRef.current > 0) {
                    consecutiveLossesRef.current = 0;
                    currentStakeRef.current = configRef.current.baseStake;
                    setConsecutiveLosses(0);
                    setCurrentStake(configRef.current.baseStake);
                    addLog(
                        'info',
                        `Rotating away from ${currentSym ?? 'market'}. Recovery state RESET to Base Stake ($${configRef.current.baseStake.toFixed(2)}, LossCount=0).`
                    );
                } else if (!configRef.current.resetStakeOnRotate && consecutiveLossesRef.current > 0) {
                    addLog(
                        'info',
                        `Rotating away from ${currentSym ?? 'market'}. Recovery state PRESERVED (Stake $${currentStakeRef.current.toFixed(2)}, LossCount=${consecutiveLossesRef.current}).`
                    );
                } else {
                    addLog('info', `Rotating away from ${currentSym ?? 'market'}. Scanning for next qualifying Volatility index...`);
                }

                const nextSnapshot = edgeScannerTickAggregator.getSnapshot();
                const nextMarket = pickBestQualifyingMarket(nextSnapshot, currentSym);
                if (nextMarket) {
                    setMarketSynced(nextMarket.symbol);
                    setStateSynced('QUALIFIED');
                    addLog('success', `Locked onto ${nextMarket.shortLabel} (${nextMarket.symbol}).`);
                } else {
                    setMarketSynced(null);
                    setStateSynced('SCANNING');
                    addLog('info', 'No other qualifying market ready yet — continuing live scan.');
                }
            }, seconds * 1000);
        },
        [addLog, clearCooldownTimers, pickBestQualifyingMarket, setMarketSynced, setStateSynced]
    );

    const evaluateAndMaybeTrade = useCallback(async () => {
        if (!isAutoTradingRef.current || isPausedRef.current) return;
        if (isOrderInFlightRef.current) return;
        if (stateRef.current !== 'QUALIFIED') return;

        const cfg = configRef.current;
        const symbol = selectedMarketRef.current;
        if (!symbol) {
            setStateSynced('SCANNING');
            return;
        }

        // Pre-trade risk guards: Take Profit, Stop Loss, Max Consecutive Losses
        if (sessionProfitRef.current >= cfg.takeProfit) {
            stopEngineInternal(
                `Take Profit reached ($${sessionProfitRef.current.toFixed(2)} >= $${cfg.takeProfit.toFixed(2)}). Engine stopped.`,
                'success'
            );
            return;
        }
        if (sessionProfitRef.current <= -cfg.stopLoss) {
            stopEngineInternal(
                `Stop Loss reached ($${sessionProfitRef.current.toFixed(2)} <= -$${cfg.stopLoss.toFixed(2)}). Engine stopped.`,
                'error'
            );
            return;
        }
        if (consecutiveLossesRef.current >= cfg.maxConsecutiveLosses) {
            stopEngineInternal(
                `Max consecutive loss guard hit (${consecutiveLossesRef.current}/${cfg.maxConsecutiveLosses}). Engine stopped.`,
                'error'
            );
            return;
        }

        // Check shared Deriv API session
        if (!api_base.api || !client?.loginid) {
            addLog('error', 'No active Deriv account session detected. Please sign in to PrintPesa first.');
            isAutoTradingRef.current = false;
            setIsAutoTrading(false);
            setIsPaused(true);
            return;
        }

        // Re-evaluate active market tick snapshot immediately before placing trade
        const latestStats = edgeScannerTickAggregator.getMarketStats(symbol);
        const qualification = evaluateMarketQualification(latestStats, cfg.mode);
        if (!qualification.qualified) {
            enterCooldown(symbol, qualification.reasons);
            return;
        }

        // Acquire execution lock
        isOrderInFlightRef.current = true;
        const spec = getContractForLossCount(cfg.mode, consecutiveLossesRef.current);
        const stake = Number(Math.max(0.35, currentStakeRef.current).toFixed(2));
        const currency = client?.currency || 'USD';

        setStateSynced('TRADING');
        setActiveContractLabel(`${spec.label} (${spec.stepLabel})`);
        addLog('info', `Executing ${spec.label} [${spec.stepLabel}] on ${symbol} • Stake $${stake.toFixed(2)} ${currency}`);

        try {
            const result = await executeEdgeScannerTrade({
                symbol,
                currency,
                stake,
                spec,
                onWatchingContract: contractId => {
                    setActiveContractId(contractId);
                    setStateSynced('WATCHING');
                },
            });

            const nextProfit = Number((sessionProfitRef.current + result.profit).toFixed(2));
            sessionProfitRef.current = nextProfit;
            setSessionProfit(nextProfit);

            setTradesCount(prev => prev + 1);
            if (result.won) {
                setWinsCount(prev => prev + 1);
                consecutiveLossesRef.current = 0;
                setConsecutiveLosses(0);
                const resetStake = computeNextStake(cfg.baseStake, stake, true, cfg.martingaleMultiplier);
                currentStakeRef.current = resetStake;
                setCurrentStake(resetStake);
                addLog(
                    'success',
                    `WIN #${result.contractId} (${spec.label} on ${symbol}): +$${result.profit.toFixed(2)} • Session $${nextProfit.toFixed(2)}`
                );
            } else {
                setLossesCount(prev => prev + 1);
                const nextLossCount = consecutiveLossesRef.current + 1;
                consecutiveLossesRef.current = nextLossCount;
                setConsecutiveLosses(nextLossCount);
                const nextStake = computeNextStake(cfg.baseStake, stake, false, cfg.martingaleMultiplier);
                currentStakeRef.current = nextStake;
                setCurrentStake(nextStake);
                addLog(
                    'warn',
                    `LOSS #${result.contractId} (${spec.label} on ${symbol}): -$${Math.abs(result.profit).toFixed(2)} • Next stake $${nextStake.toFixed(2)} (Loss ${nextLossCount})`
                );
            }

            setRecentTrades(prev =>
                [
                    {
                        contractId: result.contractId,
                        symbol,
                        label: spec.label,
                        stake: result.stake,
                        profit: result.profit,
                        won: result.won,
                        timestamp: formatTime(),
                    },
                    ...prev,
                ].slice(0, MAX_TRADES)
            );

            setActiveContractId(null);
            setActiveContractLabel(null);

            // Re-check post-trade risk limits immediately
            if (nextProfit >= configRef.current.takeProfit) {
                stopEngineInternal(
                    `Take Profit hit ($${nextProfit.toFixed(2)} >= $${configRef.current.takeProfit.toFixed(2)}). Engine stopped.`,
                    'success'
                );
                return;
            }
            if (nextProfit <= -configRef.current.stopLoss) {
                stopEngineInternal(
                    `Stop Loss hit ($${nextProfit.toFixed(2)} <= -$${configRef.current.stopLoss.toFixed(2)}). Engine stopped.`,
                    'error'
                );
                return;
            }
            if (consecutiveLossesRef.current >= configRef.current.maxConsecutiveLosses) {
                stopEngineInternal(
                    `Max consecutive loss guard reached (${consecutiveLossesRef.current}/${configRef.current.maxConsecutiveLosses}). Engine stopped.`,
                    'error'
                );
                return;
            }

            // Keep state valid if user stopped while trade was open
            const afterState = (stateRef as React.MutableRefObject<EdgeScannerState>).current;
            if (afterState !== 'STOPPED' && afterState !== 'IDLE') {
                setStateSynced('QUALIFIED');
            }
        } catch (err: any) {
            setActiveContractId(null);
            setActiveContractLabel(null);
            const msg = err?.message || 'Unknown execution error';
            addLog('error', `Order error on ${symbol}: ${msg}`);

            const afterErrState = (stateRef as React.MutableRefObject<EdgeScannerState>).current;
            if (afterErrState !== 'STOPPED' && afterErrState !== 'IDLE') {
                // Pause safely on hard execution errors rather than hammering the API
                isAutoTradingRef.current = false;
                setIsAutoTrading(false);
                setIsPaused(true);
                setStateSynced('QUALIFIED');
            }
        } finally {
            isOrderInFlightRef.current = false;
        }
    }, [addLog, client, enterCooldown, setStateSynced, stopEngineInternal]);

    // Subscribe to the single shared tick aggregator
    useEffect(() => {
        const unsubTicks = edgeScannerTickAggregator.subscribe((snapshot, updatedSymbol) => {
            setMarketSnapshots(snapshot);

            const curState = stateRef.current;
            if (curState === 'IDLE' || curState === 'STOPPED') return;

            // If we are scanning or rotating with no market locked, try to pick a qualifying market
            if ((curState === 'SCANNING' || curState === 'ROTATING') && !isOrderInFlightRef.current) {
                const candidate = pickBestQualifyingMarket(snapshot, null);
                if (candidate) {
                    setMarketSynced(candidate.symbol);
                    setStateSynced('QUALIFIED');
                    const [d1, d2] = getTargetDigitsForMode(configRef.current.mode);
                    addLog(
                        'success',
                        `Qualified ${candidate.shortLabel} (${candidate.symbol}): D${d1}=${candidate.percentages[d1].toFixed(1)}% (${candidate.trends[d1]}), D${d2}=${candidate.percentages[d2].toFixed(1)}% (${candidate.trends[d2]}).`
                    );
                }
                return;
            }

            // Watchdog check on every tick for the active market when NOT mid-flight
            if (curState === 'QUALIFIED' && updatedSymbol && updatedSymbol === selectedMarketRef.current) {
                const activeStats = snapshot[updatedSymbol];
                const qual = evaluateMarketQualification(activeStats, configRef.current.mode);

                if (!qual.qualified) {
                    if (!isOrderInFlightRef.current) {
                        enterCooldown(updatedSymbol, qual.reasons);
                    }
                    return;
                }

                // Trigger next trade if auto-trading and not paused
                if (isAutoTradingRef.current && !isPausedRef.current && !isOrderInFlightRef.current) {
                    void evaluateAndMaybeTrade();
                }
            }
        });

        const unsubConn = edgeScannerTickAggregator.subscribeConnection((connected, error) => {
            setIsStreamConnected(connected);
            setStreamError(error ?? null);
        });

        return () => {
            unsubTicks();
            unsubConn();
        };
    }, [addLog, enterCooldown, evaluateAndMaybeTrade, pickBestQualifyingMarket, setMarketSynced, setStateSynced]);

    // Cleanup on provider unmount
    useEffect(() => {
        return () => {
            clearCooldownTimers();
            edgeScannerTickAggregator.stop();
        };
    }, [clearCooldownTimers]);

    const updateConfig = useCallback(
        (patch: Partial<EdgeScannerConfig>) => {
            setConfig(prev => {
                const next: EdgeScannerConfig = { ...prev, ...patch };
                try {
                    localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(next));
                } catch {
                    // ignore storage errors
                }

                if (patch.scanDepth !== undefined) {
                    edgeScannerTickAggregator.setScanDepth(next.scanDepth);
                }

                if (patch.baseStake !== undefined && consecutiveLossesRef.current === 0 && !isOrderInFlightRef.current) {
                    currentStakeRef.current = next.baseStake;
                    setCurrentStake(next.baseStake);
                }

                if (patch.mode !== undefined && patch.mode !== prev.mode) {
                    const targetLabel = next.mode === 'over_1' ? 'Over 1 (D0 & D1)' : 'Under 8 (D8 & D9)';
                    addLog('info', `Mode switched to ${targetLabel}. Re-evaluating markets...`);
                    if (stateRef.current !== 'IDLE' && stateRef.current !== 'STOPPED' && !isOrderInFlightRef.current) {
                        clearCooldownTimers();
                        const currentSym = selectedMarketRef.current;
                        const stats = currentSym ? edgeScannerTickAggregator.getMarketStats(currentSym) : null;
                        if (!evaluateMarketQualification(stats, next.mode).qualified) {
                            setMarketSynced(null);
                            setStateSynced('SCANNING');
                        }
                    }
                }

                return next;
            });
        },
        [addLog, clearCooldownTimers, setMarketSynced, setStateSynced]
    );

    const startScanning = useCallback(() => {
        clearCooldownTimers();
        setStateSynced('SCANNING');
        setMarketSynced(null);
        addLog('info', `Scanning all 13 Volatility indices (depth: ${configRef.current.scanDepth} ticks)...`);
        edgeScannerTickAggregator.start(configRef.current.scanDepth);

        // Immediately check if any already-buffered market qualifies
        const existing = edgeScannerTickAggregator.getSnapshot();
        const candidate = pickBestQualifyingMarket(existing, null);
        if (candidate) {
            setMarketSynced(candidate.symbol);
            setStateSynced('QUALIFIED');
            addLog('success', `Qualified ${candidate.shortLabel} (${candidate.symbol}) from live buffer.`);
        }
    }, [addLog, clearCooldownTimers, pickBestQualifyingMarket, setMarketSynced, setStateSynced]);

    const toggleAutoTrade = useCallback(() => {
        // If auto-trading is running and not paused -> pause it
        if (isAutoTradingRef.current && !isPausedRef.current) {
            isPausedRef.current = true;
            setIsPaused(true);
            addLog('warn', 'Auto-Trade paused. Scanner remains active; no new orders will be placed.');
            return;
        }

        // Start or resume auto-trade
        if (!client?.loginid) {
            addLog('error', 'Sign in with a Deriv account first to start Auto-Trade.');
            return;
        }

        // If starting from IDLE/STOPPED, reset session counters cleanly
        if (stateRef.current === 'IDLE' || stateRef.current === 'STOPPED') {
            sessionProfitRef.current = 0;
            consecutiveLossesRef.current = 0;
            currentStakeRef.current = configRef.current.baseStake;
            setSessionProfit(0);
            setConsecutiveLosses(0);
            setCurrentStake(configRef.current.baseStake);
            setTradesCount(0);
            setWinsCount(0);
            setLossesCount(0);
            setRecentTrades([]);
        }

        isAutoTradingRef.current = true;
        isPausedRef.current = false;
        setIsAutoTrading(true);
        setIsPaused(false);

        if (stateRef.current === 'IDLE' || stateRef.current === 'STOPPED') {
            startScanning();
            addLog('info', 'Auto-Trade armed. Will execute once a qualifying market locks.');
        } else {
            addLog('success', 'Auto-Trade resumed.');
            if (stateRef.current === 'QUALIFIED' && !isOrderInFlightRef.current) {
                void evaluateAndMaybeTrade();
            }
        }
    }, [addLog, client, evaluateAndMaybeTrade, startScanning]);

    const stopEngine = useCallback(() => {
        stopEngineInternal('EdgeScanner stopped. All tick subscriptions cleaned up.', 'info');
    }, [stopEngineInternal]);

    const clearLogs = useCallback(() => setLogs([]), []);
    const openModal = useCallback(() => setIsModalOpen(true), []);
    const closeModal = useCallback(() => setIsModalOpen(false), []);
    const toggleModal = useCallback(() => setIsModalOpen(prev => !prev), []);
    const resetButtonPosition = useCallback(() => setPositionResetSignal(n => n + 1), []);

    const activeMarketStats = selectedMarket ? marketSnapshots[selectedMarket] ?? null : null;
    const activeQualification = useMemo(
        () => (activeMarketStats ? evaluateMarketQualification(activeMarketStats, config.mode) : null),
        [activeMarketStats, config.mode]
    );

    const qualifiedMarketsCount = useMemo(() => {
        return Object.values(marketSnapshots).filter(s => evaluateMarketQualification(s, config.mode).qualified).length;
    }, [marketSnapshots, config.mode]);

    const value = useMemo<EdgeScannerContextValue>(
        () => ({
            isModalOpen,
            openModal,
            closeModal,
            toggleModal,
            positionResetSignal,
            resetButtonPosition,
            config,
            updateConfig,
            engineState,
            isPaused,
            isAutoTrading,
            isStreamConnected,
            streamError,
            cooldownRemaining,
            selectedMarket,
            activeContractId,
            activeContractLabel,
            marketSnapshots,
            activeMarketStats,
            activeQualification,
            qualifiedMarketsCount,
            sessionProfit,
            currentStake,
            consecutiveLosses,
            tradesCount,
            winsCount,
            lossesCount,
            logs,
            recentTrades,
            startScanning,
            toggleAutoTrade,
            stopEngine,
            clearLogs,
        }),
        [
            isModalOpen,
            openModal,
            closeModal,
            toggleModal,
            positionResetSignal,
            resetButtonPosition,
            config,
            updateConfig,
            engineState,
            isPaused,
            isAutoTrading,
            isStreamConnected,
            streamError,
            cooldownRemaining,
            selectedMarket,
            activeContractId,
            activeContractLabel,
            marketSnapshots,
            activeMarketStats,
            activeQualification,
            qualifiedMarketsCount,
            sessionProfit,
            currentStake,
            consecutiveLosses,
            tradesCount,
            winsCount,
            lossesCount,
            logs,
            recentTrades,
            startScanning,
            toggleAutoTrade,
            stopEngine,
            clearLogs,
        ]
    );

    return <EdgeScannerContext.Provider value={value}>{children}</EdgeScannerContext.Provider>;
};

export const useEdgeScanner = (): EdgeScannerContextValue => {
    const ctx = useContext(EdgeScannerContext);
    if (!ctx) {
        throw new Error('useEdgeScanner must be used inside EdgeScannerProvider');
    }
    return ctx;
};
