import {
    getDigitCounts,
    getDigitDistribution,
    getDigitFrequency,
    getDigitPercentage,
    getDigitTrends,
} from '../digit-statistics';

describe('digit statistics', () => {
    it('counts valid digits and ignores values outside the digit range', () => {
        expect(getDigitCounts([0, 1, 1, 9, -1, 10])).toEqual([1, 2, 0, 0, 0, 0, 0, 0, 0, 1]);
    });

    it('calculates digit percentages from valid ticks and returns one shared rank map', () => {
        const { counts, percentages, rankMap } = getDigitDistribution([0, 1, 1, 9, -1, 10]);

        expect(counts).toEqual([1, 2, 0, 0, 0, 0, 0, 0, 0, 1]);
        expect(percentages).toEqual([
            '25.00',
            '50.00',
            '0.00',
            '0.00',
            '0.00',
            '0.00',
            '0.00',
            '0.00',
            '0.00',
            '25.00',
        ]);
        expect(rankMap[1]).toBe('highest');
        expect(rankMap[0]).toBe('second');
        expect(rankMap[2]).toBe('lowest');
    });

    it('returns frequency-ranked digits with deterministic tie-breaking', () => {
        const digits = [1, 1, 2, 2, 2, 4];

        expect(getDigitFrequency(digits, 'MOST_FREQUENT')).toBe(2);
        expect(getDigitFrequency(digits, 'SECOND_MOST_FREQUENT')).toBe(1);
        expect(getDigitFrequency(digits, 'LEAST_FREQUENT')).toBe(0);
        expect(getDigitFrequency(digits, 'SECOND_LEAST_FREQUENT')).toBe(4);
        expect(getDigitFrequency([3, 2, 3, 2], 'MOST_FREQUENT')).toBe(2);
    });

    it('returns null for frequency analysis without valid digits', () => {
        expect(getDigitFrequency([], 'MOST_FREQUENT')).toBeNull();
        expect(getDigitFrequency([-1, 10], 'MOST_FREQUENT')).toBeNull();
    });

    it('calculates even and odd percentages', () => {
        expect(getDigitPercentage([0, 1, 2, 3], 'EVEN_PERCENTAGE')).toBe(50);
        expect(getDigitPercentage([0, 1, 2, 3], 'ODD_PERCENTAGE')).toBe(50);
    });

    it('calculates strict over and under percentages against the selected digit', () => {
        const digits = [0, 2, 3, 4];

        expect(getDigitPercentage(digits, 'OVER', 2)).toBe(50);
        expect(getDigitPercentage(digits, 'UNDER', 3)).toBe(50);
        expect(getDigitPercentage(digits, 'OVER', 9)).toBe(0);
    });

    it('returns null for empty input or an invalid barrier', () => {
        expect(getDigitPercentage([], 'EVEN_PERCENTAGE')).toBeNull();
        expect(getDigitPercentage([1, 2], 'OVER', 10)).toBeNull();
    });

    it('returns flat trends when there are too few valid digits', () => {
        const trends = getDigitTrends([1, 2, 3]);

        expect(trends).toHaveLength(10);
        expect(trends.every(t => t.direction === 'flat' && t.delta === 0 && t.lookback === 0)).toBe(true);
    });

    it('detects gaining, decreasing, and flat digits over the rolling lookback window', () => {
        // 80 earlier digits (all 0), followed by 20 recent digits (all 5) => window_size = 20
        const digits = [...Array<number>(80).fill(0), ...Array<number>(20).fill(5)];
        const trends = getDigitTrends(digits);

        expect(trends[5]).toEqual({ direction: 'up', delta: 20, lookback: 20 });
        expect(trends[0]).toEqual({ direction: 'down', delta: -20, lookback: 20 });
        expect(trends[1]).toEqual({ direction: 'flat', delta: 0, lookback: 20 });
    });
});
