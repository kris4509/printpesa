import { getDigitDistribution, getDigitTrends } from '@/utils/digit-statistics';
import type {
    DigitTrend,
    EdgeScannerConfig,
    EdgeScannerMode,
    EdgeScannerStrategy,
    MarketDigitStats,
    MarketQualificationResult,
    TradeContractSpec,
} from './types';

export const DEFAULT_EDGE_SCANNER_CONFIG: EdgeScannerConfig = {
    mode: 'over_1',
    scanDepth: 1000,
    baseStake: 1,
    takeProfit: 3,
    stopLoss: 6,
    martingaleMultiplier: 2,
    cooldownSeconds: 8,
    maxConsecutiveLosses: 3,
    resetStakeOnRotate: true,
    overEntryDigits: [5, 6],
    underEntryDigits: [4, 7, 9],
    requireEntryTrigger: true,
    requireNoRedGreenOnEntry: true,
    maxStake: 8,
    confirmTicks: 3,
    overRecovery1Barrier: 3,
    dailyCapEnabled: false,
    dailyProfitCap: 6,
    dailyLossCap: 6,
    soundAlertsEnabled: true,
};

export const getEntryDigitsForMode = (
    config: Pick<EdgeScannerConfig, 'mode' | 'overEntryDigits' | 'underEntryDigits'>
): number[] => {
    const raw = config.mode === 'over_1' ? config.overEntryDigits : config.underEntryDigits;
    return Array.from(new Set(raw.filter(d => Number.isInteger(d) && d >= 0 && d <= 9))).sort((a, b) => a - b);
};

/**
 * Evaluate whether the configured entry digits avoid green ('highest')
 * and red ('lowest') bars from Dcircles/Deriv digit distribution.
 */
export const evaluateEntryBarSafety = (
    stats: MarketDigitStats | null | undefined,
    entryDigits: readonly number[]
): { safe: boolean; blocked: Array<{ digit: number; rank: 'highest' | 'lowest' }> } => {
    if (!stats || !stats.rankMap || entryDigits.length === 0) {
        return { safe: true, blocked: [] };
    }

    const blocked: Array<{ digit: number; rank: 'highest' | 'lowest' }> = [];
    for (const digit of entryDigits) {
        const rank = stats.rankMap[digit];
        if (rank === 'highest' || rank === 'lowest') {
            blocked.push({ digit, rank });
        }
    }

    return {
        safe: blocked.length === 0,
        blocked,
    };
};

export const TREND_EPSILON = 0.005;

export const getTargetDigitsForMode = (mode: EdgeScannerMode): [number, number] => {
    return mode === 'under_8' ? [8, 9] : [0, 1];
};

export const getModeDisplayName = (mode: EdgeScannerMode): string => {
    if (mode === 'auto') return 'Auto (Best of Over 1 / Under 8)';
    return mode === 'over_1'
        ? 'Over 1 (Over Destroyer V2.1 logic)'
        : 'Under 8 (Under Destroyer V2.1 logic)';
};

export const getModeShortLabel = (mode: EdgeScannerMode): string => {
    if (mode === 'auto') return 'Auto';
    return mode === 'over_1' ? 'Over 1' : 'Under 8';
};

export interface MarketSideCandidate {
    stats: MarketDigitStats;
    strategy: EdgeScannerStrategy;
    qualification: MarketQualificationResult;
    /** Lower is better: target digit % sum minus bonus for actively decreasing digits */
    stabilityScore: number;
}

/**
 * Evaluate and rank the best qualifying market + strategy side.
 * - If mode is 'over_1' or 'under_8', only considers that side.
 * - If mode is 'auto', compares both 'over_1' and 'under_8' across all markets.
 */
export const selectBestMarketAndSide = (
    snapshot: Record<string, MarketDigitStats>,
    config: Pick<
        EdgeScannerConfig,
        'mode' | 'overEntryDigits' | 'underEntryDigits' | 'requireNoRedGreenOnEntry'
    >,
    options?: {
        excludeSymbol?: string | null;
        penalizedSymbols?: Set<string>;
        minTicks?: number;
    }
): {
    best: MarketSideCandidate | null;
    bestOver: MarketSideCandidate | null;
    bestUnder: MarketSideCandidate | null;
} => {
    const minTicks = options?.minTicks ?? 15;
    const strategies: EdgeScannerStrategy[] =
        config.mode === 'auto' ? ['over_1', 'under_8'] : [config.mode];

    const scoreCandidate = (
        stats: MarketDigitStats,
        strategy: EdgeScannerStrategy
    ): MarketSideCandidate | null => {
        const entryDigits = getEntryDigitsForMode({
            mode: strategy,
            overEntryDigits: config.overEntryDigits,
            underEntryDigits: config.underEntryDigits,
        });
        const qualification = evaluateMarketQualification(stats, strategy, minTicks, {
            entryDigits,
            requireNoRedGreenOnEntry: config.requireNoRedGreenOnEntry,
        });
        if (!qualification.qualified) return null;

        // Stability bonus: favor digits actively decreasing rather than sitting flat near 10%
        let decreasingCount = 0;
        for (const d of qualification.targetDigits) {
            if (stats.trends[d] === 'decreasing') decreasingCount += 1;
        }
        const stabilityScore = Number((qualification.score - decreasingCount * 0.5).toFixed(2));
        return { stats, strategy, qualification, stabilityScore };
    };

    const pickTop = (candidates: MarketSideCandidate[]): MarketSideCandidate | null => {
        if (candidates.length === 0) return null;
        candidates.sort((a, b) => {
            const aPen = options?.penalizedSymbols?.has(a.stats.symbol) ?? false;
            const bPen = options?.penalizedSymbols?.has(b.stats.symbol) ?? false;
            if (aPen !== bPen) return aPen ? 1 : -1;
            return a.stabilityScore - b.stabilityScore;
        });
        return candidates[0];
    };

    const overCandidates: MarketSideCandidate[] = [];
    const underCandidates: MarketSideCandidate[] = [];

    Object.values(snapshot).forEach(stats => {
        if (options?.excludeSymbol && stats.symbol === options.excludeSymbol) return;
        if (strategies.includes('over_1')) {
            const c = scoreCandidate(stats, 'over_1');
            if (c) overCandidates.push(c);
        }
        if (strategies.includes('under_8')) {
            const c = scoreCandidate(stats, 'under_8');
            if (c) underCandidates.push(c);
        }
    });

    const bestOver = pickTop(overCandidates);
    const bestUnder = pickTop(underCandidates);
    const best = pickTop([...overCandidates, ...underCandidates]);

    return { best, bestOver, bestUnder };
};

/**
 * Compute digit percentages (0..9) using the exact same helper
 * as Dcircles / Mini Dcircles (2-decimal SmartChart precision).
 */
export const computeDigitPercentages = (digits: readonly number[]): number[] => {
    if (!digits.length) {
        return new Array<number>(10).fill(0);
    }
    const { percentages } = getDigitDistribution(digits);
    return percentages.map(pct => Number(pct));
};

/**
 * Compute trend directions using the same helper as Dcircles / Mini Dcircles,
 * mapped to EdgeScanner's trend labels.
 */
export const computeDigitTrendsFromDigits = (digits: readonly number[]): DigitTrend[] => {
    return getDigitTrends(digits).map(trend => {
        if (trend.direction === 'up') return 'increasing';
        if (trend.direction === 'down') return 'decreasing';
        return 'constant';
    });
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
    minTicks = 15,
    options?: {
        entryDigits?: readonly number[];
        requireNoRedGreenOnEntry?: boolean;
    }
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
            reasons.push(`Digit ${digit} is ${pct.toFixed(2)}% (must be < 10%)`);
        }
        if (trend === 'increasing') {
            reasons.push(`Digit ${digit} trend is increasing`);
        }
    }

    if (options?.requireNoRedGreenOnEntry && options.entryDigits && options.entryDigits.length > 0) {
        const safety = evaluateEntryBarSafety(stats, options.entryDigits);
        if (!safety.safe) {
            for (const b of safety.blocked) {
                const colorLabel = b.rank === 'highest' ? 'green (highest)' : 'red (lowest)';
                reasons.push(`Entry digit ${b.digit} has ${colorLabel} bar`);
            }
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
 * - Over 1 Mode (matches Over Destroyer V2.1.xml):
 *   - 0 losses: Over 1 (DIGITOVER, barrier 1)
 *   - 1 loss:   Over 3 (DIGITOVER, barrier 3 by default; configurable to 4)
 *   - 2+ losses: Under 6 (DIGITUNDER, barrier 6)
 * - Under 8 Mode (mirrors Under Destroyer V2.1.xml):
 *   - 0 losses: Under 8 (DIGITUNDER, barrier 8)
 *   - 1 loss:   Under 6 (DIGITUNDER, barrier 6)
 *   - 2+ losses: Over 4 (DIGITOVER, barrier 4)
 */
export const getContractForLossCount = (
    mode: EdgeScannerMode,
    lossCount: number,
    overRecovery1Barrier: 3 | 4 = 3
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
                barrier: overRecovery1Barrier,
                label: `Over ${overRecovery1Barrier}`,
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
 * Compute stake for the next trade after a result, optionally clamped by maxStake.
 */
export const computeNextStake = (
    baseStake: number,
    currentStake: number,
    won: boolean,
    martingaleMultiplier: number,
    maxStake?: number
): number => {
    let next: number;
    if (won) {
        next = Math.max(0.35, baseStake);
    } else {
        const mult = Number.isFinite(martingaleMultiplier) && martingaleMultiplier >= 1 ? martingaleMultiplier : 1;
        next = Math.max(0.35, currentStake * mult);
    }
    if (typeof maxStake === 'number' && Number.isFinite(maxStake) && maxStake >= 0.35) {
        next = Math.min(next, maxStake);
    }
    return Number(next.toFixed(2));
};

/**
 * Extract the last decimal digit using the market's pip size.
 */
export const extractLastDigit = (price: number, pipSize: number): number => {
    const fixed = price.toFixed(pipSize);
    return parseInt(fixed.charAt(fixed.length - 1), 10);
};
