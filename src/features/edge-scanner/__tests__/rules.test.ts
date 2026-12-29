import {
    computeDigitPercentages,
    computeDigitTrends,
    computeNextStake,
    evaluateMarketQualification,
    extractLastDigit,
    getContractForLossCount,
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

    it('matches Over 1 Mode V2.1 recovery sequence: Over 1 -> Over 4 -> Under 6', () => {
        expect(getContractForLossCount('over_1', 0)).toMatchObject({
            contractType: 'DIGITOVER',
            barrier: 1,
            label: 'Over 1',
        });
        expect(getContractForLossCount('over_1', 1)).toMatchObject({
            contractType: 'DIGITOVER',
            barrier: 4,
            label: 'Over 4',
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
    });
});
