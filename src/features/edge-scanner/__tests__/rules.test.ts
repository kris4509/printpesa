import {
    computeDigitPercentages,
    computeDigitTrends,
    computeNextStake,
    evaluateEntryBarSafety,
    evaluateMarketQualification,
    extractLastDigit,
    getContractForLossCount,
    selectBestMarketAndSide,
} from '../rules';
import type { MarketDigitStats } from '../types';

const makeStats = (overrides: Partial<MarketDigitStats> = {}): MarketDigitStats => ({
    symbol: 'R_100',
    label: 'Volatility 100 Index',
    shortLabel: 'Vol 100',
    pipSize: 2,
    lastPrice: 123.45,
    lastDigit: 5,
    tickCount: 100,
    percentages: [8, 9, 10, 10, 10, 10, 11, 11, 11, 10],
    previousPercentages: [9, 9, 10, 10, 10, 10, 11, 11, 10, 10],
    trends: [
        'decreasing',
        'constant',
        'constant',
        'constant',
        'constant',
        'constant',
        'constant',
        'constant',
        'increasing',
        'constant',
    ],
    rankMap: {
        0: 'lowest',
        1: 'neutral',
        2: 'neutral',
        3: 'neutral',
        4: 'neutral',
        5: 'neutral',
        6: 'highest',
        7: 'neutral',
        8: 'neutral',
        9: 'neutral',
    },
    updatedAt: Date.now(),
    ...overrides,
});

describe('EdgeScanner rules', () => {
    it('extracts last digit using pip size accurately', () => {
        expect(extractLastDigit(123.4, 2)).toBe(0);
        expect(extractLastDigit(123.45, 2)).toBe(5);
        expect(extractLastDigit(1.2345, 4)).toBe(5);
        expect(extractLastDigit(99.9, 3)).toBe(0);
    });

    it('computes digit percentages summing to 100%', () => {
        const digits = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
        const pcts = computeDigitPercentages(digits);
        expect(pcts).toHaveLength(10);
        pcts.forEach(p => expect(p).toBe(10));
    });

    it('computes trend directions by comparing current vs previous snapshot', () => {
        const prev = [10, 10, 10, 10, 10, 10, 10, 10, 10, 10];
        const curr = [9.5, 10, 10.5, 10, 10, 10, 10, 10, 8, 12];
        const trends = computeDigitTrends(curr, prev);
        expect(trends[0]).toBe('decreasing');
        expect(trends[1]).toBe('constant');
        expect(trends[2]).toBe('increasing');
        expect(trends[8]).toBe('decreasing');
        expect(trends[9]).toBe('increasing');
    });

    it('qualifies Over 1 mode only when D0 and D1 are both < 10% and not increasing', () => {
        const good = makeStats();
        expect(evaluateMarketQualification(good, 'over_1').qualified).toBe(true);

        const d0TooHigh = makeStats({
            percentages: [10, 9, 10, 10, 10, 10, 10, 10, 11, 10],
        });
        expect(evaluateMarketQualification(d0TooHigh, 'over_1').qualified).toBe(false);

        const d1Increasing = makeStats({
            trends: [
                'decreasing',
                'increasing',
                'constant',
                'constant',
                'constant',
                'constant',
                'constant',
                'constant',
                'constant',
                'constant',
            ],
        });
        expect(evaluateMarketQualification(d1Increasing, 'over_1').qualified).toBe(false);
    });

    it('qualifies Under 8 mode only when D8 and D9 are both < 10% and not increasing', () => {
        const good = makeStats({
            percentages: [11, 11, 10, 10, 10, 10, 10, 10, 9, 9],
            trends: [
                'constant',
                'constant',
                'constant',
                'constant',
                'constant',
                'constant',
                'constant',
                'constant',
                'decreasing',
                'constant',
            ],
        });
        expect(evaluateMarketQualification(good, 'under_8').qualified).toBe(true);

        const d9TooHigh = makeStats({
            percentages: [11, 11, 10, 10, 10, 10, 10, 9, 9, 10],
            trends: Array(10).fill('constant'),
        });
        expect(evaluateMarketQualification(d9TooHigh, 'under_8').qualified).toBe(false);

        const d8Increasing = makeStats({
            percentages: [11, 11, 10, 10, 10, 10, 10, 10, 8, 9],
            trends: [
                'constant',
                'constant',
                'constant',
                'constant',
                'constant',
                'constant',
                'constant',
                'constant',
                'increasing',
                'constant',
            ],
        });
        expect(evaluateMarketQualification(d8Increasing, 'under_8').qualified).toBe(false);
    });

    it('matches Over 1 Mode V2.1 recovery sequence: Over 1 -> Over 3 -> Under 6', () => {
        expect(getContractForLossCount('over_1', 0)).toMatchObject({
            contractType: 'DIGITOVER',
            barrier: 1,
            label: 'Over 1',
        });
        expect(getContractForLossCount('over_1', 1)).toMatchObject({
            contractType: 'DIGITOVER',
            barrier: 3,
            label: 'Over 3',
        });
        expect(getContractForLossCount('over_1', 2)).toMatchObject({
            contractType: 'DIGITUNDER',
            barrier: 6,
            label: 'Under 6',
        });
        expect(getContractForLossCount('over_1', 4)).toMatchObject({
            contractType: 'DIGITUNDER',
            barrier: 6,
            label: 'Under 6',
        });
    });

    it('mirrors Under 8 Mode V2.1 recovery sequence: Under 8 -> Under 6 -> Over 4', () => {
        expect(getContractForLossCount('under_8', 0)).toMatchObject({
            contractType: 'DIGITUNDER',
            barrier: 8,
            label: 'Under 8',
        });
        expect(getContractForLossCount('under_8', 1)).toMatchObject({
            contractType: 'DIGITUNDER',
            barrier: 6,
            label: 'Under 6',
        });
        expect(getContractForLossCount('under_8', 2)).toMatchObject({
            contractType: 'DIGITOVER',
            barrier: 4,
            label: 'Over 4',
        });
    });

    it('computes martingale stake on loss and resets to base stake on win', () => {
        expect(computeNextStake(1, 4, true, 2)).toBe(1);
        expect(computeNextStake(1, 1, false, 2)).toBe(2);
        expect(computeNextStake(1, 2, false, 2)).toBe(4);
        expect(computeNextStake(1, 1, false, 1.5)).toBe(1.5);
        // Enforces optional maxStake hard cap
        expect(computeNextStake(1, 5, false, 2, 8)).toBe(8);
    });

    it('supports configurable Over 1 recovery 1 barrier (Over 3 XML vs Over 4)', () => {
        expect(getContractForLossCount('over_1', 1, 3)).toMatchObject({
            contractType: 'DIGITOVER',
            barrier: 3,
            label: 'Over 3',
        });
        expect(getContractForLossCount('over_1', 1, 4)).toMatchObject({
            contractType: 'DIGITOVER',
            barrier: 4,
            label: 'Over 4',
        });
    });

    it('blocks markets when an entry digit has a green (highest) or red (lowest) bar', () => {
        const base = makeStats(); // D0=lowest (red), D6=highest (green)
        expect(evaluateEntryBarSafety(base, [5]).safe).toBe(true);
        expect(evaluateEntryBarSafety(base, [5, 6]).safe).toBe(false);
        expect(evaluateEntryBarSafety(base, [0, 5]).safe).toBe(false);

        const blocked = evaluateMarketQualification(base, 'over_1', 15, {
            entryDigits: [5, 6],
            requireNoRedGreenOnEntry: true,
        });
        expect(blocked.qualified).toBe(false);
        expect(blocked.reasons[0]).toMatch(/green \(highest\)/i);

        const allowed = evaluateMarketQualification(base, 'over_1', 15, {
            entryDigits: [4, 5],
            requireNoRedGreenOnEntry: true,
        });
        expect(allowed.qualified).toBe(true);
    });

    it('auto mode picks the more stable qualifying side between Over 1 and Under 8', () => {
        const overStrong = makeStats({
            symbol: 'R_10',
            shortLabel: 'Vol 10',
            percentages: [7, 7, 11, 11, 11, 10, 11, 11, 11, 10],
            trends: [
                'decreasing',
                'decreasing',
                'constant',
                'constant',
                'constant',
                'constant',
                'constant',
                'constant',
                'constant',
                'constant',
            ],
            rankMap: { 0: 'lowest', 1: 'neutral', 2: 'highest', 3: 'neutral', 4: 'neutral', 5: 'neutral', 6: 'neutral', 7: 'neutral', 8: 'neutral', 9: 'neutral' },
        });
        const underGood = makeStats({
            symbol: 'R_50',
            shortLabel: 'Vol 50',
            percentages: [11, 11, 10, 10, 10, 10, 11, 10, 9, 8],
            trends: [
                'constant',
                'constant',
                'constant',
                'constant',
                'constant',
                'constant',
                'constant',
                'constant',
                'constant',
                'decreasing',
            ],
            rankMap: { 0: 'highest', 1: 'neutral', 2: 'neutral', 3: 'neutral', 4: 'neutral', 5: 'neutral', 6: 'neutral', 7: 'neutral', 8: 'neutral', 9: 'lowest' },
        });

        const result = selectBestMarketAndSide(
            { R_10: overStrong, R_50: underGood },
            {
                mode: 'auto',
                overEntryDigits: [5, 6],
                underEntryDigits: [4, 7, 9],
                requireNoRedGreenOnEntry: true,
            }
        );

        expect(result.bestOver?.stats.symbol).toBe('R_10');
        // R_50 has D9 as lowest (red bar), which is in underEntryDigits [4,7,9] -> blocked!
        expect(result.bestUnder).toBeNull();
        expect(result.best?.strategy).toBe('over_1');
        expect(result.best?.stats.symbol).toBe('R_10');
    });
});
