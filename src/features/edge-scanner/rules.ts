import type {
    DigitTrend,
    EdgeScannerConfig,
    EdgeScannerMode,
    MarketDigitStats,
    MarketQualificationResult,
    TradeContractSpec,
} from './types';

export const DEFAULT_EDGE_SCANNER_CONFIG: EdgeScannerConfig = {
    mode: 'over_1',
    scanDepth: 100,
    baseStake: 1,
    takeProfit: 3,
    stopLoss: 6,
    martingaleMultiplier: 2,
    cooldownSeconds: 5,
    maxConsecutiveLosses: 3,
    resetStakeOnRotate: true,
};

export const TREND_EPSILON = 0.005;

export const getTargetDigitsForMode = (mode: EdgeScannerMode): [number, number] => {
    return mode === 'over_1' ? [0, 1] : [8, 9];
};

export const getModeDisplayName = (mode: EdgeScannerMode): string => {
    return mode === 'over_1'
        ? 'Over 1 (Over Destroyer V2.1 logic)'
        : 'Under 8 (Under Destroyer V2.1 logic)';
};

export const getModeShortLabel = (mode: EdgeScannerMode): string => {
    return mode === 'over_1' ? 'Over 1' : 'Under 8';
};

/**
 * Compute digit percentages (0..9) from a rolling array of digits.
 */
export const computeDigitPercentages = (digits: readonly number[]): number[] => {
    const counts = new Array<number>(10).fill(0);
    let total = 0;

    for (let i = 0; i < digits.length; i += 1) {
        const d = digits[i];
        if (Number.isInteger(d) && d >= 0 && d <= 9) {
            counts[d] += 1;
            total += 1;
        }
    }

    if (total === 0) {
        return new Array<number>(10).fill(0);
    }

    return counts.map(count => Number(((count / total) * 100).toFixed(2)));
};

/**
 * Compute trend directions by comparing the current window's percentages
 * against the previous snapshot.
 */
export const computeDigitTrends = (
    currentPercentages: readonly number[],
    previousPercentages: readonly number[] | null
): DigitTrend[] => {
    if (!previousPercentages || previousPercentages.length !== 10) {
        return new Array<DigitTrend>(10).fill('constant');
    }

    return currentPercentages.map((pct, digit) => {
        const prev = previousPercentages[digit] ?? pct;
        const delta = pct - prev;
        if (delta > TREND_EPSILON) return 'increasing';
        if (delta < -TREND_EPSILON) return 'decreasing';
        return 'constant';
    });
};

/**
 * Evaluate whether a market satisfies the EdgeScanner entry qualification rules:
 * - Over 1 Mode: digits 0 and 1 must BOTH be < 10%, and both must be 'decreasing' or 'constant'.
 * - Under 8 Mode: digits 8 and 9 must BOTH be < 10%, and both must be 'decreasing' or 'constant'.
 */
export const evaluateMarketQualification = (
    stats: MarketDigitStats | null | undefined,
    mode: EdgeScannerMode,
    minTicks = 15
): MarketQualificationResult => {
    const targetDigits = getTargetDigitsForMode(mode);

    if (!stats || stats.tickCount < minTicks) {
        return {
            qualified: false,
            targetDigits,
            reasons: [`Collecting ticks (${stats?.tickCount ?? 0}/${minTicks})`],
            score: Number.POSITIVE_INFINITY,
        };
    }

    const reasons: string[] = [];
    let score = 0;

    for (const digit of targetDigits) {
        const pct = stats.percentages[digit] ?? 100;
        const trend = stats.trends[digit] ?? 'constant';
        score += pct;

        if (pct >= 10) {
            reasons.push(`Digit ${digit} is ${pct.toFixed(1)}% (must be < 10%)`);
        }
        if (trend === 'increasing') {
            reasons.push(`Digit ${digit} trend is increasing`);
        }
    }

    return {
        qualified: reasons.length === 0,
        targetDigits,
        reasons,
        score: Number(score.toFixed(2)),
    };
};

/**
 * Independent contract & recovery sequence matching the V2.1 Destroyer references:
 * - Over 1 Mode:
 *   - 0 losses: Over 1 (DIGITOVER, barrier 1)
 *   - 1 loss:   Over 4 (DIGITOVER, barrier 4)
 *   - 2+ losses: Under 6 (DIGITUNDER, barrier 6)
 * - Under 8 Mode (mirrors Under Destroyer V2.1):
 *   - 0 losses: Under 8 (DIGITUNDER, barrier 8)
 *   - 1 loss:   Under 6 (DIGITUNDER, barrier 6)
 *   - 2+ losses: Over 4 (DIGITOVER, barrier 4)
 */
export const getContractForLossCount = (
    mode: EdgeScannerMode,
    lossCount: number
): TradeContractSpec => {
    const safeLoss = Math.max(0, Math.floor(lossCount));

    if (mode === 'over_1') {
        if (safeLoss === 0) {
            return {
                contractType: 'DIGITOVER',
                barrier: 1,
                label: 'Over 1',
                stepLabel: 'Base Entry',
            };
        }
        if (safeLoss === 1) {
            return {
                contractType: 'DIGITOVER',
                barrier: 4,
                label: 'Over 4',
                stepLabel: 'Recovery 1',
            };
        }
        return {
            contractType: 'DIGITUNDER',
            barrier: 6,
            label: 'Under 6',
            stepLabel: 'Recovery 2',
        };
    }

    // Under 8 Mode (mirrors Under Destroyer V2.1.xml: Under 8 -> Under 6 -> Over 4)
    if (safeLoss === 0) {
        return {
            contractType: 'DIGITUNDER',
            barrier: 8,
            label: 'Under 8',
            stepLabel: 'Base Entry',
        };
    }
    if (safeLoss === 1) {
        return {
            contractType: 'DIGITUNDER',
            barrier: 6,
            label: 'Under 6',
            stepLabel: 'Recovery 1',
        };
    }
    return {
        contractType: 'DIGITOVER',
        barrier: 4,
        label: 'Over 4',
        stepLabel: 'Recovery 2',
    };
};

/**
 * Compute stake for the next trade after a result.
 */
export const computeNextStake = (
    baseStake: number,
    currentStake: number,
    won: boolean,
    martingaleMultiplier: number
): number => {
    if (won) {
        return Number(Math.max(0.35, baseStake).toFixed(2));
    }
    const mult = Number.isFinite(martingaleMultiplier) && martingaleMultiplier >= 1 ? martingaleMultiplier : 1;
    return Number(Math.max(0.35, currentStake * mult).toFixed(2));
};

/**
 * Extract the last decimal digit using the market's pip size.
 */
export const extractLastDigit = (price: number, pipSize: number): number => {
    const fixed = price.toFixed(pipSize);
    return parseInt(fixed.charAt(fixed.length - 1), 10);
};
