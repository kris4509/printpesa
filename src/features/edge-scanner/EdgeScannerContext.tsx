import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '@/hooks/useStore';
import { api_base } from '@/external/bot-skeleton';
import {
    computeNextStake,
    DEFAULT_EDGE_SCANNER_CONFIG,
    evaluateMarketQualification,
    getContractForLossCount,
    getEntryDigitsForMode,
    getTargetDigitsForMode,
    selectBestMarketAndSide,
} from './rules';
import type { MarketSideCandidate } from './rules';
import { edgeScannerTickAggregator } from './tick-aggregator';
import { executeEdgeScannerTrade } from './trade-executor';
import { playEdgeScannerAlert } from './sound-alerts';
import type {
    EdgeScannerConfig,
    EdgeScannerLogEntry,
    EdgeScannerState,
    EdgeScannerStrategy,
    EdgeScannerTradeRecord,
    MarketDigitStats,
    MarketQualificationResult,
} from './types';

const CONFIG_STORAGE_KEY = 'edge_scanner_config_v2';
const MAX_LOGS = 80;
const MAX_TRADES = 50;

const getDefaultScanDepthFromDcircles = (): number => {
    const dcirclesTicks = Number(localStorage.getItem('dcircles_ticks'));
    if (Number.isFinite(dcirclesTicks) && dcirclesTicks >= 20 && dcirclesTicks <= 1000) {
        return Math.round(dcirclesTicks);
    }
    return DEFAULT_EDGE_SCANNER_CONFIG.scanDepth;
};

const DAILY_PNL_STORAGE_KEY = 'edge_scanner_daily_pnl_v1';

const getTodayKey = (): string => {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
};

const loadDailyPnl = (): number => {
    try {
        const raw = localStorage.getItem(DAILY_PNL_STORAGE_KEY);
        if (!raw) return 0;
        const parsed = JSON.parse(raw);
        if (parsed?.date !== getTodayKey()) return 0;
        const val = Number(parsed.pnl);
        return Number.isFinite(val) ? Number(val.toFixed(2)) : 0;
    } catch {
        return 0;
    }
};

const saveDailyPnl = (pnl: number) => {
    try {
        localStorage.setItem(
            DAILY_PNL_STORAGE_KEY,
            JSON.stringify({ date: getTodayKey(), pnl: Number(pnl.toFixed(2)) })
        );
    } catch {
        // ignore storage errors
    }
};

const normalizeDigitsList = (val: unknown, fallback: number[]): number[] => {
    if (!Array.isArray(val)) return fallback;
    const cleaned = Array.from(
        new Set(val.map(n => Number(n)).filter(n => Number.isInteger(n) && n >= 0 && n <= 9))
    ).sort((a, b) => a - b);
    return cleaned.length > 0 ? cleaned : fallback;
};

const loadSavedConfig = (): EdgeScannerConfig => {
    const dcirclesDefaultDepth = getDefaultScanDepthFromDcircles();
    try {
        const raw = localStorage.getItem(CONFIG_STORAGE_KEY);
        if (!raw) {
            return { ...DEFAULT_EDGE_SCANNER_CONFIG, scanDepth: dcirclesDefaultDepth };
        }
        const parsed = JSON.parse(raw);
        return {
            mode: parsed.mode === 'under_8' ? 'under_8' : parsed.mode === 'auto' ? 'auto' : 'over_1',
            scanDepth: Math.max(20, Math.min(1000, Number(parsed.scanDepth) || dcirclesDefaultDepth)),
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
            overEntryDigits: normalizeDigitsList(
                parsed.overEntryDigits,
                DEFAULT_EDGE_SCANNER_CONFIG.overEntryDigits
            ),
            underEntryDigits: normalizeDigitsList(
                parsed.underEntryDigits,
                DEFAULT_EDGE_SCANNER_CONFIG.underEntryDigits
            ),
            requireEntryTrigger:
                typeof parsed.requireEntryTrigger === 'boolean'
                    ? parsed.requireEntryTrigger
                    : DEFAULT_EDGE_SCANNER_CONFIG.requireEntryTrigger,
            requireNoRedGreenOnEntry:
                typeof parsed.requireNoRedGreenOnEntry === 'boolean'
                    ? parsed.requireNoRedGreenOnEntry
                    : DEFAULT_EDGE_SCANNER_CONFIG.requireNoRedGreenOnEntry,
            maxStake: Math.max(0.35, Number(parsed.maxStake) || DEFAULT_EDGE_SCANNER_CONFIG.maxStake),
            confirmTicks: Math.max(
                1,
                Math.min(20, Math.round(Number(parsed.confirmTicks) || DEFAULT_EDGE_SCANNER_CONFIG.confirmTicks))
            ),
            overRecovery1Barrier: parsed.overRecovery1Barrier === 4 ? 4 : 3,
            dailyCapEnabled:
                typeof parsed.dailyCapEnabled === 'boolean'
                    ? parsed.dailyCapEnabled
                    : DEFAULT_EDGE_SCANNER_CONFIG.dailyCapEnabled,
            dailyProfitCap: Math.max(0.5, Number(parsed.dailyProfitCap) || DEFAULT_EDGE_SCANNER_CONFIG.dailyProfitCap),
            dailyLossCap: Math.max(0.5, Number(parsed.dailyLossCap) || DEFAULT_EDGE_SCANNER_CONFIG.dailyLossCap),
            soundAlertsEnabled:
                typeof parsed.soundAlertsEnabled === 'boolean'
                    ? parsed.soundAlertsEnabled
                    : DEFAULT_EDGE_SCANNER_CONFIG.soundAlertsEnabled,
        };
    } catch {
        return { ...DEFAULT_EDGE_SCANNER_CONFIG, scanDepth: dcirclesDefaultDepth };
    }
};

const formatTime = (): string => {
    const now = new Date();
    return now.toTimeString().slice(0, 8);
};

export type EdgeScannerStopReason = {
    type: 'take_profit' | 'stop_loss' | 'max_losses' | 'daily_cap' | 'manual';
    message: string;
} | null;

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
    activeEntryDigits: number[];
    isEntryActivated: boolean;
    activeStrategy: EdgeScannerStrategy;
    bestOverCandidate: MarketSideCandidate | null;
    bestUnderCandidate: MarketSideCandidate | null;
    stopReason: EdgeScannerStopReason;
    dismissStopReason: () => void;
    dailyPnl: number;
    resetDailyPnl: () => void;
    pendingConfirmInfo: { symbol: string; shortLabel: string; count: number; target: number } | null;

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
    resetSession: () => void;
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
    const [activeStrategy, setActiveStrategy] = useState<EdgeScannerStrategy>(
        config.mode === 'under_8' ? 'under_8' : 'over_1'
    );
    const [activeContractId, setActiveContractId] = useState<number | null>(null);
    const [activeContractLabel, setActiveContractLabel] = useState<string | null>(null);
    const [isEntryActivated, setIsEntryActivated] = useState(false);
    const [stopReason, setStopReason] = useState<EdgeScannerStopReason>(null);
    const [marketSnapshots, setMarketSnapshots] = useState<Record<string, MarketDigitStats>>({});

    const [sessionProfit, setSessionProfit] = useState(0);
    const [dailyPnl, setDailyPnl] = useState<number>(loadDailyPnl);
    const [pendingConfirmInfo, setPendingConfirmInfo] = useState<{
        symbol: string;
        shortLabel: string;
        count: number;
        target: number;
    } | null>(null);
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
    const activeStrategyRef = useRef<EdgeScannerStrategy>(activeStrategy);
    const sessionProfitRef = useRef<number>(sessionProfit);
    const dailyPnlRef = useRef<number>(dailyPnl);
    const qualifyStreakRef = useRef<{ symbol: string | null; count: number }>({ symbol: null, count: 0 });
    const currentStakeRef = useRef<number>(currentStake);
    const consecutiveLossesRef = useRef<number>(consecutiveLosses);
    const isOrderInFlightRef = useRef<boolean>(false);
    const entryActivatedRef = useRef<boolean>(isEntryActivated);
    const isModalOpenRef = useRef<boolean>(isModalOpen);
    const lastSnapshotUiPushRef = useRef<number>(0);
    const cooldownTimerRef = useRef<number | null>(null);
    const cooldownIntervalRef = useRef<number | null>(null);
    const recentlyDroppedMarketsRef = useRef<Map<string, number>>(new Map());
    const lastRotateAttemptRef = useRef<number>(0);

    configRef.current = config;
    stateRef.current = engineState;
    isPausedRef.current = isPaused;
    isAutoTradingRef.current = isAutoTrading;
    selectedMarketRef.current = selectedMarket;
    activeStrategyRef.current = activeStrategy;
    sessionProfitRef.current = sessionProfit;
    dailyPnlRef.current = dailyPnl;
    currentStakeRef.current = currentStake;
    consecutiveLossesRef.current = consecutiveLosses;
    entryActivatedRef.current = isEntryActivated;
    isModalOpenRef.current = isModalOpen;

    const setEntryActivatedSynced = useCallback((val: boolean) => {
        entryActivatedRef.current = val;
        setIsEntryActivated(val);
    }, []);

    const setStrategySynced = useCallback((strategy: EdgeScannerStrategy) => {
        if (activeStrategyRef.current !== strategy) {
            setEntryActivatedSynced(false);
        }
        activeStrategyRef.current = strategy;
        setActiveStrategy(strategy);
    }, [setEntryActivatedSynced]);

    const getEffectiveStrategy = useCallback(
        (cfg: EdgeScannerConfig = configRef.current): EdgeScannerStrategy => {
            if (cfg.mode === 'over_1' || cfg.mode === 'under_8') return cfg.mode;
            return activeStrategyRef.current;
        },
        []
    );

    const getQualificationOptions = useCallback(
        (cfg: EdgeScannerConfig = configRef.current, strategy?: EdgeScannerStrategy) => {
            const effStrategy = strategy ?? getEffectiveStrategy(cfg);
            return {
                entryDigits: getEntryDigitsForMode({
                    mode: effStrategy,
                    overEntryDigits: cfg.overEntryDigits,
                    underEntryDigits: cfg.underEntryDigits,
                }),
                requireNoRedGreenOnEntry: cfg.requireNoRedGreenOnEntry,
            };
        },
        [getEffectiveStrategy]
    );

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
        if (selectedMarketRef.current !== symbol) {
            setEntryActivatedSynced(false);
        }
        selectedMarketRef.current = symbol;
        setSelectedMarket(symbol);
    }, [setEntryActivatedSynced]);

    const stopEngineInternal = useCallback(
        (
            reason?: string,
            level: EdgeScannerLogEntry['level'] = 'info',
            stopType: NonNullable<EdgeScannerStopReason>['type'] = 'manual'
        ) => {
            clearCooldownTimers();
            isAutoTradingRef.current = false;
            isPausedRef.current = false;
            setIsAutoTrading(false);
            setIsPaused(false);
            setActiveContractId(null);
            setActiveContractLabel(null);
            setEntryActivatedSynced(false);
            setStateSynced('STOPPED');
            edgeScannerTickAggregator.stop();

            if (reason) {
                setStopReason({ type: stopType, message: reason });
                addLog(level, reason);
                if (configRef.current.soundAlertsEnabled) {
                    if (stopType === 'take_profit') {
                        playEdgeScannerAlert('take_profit');
                    } else if (stopType === 'stop_loss' || stopType === 'max_losses' || stopType === 'daily_cap') {
                        playEdgeScannerAlert('stop_loss');
                    }
                }
            }
            qualifyStreakRef.current = { symbol: null, count: 0 };
            setPendingConfirmInfo(null);
        },
        [addLog, clearCooldownTimers, setEntryActivatedSynced, setStateSynced]
    );

    /**
     * Find the best qualifying Volatility market from the latest snapshot.
     * Deprioritizes markets dropped within the last 15s so rotation moves cleanly.
     */
    const pickBestQualifyingCandidate = useCallback(
        (snapshot: Record<string, MarketDigitStats>, excludeSymbol?: string | null): MarketSideCandidate | null => {
            const now = Date.now();
            const penalizedSymbols = new Set<string>();
            recentlyDroppedMarketsRef.current.forEach((droppedAt, sym) => {
                if (now - droppedAt < 15000) penalizedSymbols.add(sym);
            });
            const { best } = selectBestMarketAndSide(snapshot, configRef.current, {
                excludeSymbol,
                penalizedSymbols,
            });
            return best;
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
                const effStrategy = getEffectiveStrategy(configRef.current);
                const latestStats = currentSym ? edgeScannerTickAggregator.getMarketStats(currentSym) : null;
                const check = evaluateMarketQualification(
                    latestStats,
                    effStrategy,
                    15,
                    getQualificationOptions(configRef.current, effStrategy)
                );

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
                const nextCandidate = pickBestQualifyingCandidate(nextSnapshot, currentSym);
                if (nextCandidate) {
                    setStrategySynced(nextCandidate.strategy);
                    setMarketSynced(nextCandidate.stats.symbol);
                    setStateSynced('QUALIFIED');
                    const modeLabel = nextCandidate.strategy === 'over_1' ? 'Over 1' : 'Under 8';
                    addLog(
                        'success',
                        `Locked onto ${nextCandidate.stats.shortLabel} (${nextCandidate.stats.symbol}) [${modeLabel}].`
                    );
                } else {
                    setMarketSynced(null);
                    setStateSynced('SCANNING');
                    addLog('info', 'No other qualifying market ready yet — continuing live scan.');
                }
            }, seconds * 1000);
        },
        [
            addLog,
            clearCooldownTimers,
            getEffectiveStrategy,
            getQualificationOptions,
            pickBestQualifyingCandidate,
            setMarketSynced,
            setStateSynced,
            setStrategySynced,
        ]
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

        // Pre-trade risk guards: Daily Cap (optional), Take Profit, Stop Loss, Max Consecutive Losses
        if (cfg.dailyCapEnabled) {
            if (dailyPnlRef.current >= cfg.dailyProfitCap) {
                stopEngineInternal(
                    `Daily Profit Cap hit: +$${dailyPnlRef.current.toFixed(2)} (cap $${cfg.dailyProfitCap.toFixed(2)}).`,
                    'success',
                    'daily_cap'
                );
                return;
            }
            if (dailyPnlRef.current <= -cfg.dailyLossCap) {
                stopEngineInternal(
                    `Daily Loss Cap hit: -$${Math.abs(dailyPnlRef.current).toFixed(2)} (cap -$${cfg.dailyLossCap.toFixed(2)}).`,
                    'error',
                    'daily_cap'
                );
                return;
            }
        }
        if (sessionProfitRef.current >= cfg.takeProfit) {
            stopEngineInternal(
                `Target Profit hit: +$${sessionProfitRef.current.toFixed(2)} (target $${cfg.takeProfit.toFixed(2)}).`,
                'success',
                'take_profit'
            );
            return;
        }
        if (sessionProfitRef.current <= -cfg.stopLoss) {
            stopEngineInternal(
                `Stop Loss hit: -$${Math.abs(sessionProfitRef.current).toFixed(2)} (limit -$${cfg.stopLoss.toFixed(2)}).`,
                'error',
                'stop_loss'
            );
            return;
        }
        if (consecutiveLossesRef.current >= cfg.maxConsecutiveLosses) {
            stopEngineInternal(
                `Max consecutive losses hit (${consecutiveLossesRef.current}/${cfg.maxConsecutiveLosses}).`,
                'error',
                'max_losses'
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
        const effStrategy = getEffectiveStrategy(cfg);
        const latestStats = edgeScannerTickAggregator.getMarketStats(symbol);
        const qualification = evaluateMarketQualification(
            latestStats,
            effStrategy,
            15,
            getQualificationOptions(cfg, effStrategy)
        );
        if (!qualification.qualified) {
            enterCooldown(symbol, qualification.reasons);
            return;
        }

        // V2.1 Entry Point Latch check: wait for last digit to hit an entry digit first
        if (cfg.requireEntryTrigger && !entryActivatedRef.current) {
            return;
        }

        // Acquire execution lock
        isOrderInFlightRef.current = true;
        const spec = getContractForLossCount(effStrategy, consecutiveLossesRef.current, cfg.overRecovery1Barrier);
        const rawStake = Number(Math.max(0.35, currentStakeRef.current).toFixed(2));
        const stake = Number(Math.min(rawStake, Math.max(0.35, cfg.maxStake)).toFixed(2));
        if (stake < rawStake) {
            addLog('warn', `Stake capped from $${rawStake.toFixed(2)} to Max Stake $${stake.toFixed(2)}.`);
        }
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

            const nextDaily = Number((dailyPnlRef.current + result.profit).toFixed(2));
            dailyPnlRef.current = nextDaily;
            setDailyPnl(nextDaily);
            saveDailyPnl(nextDaily);

            setTradesCount(prev => prev + 1);
            if (result.won) {
                setWinsCount(prev => prev + 1);
                consecutiveLossesRef.current = 0;
                setConsecutiveLosses(0);
                const resetStake = computeNextStake(
                    cfg.baseStake,
                    stake,
                    true,
                    cfg.martingaleMultiplier,
                    cfg.maxStake
                );
                currentStakeRef.current = resetStake;
                setCurrentStake(resetStake);
                const exitLabel = result.exitTickDisplay ? ` • Exit ${result.exitTickDisplay}` : '';
                addLog(
                    'success',
                    `WIN #${result.contractId} (${spec.label} on ${symbol}${exitLabel}): +$${result.profit.toFixed(2)} • Session $${nextProfit.toFixed(2)}`
                );
            } else {
                setLossesCount(prev => prev + 1);
                const nextLossCount = consecutiveLossesRef.current + 1;
                consecutiveLossesRef.current = nextLossCount;
                setConsecutiveLosses(nextLossCount);
                const nextStake = computeNextStake(
                    cfg.baseStake,
                    stake,
                    false,
                    cfg.martingaleMultiplier,
                    cfg.maxStake
                );
                currentStakeRef.current = nextStake;
                setCurrentStake(nextStake);
                const exitLabel = result.exitTickDisplay ? ` • Exit ${result.exitTickDisplay}` : '';
                addLog(
                    'warn',
                    `LOSS #${result.contractId} (${spec.label} on ${symbol}${exitLabel}): -$${Math.abs(result.profit).toFixed(2)} • Next stake $${nextStake.toFixed(2)} (Loss ${nextLossCount})`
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
                        exitSpot: result.exitTickDisplay,
                    },
                    ...prev,
                ].slice(0, MAX_TRADES)
            );

            setActiveContractId(null);
            setActiveContractLabel(null);

            // Re-check post-trade risk limits immediately
            if (configRef.current.dailyCapEnabled) {
                if (nextDaily >= configRef.current.dailyProfitCap) {
                    stopEngineInternal(
                        `Daily Profit Cap hit: +$${nextDaily.toFixed(2)} (cap $${configRef.current.dailyProfitCap.toFixed(2)}).`,
                        'success',
                        'daily_cap'
                    );
                    return;
                }
                if (nextDaily <= -configRef.current.dailyLossCap) {
                    stopEngineInternal(
                        `Daily Loss Cap hit: -$${Math.abs(nextDaily).toFixed(2)} (cap -$${configRef.current.dailyLossCap.toFixed(2)}).`,
                        'error',
                        'daily_cap'
                    );
                    return;
                }
            }
            if (nextProfit >= configRef.current.takeProfit) {
                stopEngineInternal(
                    `Target Profit hit: +$${nextProfit.toFixed(2)} (target $${configRef.current.takeProfit.toFixed(2)}).`,
                    'success',
                    'take_profit'
                );
                return;
            }
            if (nextProfit <= -configRef.current.stopLoss) {
                stopEngineInternal(
                    `Stop Loss hit: -$${Math.abs(nextProfit).toFixed(2)} (limit -$${configRef.current.stopLoss.toFixed(2)}).`,
                    'error',
                    'stop_loss'
                );
                return;
            }
            if (consecutiveLossesRef.current >= configRef.current.maxConsecutiveLosses) {
                stopEngineInternal(
                    `Max consecutive losses hit (${consecutiveLossesRef.current}/${configRef.current.maxConsecutiveLosses}).`,
                    'error',
                    'max_losses'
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
    }, [addLog, client, enterCooldown, getEffectiveStrategy, getQualificationOptions, setStateSynced, stopEngineInternal]);

    // Subscribe to the single shared tick aggregator
    useEffect(() => {
        const unsubTicks = edgeScannerTickAggregator.subscribe((snapshot, updatedSymbol) => {
            // Keep UI smooth when the modal is minimized/closed: throttle React state updates
            // while still running watchdog, entry latch, and Auto-Trade on every single live tick.
            const now = Date.now();
            if (isModalOpenRef.current || now - lastSnapshotUiPushRef.current >= 1500) {
                lastSnapshotUiPushRef.current = now;
                setMarketSnapshots(snapshot);
            }

            const curState = stateRef.current;
            if (curState === 'IDLE' || curState === 'STOPPED') return;

            // If we are scanning or rotating with no market locked, try to pick a qualifying market
            if ((curState === 'SCANNING' || curState === 'ROTATING') && !isOrderInFlightRef.current) {
                const candidate = pickBestQualifyingCandidate(snapshot, null);
                if (candidate) {
                    const required = Math.max(1, configRef.current.confirmTicks);
                    if (updatedSymbol && updatedSymbol !== candidate.stats.symbol && required > 1) {
                        return;
                    }
                    const prevStreak = qualifyStreakRef.current;
                    const nextCount =
                        prevStreak.symbol === candidate.stats.symbol ? prevStreak.count + 1 : 1;
                    qualifyStreakRef.current = { symbol: candidate.stats.symbol, count: nextCount };

                    if (nextCount < required) {
                        setPendingConfirmInfo({
                            symbol: candidate.stats.symbol,
                            shortLabel: candidate.stats.shortLabel,
                            count: nextCount,
                            target: required,
                        });
                        return;
                    }

                    qualifyStreakRef.current = { symbol: null, count: 0 };
                    setPendingConfirmInfo(null);
                    setStrategySynced(candidate.strategy);
                    setMarketSynced(candidate.stats.symbol);
                    setStateSynced('QUALIFIED');
                    const [d1, d2] = getTargetDigitsForMode(candidate.strategy);
                    const modeLabel = candidate.strategy === 'over_1' ? 'Over 1' : 'Under 8';
                    addLog(
                        'success',
                        `Qualified ${candidate.stats.shortLabel} (${candidate.stats.symbol}) [${modeLabel}] after ${required} ticks: D${d1}=${candidate.stats.percentages[d1].toFixed(2)}% (${candidate.stats.trends[d1]}), D${d2}=${candidate.stats.percentages[d2].toFixed(2)}% (${candidate.stats.trends[d2]}).`
                    );
                    if (configRef.current.soundAlertsEnabled) {
                        playEdgeScannerAlert('qualified');
                    }
                } else {
                    qualifyStreakRef.current = { symbol: null, count: 0 };
                    setPendingConfirmInfo(null);
                }
                return;
            }

            // Watchdog check on every tick for the active market when NOT mid-flight
            if (curState === 'QUALIFIED' && updatedSymbol && updatedSymbol === selectedMarketRef.current) {
                const activeStats = snapshot[updatedSymbol];
                const cfg = configRef.current;
                const effStrategy = getEffectiveStrategy(cfg);
                const qual = evaluateMarketQualification(
                    activeStats,
                    effStrategy,
                    15,
                    getQualificationOptions(cfg, effStrategy)
                );

                if (!qual.qualified) {
                    if (!isOrderInFlightRef.current) {
                        enterCooldown(updatedSymbol, qual.reasons);
                    }
                    return;
                }

                // V2.1 Entry Point Latch: arm once lastDigit hits a configured entry digit
                if (cfg.requireEntryTrigger && !entryActivatedRef.current) {
                    const entryDigits = getEntryDigitsForMode({
                        mode: effStrategy,
                        overEntryDigits: cfg.overEntryDigits,
                        underEntryDigits: cfg.underEntryDigits,
                    });
                    if (activeStats.lastDigit !== null && entryDigits.includes(activeStats.lastDigit)) {
                        setEntryActivatedSynced(true);
                        addLog(
                            'success',
                            `Entry point D${activeStats.lastDigit} hit on ${activeStats.shortLabel} [${effStrategy === 'over_1' ? 'Over 1' : 'Under 8'}] (no red/green bar). Entry ARMED.`
                        );
                    } else {
                        return;
                    }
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
    }, [
        addLog,
        enterCooldown,
        evaluateAndMaybeTrade,
        getEffectiveStrategy,
        getQualificationOptions,
        pickBestQualifyingCandidate,
        setEntryActivatedSynced,
        setMarketSynced,
        setStateSynced,
        setStrategySynced,
    ]);

    // Cleanup on provider unmount
    useEffect(() => {
        return () => {
            clearCooldownTimers();
            edgeScannerTickAggregator.stop();
        };
    }, [clearCooldownTimers]);

    const updateConfig = useCallback(
        (patch: Partial<EdgeScannerConfig>) => {
            if ((isAutoTradingRef.current && !isPausedRef.current) || isOrderInFlightRef.current) {
                addLog('warn', 'Settings are locked while Auto-Trade is running. Pause or Stop first to edit.');
                return;
            }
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
                    setEntryActivatedSynced(false);
                    if (next.mode === 'over_1' || next.mode === 'under_8') {
                        setStrategySynced(next.mode);
                    }
                    const targetLabel =
                        next.mode === 'auto'
                            ? 'Auto (Best of Over 1 vs Under 8)'
                            : next.mode === 'over_1'
                            ? 'Over 1 (D0 & D1)'
                            : 'Under 8 (D8 & D9)';
                    addLog('info', `Mode switched to ${targetLabel}. Re-evaluating markets...`);
                    if (stateRef.current !== 'IDLE' && stateRef.current !== 'STOPPED' && !isOrderInFlightRef.current) {
                        clearCooldownTimers();
                        const currentSym = selectedMarketRef.current;
                        const effStrategy = next.mode === 'auto' ? activeStrategyRef.current : next.mode;
                        const stats = currentSym ? edgeScannerTickAggregator.getMarketStats(currentSym) : null;
                        if (
                            !evaluateMarketQualification(
                                stats,
                                effStrategy,
                                15,
                                getQualificationOptions(next, effStrategy)
                            ).qualified
                        ) {
                            setMarketSynced(null);
                            setStateSynced('SCANNING');
                        }
                    }
                } else if (
                    patch.overEntryDigits !== undefined ||
                    patch.underEntryDigits !== undefined ||
                    patch.requireEntryTrigger !== undefined
                ) {
                    setEntryActivatedSynced(false);
                }

                return next;
            });
        },
        [addLog, clearCooldownTimers, getQualificationOptions, setEntryActivatedSynced, setMarketSynced, setStateSynced, setStrategySynced]
    );

    const startScanning = useCallback(() => {
        clearCooldownTimers();
        setStopReason(null);
        setStateSynced('SCANNING');
        setMarketSynced(null);
        addLog('info', `Scanning all 13 Volatility indices (depth: ${configRef.current.scanDepth} ticks)...`);
        edgeScannerTickAggregator.start(configRef.current.scanDepth);

        // Immediately check if any already-buffered market qualifies
        const existing = edgeScannerTickAggregator.getSnapshot();
        const candidate = pickBestQualifyingCandidate(existing, null);
        if (candidate) {
            setStrategySynced(candidate.strategy);
            setMarketSynced(candidate.stats.symbol);
            setStateSynced('QUALIFIED');
            const modeLabel = candidate.strategy === 'over_1' ? 'Over 1' : 'Under 8';
            addLog(
                'success',
                `Qualified ${candidate.stats.shortLabel} (${candidate.stats.symbol}) [${modeLabel}] from live buffer.`
            );
        }
    }, [addLog, clearCooldownTimers, pickBestQualifyingCandidate, setMarketSynced, setStateSynced, setStrategySynced]);

    const resetSession = useCallback(() => {
        if (isOrderInFlightRef.current) {
            addLog('warn', 'Cannot reset session while a contract is currently open.');
            return;
        }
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
        setEntryActivatedSynced(false);
        setStopReason(null);
        addLog('info', 'Session reset (P/L: $0.00, W/L: 0/0, Stake reset to base).');
    }, [addLog, setEntryActivatedSynced]);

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

        // Pre-start Daily Cap guard (only when user turned it ON)
        if (configRef.current.dailyCapEnabled) {
            if (dailyPnlRef.current >= configRef.current.dailyProfitCap) {
                const msg = `Daily Profit Cap already hit today (+$${dailyPnlRef.current.toFixed(2)} / $${configRef.current.dailyProfitCap.toFixed(2)}). Turn off Daily Cap or Reset Daily to trade again.`;
                setStopReason({ type: 'daily_cap', message: msg });
                addLog('warn', msg);
                return;
            }
            if (dailyPnlRef.current <= -configRef.current.dailyLossCap) {
                const msg = `Daily Loss Cap already hit today (-$${Math.abs(dailyPnlRef.current).toFixed(2)} / -$${configRef.current.dailyLossCap.toFixed(2)}). Turn off Daily Cap or Reset Daily to trade again.`;
                setStopReason({ type: 'daily_cap', message: msg });
                addLog('error', msg);
                return;
            }
        }

        // If starting fresh (IDLE, STOPPED, or not currently paused in an active trade session),
        // reset session counters cleanly so prior P/L doesn't trigger Stop Loss immediately.
        if (
            stateRef.current === 'IDLE' ||
            stateRef.current === 'STOPPED' ||
            (!isAutoTradingRef.current && !isPausedRef.current)
        ) {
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
            setEntryActivatedSynced(false);
            setStopReason(null);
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
    }, [addLog, client, evaluateAndMaybeTrade, setEntryActivatedSynced, startScanning]);

    const stopEngine = useCallback(() => {
        stopEngineInternal('EdgeScanner stopped manually. All tick subscriptions cleaned up.', 'info', 'manual');
    }, [stopEngineInternal]);

    const resetDailyPnl = useCallback(() => {
        dailyPnlRef.current = 0;
        setDailyPnl(0);
        saveDailyPnl(0);
        addLog('info', 'Daily P/L counter reset to $0.00.');
    }, [addLog]);

    const dismissStopReason = useCallback(() => setStopReason(null), []);

    const clearLogs = useCallback(() => setLogs([]), []);
    const openModal = useCallback(() => {
        lastSnapshotUiPushRef.current = Date.now();
        setMarketSnapshots(edgeScannerTickAggregator.getSnapshot());
        setIsModalOpen(true);
    }, []);
    const closeModal = useCallback(() => setIsModalOpen(false), []);
    const toggleModal = useCallback(() => {
        setIsModalOpen(prev => {
            const next = !prev;
            if (next) {
                lastSnapshotUiPushRef.current = Date.now();
                setMarketSnapshots(edgeScannerTickAggregator.getSnapshot());
            }
            return next;
        });
    }, []);
    const resetButtonPosition = useCallback(() => setPositionResetSignal(n => n + 1), []);

    const effectiveStrategy: EdgeScannerStrategy =
        config.mode === 'over_1' || config.mode === 'under_8' ? config.mode : activeStrategy;
    const activeEntryDigits = useMemo(
        () =>
            getEntryDigitsForMode({
                mode: effectiveStrategy,
                overEntryDigits: config.overEntryDigits,
                underEntryDigits: config.underEntryDigits,
            }),
        [config.overEntryDigits, config.underEntryDigits, effectiveStrategy]
    );
    const activeMarketStats = selectedMarket ? marketSnapshots[selectedMarket] ?? null : null;
    const activeQualification = useMemo(
        () =>
            activeMarketStats
                ? evaluateMarketQualification(activeMarketStats, effectiveStrategy, 15, {
                      entryDigits: activeEntryDigits,
                      requireNoRedGreenOnEntry: config.requireNoRedGreenOnEntry,
                  })
                : null,
        [activeEntryDigits, activeMarketStats, config.requireNoRedGreenOnEntry, effectiveStrategy]
    );

    const comparison = useMemo(
        () =>
            selectBestMarketAndSide(marketSnapshots, {
                mode: 'auto',
                overEntryDigits: config.overEntryDigits,
                underEntryDigits: config.underEntryDigits,
                requireNoRedGreenOnEntry: config.requireNoRedGreenOnEntry,
            }),
        [config.overEntryDigits, config.requireNoRedGreenOnEntry, config.underEntryDigits, marketSnapshots]
    );

    const qualifiedMarketsCount = useMemo(() => {
        return Object.values(marketSnapshots).filter(s => {
            if (config.mode === 'auto') {
                return (
                    evaluateMarketQualification(s, 'over_1', 15, {
                        entryDigits: config.overEntryDigits,
                        requireNoRedGreenOnEntry: config.requireNoRedGreenOnEntry,
                    }).qualified ||
                    evaluateMarketQualification(s, 'under_8', 15, {
                        entryDigits: config.underEntryDigits,
                        requireNoRedGreenOnEntry: config.requireNoRedGreenOnEntry,
                    }).qualified
                );
            }
            return evaluateMarketQualification(s, config.mode, 15, {
                entryDigits: activeEntryDigits,
                requireNoRedGreenOnEntry: config.requireNoRedGreenOnEntry,
            }).qualified;
        }).length;
    }, [
        activeEntryDigits,
        config.mode,
        config.overEntryDigits,
        config.requireNoRedGreenOnEntry,
        config.underEntryDigits,
        marketSnapshots,
    ]);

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
            activeEntryDigits,
            isEntryActivated,
            activeStrategy: effectiveStrategy,
            bestOverCandidate: comparison.bestOver,
            bestUnderCandidate: comparison.bestUnder,
            stopReason,
            dismissStopReason,
            dailyPnl,
            resetDailyPnl,
            pendingConfirmInfo,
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
            resetSession,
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
            activeEntryDigits,
            isEntryActivated,
            effectiveStrategy,
            comparison.bestOver,
            comparison.bestUnder,
            stopReason,
            dismissStopReason,
            dailyPnl,
            resetDailyPnl,
            pendingConfirmInfo,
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
            resetSession,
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
