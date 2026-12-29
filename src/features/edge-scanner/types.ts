export type EdgeScannerMode = 'over_1' | 'under_8';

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
