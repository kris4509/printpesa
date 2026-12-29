import type { TDigitDistributionRank } from '@/utils/digit-statistics';

export type EdgeScannerStrategy = 'over_1' | 'under_8';
export type EdgeScannerMode = EdgeScannerStrategy | 'auto';

export type EdgeScannerState =
    | 'IDLE'
    | 'SCANNING'
    | 'QUALIFIED'
    | 'TRADING'
    | 'WATCHING'
    | 'COOLDOWN'
    | 'ROTATING'
    | 'STOPPED';

export type DigitTrend = 'increasing' | 'decreasing' | 'constant';

export interface EdgeScannerConfig {
    mode: EdgeScannerMode;
    scanDepth: number;
    baseStake: number;
    takeProfit: number;
    stopLoss: number;
    martingaleMultiplier: number;
    cooldownSeconds: number;
    maxConsecutiveLosses: number;
    resetStakeOnRotate: boolean;
    /** Entry point digits (0-9) that trigger trade start (V2.1 EntryPointActivated latch) */
    overEntryDigits: number[];
    underEntryDigits: number[];
    /** Require last digit to hit an entry digit before starting trades on a market */
    requireEntryTrigger: boolean;
    /** Require entry digit(s) to NOT be highest (green) or lowest (red) bar */
    requireNoRedGreenOnEntry: boolean;
    /** Hard stake ceiling enforced before every order */
    maxStake: number;
    /** Consecutive qualifying ticks required before locking a market */
    confirmTicks: number;
    /** Over 1 mode 1st recovery barrier: 3 (V2.1 XML) or 4 (default) */
    overRecovery1Barrier: 3 | 4;
    /** Enable/disable daily profit & loss cap */
    dailyCapEnabled: boolean;
    dailyProfitCap: number;
    dailyLossCap: number;
    /** Subtle Web Audio chimes on Target Profit, Stop Loss, and qualification */
    soundAlertsEnabled: boolean;
}

export interface MarketDigitStats {
    symbol: string;
    label: string;
    shortLabel: string;
    pipSize: number;
    lastPrice: number | null;
    lastDigit: number | null;
    tickCount: number;
    /** Digit percentages (0..9), each 0..100 */
    percentages: number[];
    /** Previous snapshot digit percentages (0..9) for trend comparison */
    previousPercentages: number[];
    /** Trend direction per digit (0..9) */
    trends: DigitTrend[];
    /** Rank per digit matching Dcircles/Deriv ('highest' = green bar, 'lowest' = red bar) */
    rankMap: Record<number, TDigitDistributionRank>;
    updatedAt: number;
}

export interface TradeContractSpec {
    contractType: 'DIGITOVER' | 'DIGITUNDER';
    barrier: number;
    label: string;
    stepLabel: string;
}

export interface EdgeScannerLogEntry {
    id: string;
    timestamp: string;
    level: 'info' | 'success' | 'warn' | 'error';
    message: string;
}

export interface EdgeScannerTradeRecord {
    contractId: number;
    symbol: string;
    label: string;
    stake: number;
    profit: number;
    won: boolean;
    timestamp: string;
    exitSpot?: string;
}

export interface EdgeScannerPosition {
    x: number;
    y: number;
}

export interface MarketQualificationResult {
    qualified: boolean;
    targetDigits: number[];
    reasons: string[];
    /** Lower sum of target digit percentages indicates stronger edge */
    score: number;
}
