export type EdgeScannerAlertKind = 'qualified' | 'take_profit' | 'stop_loss';

/**
 * Plays a subtle Web Audio API chime with no external audio assets.
 * Safe no-op in browsers/environments without AudioContext.
 */
export const playEdgeScannerAlert = (kind: EdgeScannerAlertKind): void => {
    try {
        const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
        if (!AudioCtx) return;

        const ctx = new AudioCtx();
        const now = ctx.currentTime;

        const playTone = (freq: number, startOffset: number, duration: number, gainPeak: number) => {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = 'sine';
            osc.frequency.setValueAtTime(freq, now + startOffset);
            gain.gain.setValueAtTime(0.0001, now + startOffset);
            gain.gain.exponentialRampToValueAtTime(gainPeak, now + startOffset + 0.02);
            gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration);
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.start(now + startOffset);
            osc.stop(now + startOffset + duration + 0.02);
        };

        if (kind === 'take_profit') {
            playTone(587.33, 0, 0.14, 0.06); // D5
            playTone(880, 0.12, 0.22, 0.07); // A5
        } else if (kind === 'stop_loss') {
            playTone(392, 0, 0.16, 0.07); // G4
            playTone(293.66, 0.14, 0.26, 0.07); // D4
        } else {
            playTone(784, 0, 0.1, 0.04); // G5
        }

        window.setTimeout(() => {
            ctx.close().catch(() => {});
        }, 700);
    } catch {
        // Ignore audio errors (autoplay restrictions, headless envs)
    }
};
