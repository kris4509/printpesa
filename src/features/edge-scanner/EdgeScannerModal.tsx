import React, { useEffect, useRef, useState } from 'react';
import { observer } from 'mobx-react-lite';
import {
    Activity,
    ArrowDownRight,
    ArrowUpRight,
    Download,
    Minus,
    Pause,
    Play,
    Radar,
    RotateCcw,
    Square,
    Volume2,
    VolumeX,
    X,
} from 'lucide-react';
import { useStore } from '@/hooks/useStore';
import { VOLATILITY_MARKETS } from '@/constants/dcircles-markets';
import { useEdgeScanner } from './EdgeScannerContext';
import { EdgeScannerConfetti } from './EdgeScannerConfetti';
import {
    evaluateMarketQualification,
    getContractForLossCount,
    getModeDisplayName,
    getTargetDigitsForMode,
} from './rules';
import type { DigitTrend } from './types';

const renderTrendIcon = (trend: DigitTrend) => {
    if (trend === 'increasing') return <ArrowUpRight size={11} strokeWidth={2.5} />;
    if (trend === 'decreasing') return <ArrowDownRight size={11} strokeWidth={2.5} />;
    return <Minus size={11} strokeWidth={2.5} />;
};

const trendShortLabel = (trend: DigitTrend): string => {
    if (trend === 'increasing') return 'INC';
    if (trend === 'decreasing') return 'DEC';
    return 'CST';
};

export const EdgeScannerModal: React.FC = observer(() => {
    const store = useStore();
    const client = store?.client;

    const {
        isModalOpen,
        closeModal,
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
        activeStrategy,
        bestOverCandidate,
        bestUnderCandidate,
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
    } = useEdgeScanner();

    const [showHistory, setShowHistory] = useState(false);
    const [confettiKey, setConfettiKey] = useState(0);
    const [confettiIntensity, setConfettiIntensity] = useState<'win' | 'target'>('win');
    const [lossImpactActive, setLossImpactActive] = useState(false);
    const prevWinsRef = useRef<number>(winsCount);
    const prevStopTypeRef = useRef<string | null>(stopReason?.type ?? null);

    useEffect(() => {
        if (winsCount > prevWinsRef.current) {
            setConfettiIntensity(stopReason?.type === 'take_profit' ? 'target' : 'win');
            setConfettiKey(k => k + 1);
        }
        prevWinsRef.current = winsCount;
    }, [winsCount, stopReason?.type]);

    useEffect(() => {
        const nextType = stopReason?.type ?? null;
        if (nextType === 'take_profit' && prevStopTypeRef.current !== 'take_profit') {
            setConfettiIntensity('target');
            setConfettiKey(k => k + 1);
        } else if (
            (nextType === 'stop_loss' || nextType === 'max_losses') &&
            prevStopTypeRef.current !== nextType
        ) {
            setLossImpactActive(true);
            const timer = window.setTimeout(() => setLossImpactActive(false), 850);
            prevStopTypeRef.current = nextType;
            return () => window.clearTimeout(timer);
        }
        prevStopTypeRef.current = nextType;
    }, [stopReason?.type]);

    if (!isModalOpen) return null;

    const displayState = isPaused ? 'PAUSED' : engineState;
    const stateClass = displayState.toLowerCase();
    const targetDigits = getTargetDigitsForMode(activeStrategy);
    const nextContractSpec = getContractForLossCount(
        activeStrategy,
        consecutiveLosses,
        config.overRecovery1Barrier
    );

    const exportTradesCsv = () => {
        if (recentTrades.length === 0) return;
        const header = 'Time,Contract ID,Market,Contract,Exit Spot,Stake,Profit,Result\n';
        const rows = recentTrades
            .map(
                t =>
                    `${t.timestamp},${t.contractId},${t.symbol},${t.label},${t.exitSpot ?? ''},${t.stake.toFixed(2)},${t.profit.toFixed(2)},${t.won ? 'WIN' : 'LOSS'}`
            )
            .join('\n');
        const blob = new Blob([header + rows], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `edgescanner-trades-${new Date().toISOString().slice(0, 10)}.csv`;
        link.click();
        URL.revokeObjectURL(url);
    };

    const accountBalance = client?.balance ? Number(client.balance).toFixed(2) : '--';
    const accountCurrency = client?.currency || 'USD';
    const accountId = client?.loginid || 'Not signed in';

    const isTradeRunning = isAutoTrading && !isPaused;
    const isActiveEngine = engineState !== 'IDLE' && engineState !== 'STOPPED';
    const isConfigLocked = isTradeRunning || Boolean(activeContractId);

    const handleNumberChange = (key: keyof typeof config, raw: string, min: number, max?: number) => {
        const value = Number(raw);
        if (!Number.isFinite(value)) return;
        const clamped = max !== undefined ? Math.min(max, Math.max(min, value)) : Math.max(min, value);
        updateConfig({ [key]: clamped });
    };

    const toggleEntryDigit = (digit: number) => {
        const key = activeStrategy === 'over_1' ? 'overEntryDigits' : 'underEntryDigits';
        const current = activeStrategy === 'over_1' ? config.overEntryDigits : config.underEntryDigits;
        if (current.includes(digit)) {
            if (current.length <= 1) return; // keep at least 1 entry digit
            updateConfig({ [key]: current.filter(d => d !== digit) });
        } else {
            updateConfig({ [key]: [...current, digit].sort((a, b) => a - b) });
        }
    };

    return (
        <div
            className='es-modal-backdrop'
            role='dialog'
            aria-modal='true'
            aria-labelledby='edge-scanner-title'
            onClick={e => {
                if (e.target === e.currentTarget) closeModal();
            }}
        >
            <div className={`es-modal${lossImpactActive ? ' es-modal--loss-shake' : ''}`}>
                <EdgeScannerConfetti triggerKey={confettiKey} intensity={confettiIntensity} />
                {lossImpactActive && <div className='es-loss-vignette' aria-hidden='true' />}
                {/* Header */}
                <div className='es-modal__header'>
                    <div className='es-modal__title-group'>
                        <div className='es-modal__logo-mark'>
                            <Radar size={18} strokeWidth={2.2} />
                        </div>
                        <div>
                            <h2 id='edge-scanner-title' className='es-modal__title'>
                                EdgeScanner
                            </h2>
                            <p className='es-modal__subtitle'>Digit Entry &amp; Recovery Engine</p>
                        </div>
                    </div>

                    <div className='es-modal__header-actions'>
                        <div className='es-modal__account-pill' title='Shared PrintPesa Deriv session'>
                            <span>{accountId}</span>
                            <strong>
                                {accountBalance} {accountCurrency}
                            </strong>
                        </div>
                        <button
                            type='button'
                            className='es-modal__icon-btn'
                            onClick={() => updateConfig({ soundAlertsEnabled: !config.soundAlertsEnabled })}
                            title={config.soundAlertsEnabled ? 'Mute sound alerts' : 'Enable sound alerts'}
                        >
                            {config.soundAlertsEnabled ? <Volume2 size={13} /> : <VolumeX size={13} />}
                        </button>
                        <button
                            type='button'
                            className='es-modal__icon-btn'
                            onClick={resetButtonPosition}
                            title='Reset floating EdgeScanner button position'
                        >
                            <RotateCcw size={13} />
                            Reset Position
                        </button>
                        <button
                            type='button'
                            className='es-modal__icon-btn es-modal__icon-btn--close'
                            onClick={closeModal}
                            aria-label='Close EdgeScanner'
                        >
                            <X size={16} />
                        </button>
                    </div>
                </div>

                {/* Body */}
                <div className='es-modal__body'>
                    {/* Live Status Bar */}
                    <div className='es-modal__status-bar'>
                        <div className='es-modal__state-group'>
                            <span className={`es-modal__state-pill es-modal__state-pill--${stateClass}`}>
                                <Activity size={13} />
                                {displayState}
                                {displayState === 'COOLDOWN' && cooldownRemaining > 0
                                    ? ` (${cooldownRemaining}s)`
                                    : ''}
                            </span>
                            <span style={{ fontSize: '1.1rem', color: '#94a3b8' }}>
                                Stream:{' '}
                                <strong style={{ color: isStreamConnected ? '#10b981' : '#94a3b8' }}>
                                    {isStreamConnected ? 'LIVE (13 Vol)' : isActiveEngine ? 'CONNECTING' : 'STANDBY'}
                                </strong>
                                {streamError ? ` • ${streamError}` : ''}
                            </span>
                            {activeContractId && (
                                <span style={{ fontSize: '1.1rem', color: '#22d3ee', fontFamily: 'monospace' }}>
                                    Contract #{activeContractId} ({activeContractLabel})
                                </span>
                            )}
                        </div>

                        <div className='es-modal__metrics'>
                            <div className='es-modal__metric'>
                                <span className='es-modal__metric-label'>Session P/L</span>
                                <span
                                    className={`es-modal__metric-value${
                                        sessionProfit > 0
                                            ? ' es-modal__metric-value--pos'
                                            : sessionProfit < 0
                                            ? ' es-modal__metric-value--neg'
                                            : ''
                                    }`}
                                >
                                    {sessionProfit >= 0 ? '+' : '-'}${Math.abs(sessionProfit).toFixed(2)}
                                </span>
                            </div>
                            <div className='es-modal__metric'>
                                <span className='es-modal__metric-label'>Next Stake</span>
                                <span className='es-modal__metric-value'>${currentStake.toFixed(2)}</span>
                            </div>
                            <div className='es-modal__metric'>
                                <span className='es-modal__metric-label'>Next Contract</span>
                                <span className='es-modal__metric-value' style={{ color: '#22d3ee' }}>
                                    {nextContractSpec.label}
                                </span>
                            </div>
                            <div className='es-modal__metric'>
                                <span className='es-modal__metric-label'>W / L</span>
                                <span className='es-modal__metric-value'>
                                    {winsCount}/{lossesCount} ({tradesCount})
                                </span>
                            </div>
                            <button
                                type='button'
                                className='es-modal__icon-btn'
                                onClick={resetSession}
                                disabled={Boolean(activeContractId)}
                                title='Reset Session P/L, W/L counter, and recovery stake'
                                style={{ padding: '0.45rem 0.75rem', fontSize: '1.05rem' }}
                            >
                                <RotateCcw size={12} />
                                Reset P/L
                            </button>
                        </div>
                    </div>

                    {/* Stop Reason Banner */}
                    {stopReason && (
                        <div
                            className={`es-modal__stop-banner es-modal__stop-banner--${stopReason.type}`}
                            role='status'
                            aria-live='polite'
                        >
                            <div className='es-modal__stop-banner-content'>
                                <strong>
                                    {stopReason.type === 'take_profit'
                                        ? 'TARGET PROFIT HIT'
                                        : stopReason.type === 'stop_loss'
                                        ? 'STOP LOSS HIT'
                                        : stopReason.type === 'max_losses'
                                        ? 'MAX LOSS GUARD HIT'
                                        : stopReason.type === 'daily_cap'
                                        ? 'DAILY CAP HIT'
                                        : 'ENGINE STOPPED'}
                                </strong>
                                <span>{stopReason.message}</span>
                            </div>
                            <button
                                type='button'
                                className='es-modal__stop-banner-close'
                                onClick={dismissStopReason}
                                aria-label='Dismiss stop message'
                            >
                                <X size={14} />
                            </button>
                        </div>
                    )}

                    {/* Mode Selector */}
                    <div className='es-modal__section'>
                        <div className='es-modal__section-header'>
                            <h3 className='es-modal__section-title'>Strategy Mode</h3>
                            <span style={{ fontSize: '1.05rem', color: '#64748b' }}>
                                {config.mode === 'auto'
                                    ? `Active Side: ${activeStrategy === 'over_1' ? 'Over 1 (D0 & D1)' : 'Under 8 (D8 & D9)'}`
                                    : `Target Digits: D${targetDigits[0]} & D${targetDigits[1]} < 10% (DEC / CST)`}
                            </span>
                        </div>
                        <div className='es-modal__mode-grid es-modal__mode-grid--three'>
                            <button
                                type='button'
                                disabled={isConfigLocked}
                                className={`es-modal__mode-btn${
                                    config.mode === 'over_1' ? ' es-modal__mode-btn--active' : ''
                                }`}
                                onClick={() => updateConfig({ mode: 'over_1' })}
                            >
                                <span className='es-modal__mode-name'>{getModeDisplayName('over_1')}</span>
                                <span className='es-modal__mode-desc'>
                                    Over 1 → L1: Over {config.overRecovery1Barrier} → L2+: Under 6
                                </span>
                            </button>
                            <button
                                type='button'
                                disabled={isConfigLocked}
                                className={`es-modal__mode-btn${
                                    config.mode === 'under_8' ? ' es-modal__mode-btn--active' : ''
                                }`}
                                onClick={() => updateConfig({ mode: 'under_8' })}
                            >
                                <span className='es-modal__mode-name'>{getModeDisplayName('under_8')}</span>
                                <span className='es-modal__mode-desc'>
                                    Under 8 → L1: Under 6 → L2+: Over 4
                                </span>
                            </button>
                            <button
                                type='button'
                                disabled={isConfigLocked}
                                className={`es-modal__mode-btn${
                                    config.mode === 'auto' ? ' es-modal__mode-btn--active' : ''
                                }`}
                                onClick={() => updateConfig({ mode: 'auto' })}
                            >
                                <span className='es-modal__mode-name'>Auto (Over 1 vs Under 8)</span>
                                <span className='es-modal__mode-desc'>
                                    Picks most stable side across 13 Vol
                                </span>
                            </button>
                        </div>
                        {config.mode === 'auto' && (
                            <div className='es-modal__auto-compare'>
                                <span
                                    className={`es-modal__auto-pill${
                                        activeStrategy === 'over_1' ? ' es-modal__auto-pill--active' : ''
                                    }`}
                                >
                                    Best Over 1:{' '}
                                    <strong>
                                        {bestOverCandidate
                                            ? `${bestOverCandidate.stats.shortLabel} (${bestOverCandidate.qualification.score.toFixed(2)}%)`
                                            : 'None'}
                                    </strong>
                                </span>
                                <span
                                    className={`es-modal__auto-pill${
                                        activeStrategy === 'under_8' ? ' es-modal__auto-pill--active' : ''
                                    }`}
                                >
                                    Best Under 8:{' '}
                                    <strong>
                                        {bestUnderCandidate
                                            ? `${bestUnderCandidate.stats.shortLabel} (${bestUnderCandidate.qualification.score.toFixed(2)}%)`
                                            : 'None'}
                                    </strong>
                                </span>
                            </div>
                        )}
                    </div>

                    {/* Config Inputs */}
                    <div className='es-modal__section'>
                        <div className='es-modal__section-header'>
                            <h3 className='es-modal__section-title'>
                                Configuration{isConfigLocked ? ' (Locked while running)' : ''}
                            </h3>
                            <label className='es-modal__rotate-toggle'>
                                <input
                                    type='checkbox'
                                    disabled={isConfigLocked}
                                    checked={config.resetStakeOnRotate}
                                    onChange={e => updateConfig({ resetStakeOnRotate: e.target.checked })}
                                />
                                Reset recovery stake on market rotation
                            </label>
                        </div>
                        <div className='es-modal__config-grid'>
                            <div className='es-modal__field'>
                                <label htmlFor='es-scan-depth'>Scan Depth (Deriv ticks)</label>
                                <input
                                    id='es-scan-depth'
                                    type='number'
                                    disabled={isConfigLocked}
                                    min={20}
                                    max={1000}
                                    step={10}
                                    value={config.scanDepth}
                                    onChange={e => handleNumberChange('scanDepth', e.target.value, 20, 1000)}
                                />
                                <div style={{ display: 'flex', gap: '0.4rem', marginTop: '0.2rem' }}>
                                    {[100, 500, 1000].map(preset => (
                                        <button
                                            key={preset}
                                            type='button'
                                            disabled={isConfigLocked}
                                            onClick={() => updateConfig({ scanDepth: preset })}
                                            style={{
                                                flex: 1,
                                                fontSize: '0.95rem',
                                                padding: '0.2rem 0',
                                                borderRadius: '0.4rem',
                                                border:
                                                    config.scanDepth === preset
                                                        ? '1px solid #22d3ee'
                                                        : '1px solid rgba(148,163,184,0.2)',
                                                background:
                                                    config.scanDepth === preset
                                                        ? 'rgba(34,211,238,0.12)'
                                                        : 'transparent',
                                                color: config.scanDepth === preset ? '#22d3ee' : '#94a3b8',
                                                cursor: isConfigLocked ? 'not-allowed' : 'pointer',
                                                opacity: isConfigLocked ? 0.5 : 1,
                                            }}
                                        >
                                            {preset}
                                        </button>
                                    ))}
                                </div>
                            </div>
                            <div className='es-modal__field'>
                                <label htmlFor='es-base-stake'>Base Stake ($)</label>
                                <input
                                    id='es-base-stake'
                                    type='number'
                                    disabled={isConfigLocked}
                                    min={0.35}
                                    step={0.1}
                                    value={config.baseStake}
                                    onChange={e => handleNumberChange('baseStake', e.target.value, 0.35)}
                                />
                            </div>
                            <div className='es-modal__field'>
                                <label htmlFor='es-take-profit'>Take Profit ($)</label>
                                <input
                                    id='es-take-profit'
                                    type='number'
                                    disabled={isConfigLocked}
                                    min={0.1}
                                    step={0.5}
                                    value={config.takeProfit}
                                    onChange={e => handleNumberChange('takeProfit', e.target.value, 0.1)}
                                />
                            </div>
                            <div className='es-modal__field'>
                                <label htmlFor='es-stop-loss'>Stop Loss ($)</label>
                                <input
                                    id='es-stop-loss'
                                    type='number'
                                    disabled={isConfigLocked}
                                    min={0.1}
                                    step={0.5}
                                    value={config.stopLoss}
                                    onChange={e => handleNumberChange('stopLoss', e.target.value, 0.1)}
                                />
                            </div>
                            <div className='es-modal__field'>
                                <label htmlFor='es-martingale'>Recovery Multiplier</label>
                                <input
                                    id='es-martingale'
                                    type='number'
                                    disabled={isConfigLocked}
                                    min={1}
                                    max={10}
                                    step={0.1}
                                    value={config.martingaleMultiplier}
                                    onChange={e => handleNumberChange('martingaleMultiplier', e.target.value, 1, 10)}
                                />
                            </div>
                            <div className='es-modal__field'>
                                <label htmlFor='es-cooldown'>Cooldown (sec)</label>
                                <input
                                    id='es-cooldown'
                                    type='number'
                                    disabled={isConfigLocked}
                                    min={1}
                                    max={60}
                                    step={1}
                                    value={config.cooldownSeconds}
                                    onChange={e => handleNumberChange('cooldownSeconds', e.target.value, 1, 60)}
                                />
                            </div>
                            <div className='es-modal__field'>
                                <label htmlFor='es-max-losses'>Max Consec. Losses</label>
                                <input
                                    id='es-max-losses'
                                    type='number'
                                    disabled={isConfigLocked}
                                    min={1}
                                    max={20}
                                    step={1}
                                    value={config.maxConsecutiveLosses}
                                    onChange={e => handleNumberChange('maxConsecutiveLosses', e.target.value, 1, 20)}
                                />
                            </div>
                            <div className='es-modal__field'>
                                <label>Recovery Loss Count</label>
                                <input type='text' readOnly value={`${consecutiveLosses} / ${config.maxConsecutiveLosses}`} />
                            </div>
                            <div className='es-modal__field'>
                                <label htmlFor='es-max-stake'>Max Stake Cap ($)</label>
                                <input
                                    id='es-max-stake'
                                    type='number'
                                    disabled={isConfigLocked}
                                    min={0.35}
                                    step={0.5}
                                    value={config.maxStake}
                                    onChange={e => handleNumberChange('maxStake', e.target.value, 0.35)}
                                />
                            </div>
                            <div className='es-modal__field'>
                                <label htmlFor='es-confirm-ticks'>Confirm Hold (ticks)</label>
                                <input
                                    id='es-confirm-ticks'
                                    type='number'
                                    disabled={isConfigLocked}
                                    min={1}
                                    max={20}
                                    step={1}
                                    value={config.confirmTicks}
                                    onChange={e => handleNumberChange('confirmTicks', e.target.value, 1, 20)}
                                />
                            </div>
                            <div className='es-modal__field'>
                                <label htmlFor='es-over-r1'>Over 1 Recovery 1</label>
                                <select
                                    id='es-over-r1'
                                    disabled={isConfigLocked}
                                    value={config.overRecovery1Barrier}
                                    onChange={e =>
                                        updateConfig({ overRecovery1Barrier: Number(e.target.value) === 3 ? 3 : 4 })
                                    }
                                >
                                    <option value={3}>Over 3 (V2.1 XML match)</option>
                                    <option value={4}>Over 4 (higher payout)</option>
                                </select>
                            </div>
                        </div>

                        {/* Optional Daily Profit / Loss Cap */}
                        <div className='es-modal__entry-bar'>
                            <div className='es-modal__entry-bar-top'>
                                <label className='es-modal__rotate-toggle'>
                                    <input
                                        type='checkbox'
                                        disabled={isConfigLocked}
                                        checked={config.dailyCapEnabled}
                                        onChange={e => updateConfig({ dailyCapEnabled: e.target.checked })}
                                    />
                                    <strong style={{ color: '#e2e8f0' }}>Daily Profit / Loss Cap</strong>
                                    <span style={{ color: '#64748b', fontSize: '1rem' }}>
                                        ({config.dailyCapEnabled ? 'ON' : 'OFF'})
                                    </span>
                                </label>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.8rem', flexWrap: 'wrap' }}>
                                    <span style={{ fontFamily: 'monospace', fontSize: '1.08rem', color: '#94a3b8' }}>
                                        Today P/L:{' '}
                                        <strong style={{ color: dailyPnl >= 0 ? '#10b981' : '#f43f5e' }}>
                                            {dailyPnl >= 0 ? '+' : '-'}${Math.abs(dailyPnl).toFixed(2)}
                                        </strong>
                                    </span>
                                    <button
                                        type='button'
                                        className='es-modal__icon-btn'
                                        onClick={resetDailyPnl}
                                        disabled={Boolean(activeContractId)}
                                        style={{ padding: '0.25rem 0.65rem', fontSize: '1rem' }}
                                    >
                                        Reset Daily
                                    </button>
                                </div>
                            </div>
                            {config.dailyCapEnabled && (
                                <div className='es-modal__config-grid' style={{ marginTop: '0.4rem' }}>
                                    <div className='es-modal__field'>
                                        <label htmlFor='es-daily-tp'>Daily Profit Cap ($)</label>
                                        <input
                                            id='es-daily-tp'
                                            type='number'
                                            disabled={isConfigLocked}
                                            min={0.5}
                                            step={0.5}
                                            value={config.dailyProfitCap}
                                            onChange={e => handleNumberChange('dailyProfitCap', e.target.value, 0.5)}
                                        />
                                    </div>
                                    <div className='es-modal__field'>
                                        <label htmlFor='es-daily-sl'>Daily Loss Cap ($)</label>
                                        <input
                                            id='es-daily-sl'
                                            type='number'
                                            disabled={isConfigLocked}
                                            min={0.5}
                                            step={0.5}
                                            value={config.dailyLossCap}
                                            onChange={e => handleNumberChange('dailyLossCap', e.target.value, 0.5)}
                                        />
                                    </div>
                                </div>
                            )}
                        </div>
                        <div className='es-modal__entry-bar'>
                            <div className='es-modal__entry-bar-top'>
                                <span className='es-modal__section-title'>
                                    Entry Point Digits ({activeStrategy === 'over_1' ? 'Over 1' : 'Under 8'})
                                </span>
                                <div className='es-modal__entry-toggles'>
                                    <label className='es-modal__rotate-toggle'>
                                        <input
                                            type='checkbox'
                                            disabled={isConfigLocked}
                                            checked={config.requireEntryTrigger}
                                            onChange={e => updateConfig({ requireEntryTrigger: e.target.checked })}
                                        />
                                        Wait for entry digit (V2.1 latch)
                                    </label>
                                    <label className='es-modal__rotate-toggle'>
                                        <input
                                            type='checkbox'
                                            disabled={isConfigLocked}
                                            checked={config.requireNoRedGreenOnEntry}
                                            onChange={e =>
                                                updateConfig({ requireNoRedGreenOnEntry: e.target.checked })
                                            }
                                        />
                                        No green/red bar on entry digit
                                    </label>
                                </div>
                            </div>
                            <div className='es-modal__entry-chips'>
                                {Array.from({ length: 10 }, (_, d) => {
                                    const active = activeEntryDigits.includes(d);
                                    return (
                                        <button
                                            key={d}
                                            type='button'
                                            disabled={isConfigLocked}
                                            className={`es-modal__entry-chip${
                                                active ? ' es-modal__entry-chip--active' : ''
                                            }`}
                                            onClick={() => toggleEntryDigit(d)}
                                            title={
                                                active
                                                    ? `D${d} is an active entry trigger (click to remove)`
                                                    : `Click to add D${d} as an entry trigger`
                                            }
                                        >
                                            D{d}
                                        </button>
                                    );
                                })}
                            </div>
                        </div>
                    </div>

                    {/* Live Market Readout */}
                    <div className='es-modal__section'>
                        <div className='es-modal__market-header'>
                            <div className='es-modal__market-badge'>
                                {activeMarketStats ? activeMarketStats.label : 'No Market Selected'}
                                <span>
                                    {selectedMarket
                                        ? `${selectedMarket} • ${activeMarketStats?.tickCount ?? 0} ticks`
                                        : `${qualifiedMarketsCount}/${VOLATILITY_MARKETS.length} qualifying`}
                                </span>
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.8rem', flexWrap: 'wrap' }}>
                                {pendingConfirmInfo && !selectedMarket && (
                                    <span
                                        style={{
                                            fontSize: '1.05rem',
                                            fontWeight: 600,
                                            fontFamily: 'monospace',
                                            color: '#22d3ee',
                                        }}
                                    >
                                        Confirming {pendingConfirmInfo.shortLabel} ({pendingConfirmInfo.count}/
                                        {pendingConfirmInfo.target})
                                    </span>
                                )}
                                {selectedMarket && config.requireEntryTrigger && (
                                    <span
                                        style={{
                                            fontSize: '1.05rem',
                                            fontWeight: 700,
                                            fontFamily: 'monospace',
                                            color: isEntryActivated ? '#10b981' : '#22d3ee',
                                        }}
                                    >
                                        {isEntryActivated
                                            ? 'ENTRY ARMED'
                                            : `WAITING: ${activeEntryDigits.map(d => `D${d}`).join('/')}`}
                                    </span>
                                )}
                                {activeQualification && (
                                    <span
                                        style={{
                                            fontSize: '1.1rem',
                                            fontWeight: 600,
                                            color: activeQualification.qualified ? '#10b981' : '#f59e0b',
                                        }}
                                    >
                                        {activeQualification.qualified
                                            ? 'QUALIFIED'
                                            : activeQualification.reasons[0] || 'UNFAVORABLE'}
                                    </span>
                                )}
                            </div>
                        </div>

                        <div className='es-modal__digits-grid'>
                            {Array.from({ length: 10 }, (_, digit) => {
                                const pct = activeMarketStats?.percentages[digit] ?? 0;
                                const trend: DigitTrend = activeMarketStats?.trends[digit] ?? 'constant';
                                const rank = activeMarketStats?.rankMap?.[digit];
                                const isHighest = rank === 'highest';
                                const isLowest = rank === 'lowest';
                                const isTarget = targetDigits.includes(digit);
                                const isEntry = activeEntryDigits.includes(digit);
                                const isDigitOk = pct < 10 && trend !== 'increasing';
                                const isLast = activeMarketStats?.lastDigit === digit;

                                const cellClasses = ['es-modal__digit-cell'];
                                if (isTarget) {
                                    cellClasses.push('es-modal__digit-cell--target');
                                    if (activeMarketStats && activeMarketStats.tickCount >= 15) {
                                        cellClasses.push(
                                            isDigitOk ? 'es-modal__digit-cell--target-ok' : 'es-modal__digit-cell--target-bad'
                                        );
                                    }
                                }
                                if (isEntry) {
                                    cellClasses.push('es-modal__digit-cell--entry');
                                }
                                if (isHighest) cellClasses.push('es-modal__digit-cell--highest');
                                if (isLowest) cellClasses.push('es-modal__digit-cell--lowest');
                                if (isLast) cellClasses.push('es-modal__digit-cell--last');

                                return (
                                    <div key={digit} className={cellClasses.join(' ')}>
                                        <span className='es-modal__digit-num'>
                                            D{digit}
                                            {isEntry && <em className='es-modal__digit-entry-tag'>E</em>}
                                        </span>
                                        <span className='es-modal__digit-pct'>{pct.toFixed(2)}%</span>
                                        <span className={`es-modal__digit-trend es-modal__digit-trend--${trend}`}>
                                            {renderTrendIcon(trend)}
                                            {trendShortLabel(trend)}
                                        </span>
                                        {(isHighest || isLowest) && (
                                            <span
                                                className={`es-modal__digit-bar ${
                                                    isHighest ? 'es-modal__digit-bar--green' : 'es-modal__digit-bar--red'
                                                }`}
                                                title={isHighest ? 'Green bar (Highest %)' : 'Red bar (Lowest %)'}
                                            />
                                        )}
                                    </div>
                                );
                            })}
                        </div>

                        {/* Compact status across all 13 Volatility markets */}
                        <div className='es-modal__markets-strip'>
                            {VOLATILITY_MARKETS.map(m => {
                                const stats = marketSnapshots[m.value];
                                const qual = evaluateMarketQualification(stats, activeStrategy, 15, {
                                    entryDigits: activeEntryDigits,
                                    requireNoRedGreenOnEntry: config.requireNoRedGreenOnEntry,
                                });
                                const isSelected = selectedMarket === m.value;
                                const chipClass = [
                                    'es-modal__market-chip',
                                    qual.qualified ? 'es-modal__market-chip--qualified' : '',
                                    isSelected ? 'es-modal__market-chip--active' : '',
                                ]
                                    .filter(Boolean)
                                    .join(' ');
                                return (
                                    <span key={m.value} className={chipClass} title={qual.reasons.join('; ') || 'Qualified'}>
                                        {m.shortLabel}
                                    </span>
                                );
                            })}
                        </div>
                    </div>

                    {/* Action Log & Trade History */}
                    <div className='es-modal__section'>
                        <div className='es-modal__section-header'>
                            <h3 className='es-modal__section-title'>
                                {showHistory ? `Trade History (${recentTrades.length})` : 'Action Log'}
                            </h3>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                                <button
                                    type='button'
                                    className='es-modal__icon-btn'
                                    onClick={() => setShowHistory(v => !v)}
                                    style={{ padding: '0.25rem 0.65rem', fontSize: '1rem' }}
                                >
                                    {showHistory ? 'Show Log' : `History (${recentTrades.length})`}
                                </button>
                                {showHistory && recentTrades.length > 0 && (
                                    <button
                                        type='button'
                                        className='es-modal__icon-btn'
                                        onClick={exportTradesCsv}
                                        style={{ padding: '0.25rem 0.65rem', fontSize: '1rem' }}
                                    >
                                        <Download size={12} />
                                        Export CSV
                                    </button>
                                )}
                                {!showHistory && logs.length > 0 && (
                                    <button
                                        type='button'
                                        className='es-modal__icon-btn'
                                        onClick={clearLogs}
                                        style={{ padding: '0.25rem 0.65rem', fontSize: '1rem' }}
                                    >
                                        Clear
                                    </button>
                                )}
                            </div>
                        </div>
                        {showHistory ? (
                            <div className='es-modal__history-wrap'>
                                {recentTrades.length === 0 ? (
                                    <div className='es-modal__log-empty'>No trades executed in this session yet.</div>
                                ) : (
                                    <table className='es-modal__history-table'>
                                        <thead>
                                            <tr>
                                                <th>Time</th>
                                                <th>Market</th>
                                                <th>Contract</th>
                                                <th>Exit Spot</th>
                                                <th>Stake</th>
                                                <th>P/L</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {recentTrades.map(t => (
                                                <tr key={`${t.contractId}-${t.timestamp}`}>
                                                    <td>{t.timestamp}</td>
                                                    <td>{t.symbol}</td>
                                                    <td>{t.label}</td>
                                                    <td>{t.exitSpot ?? '—'}</td>
                                                    <td>${t.stake.toFixed(2)}</td>
                                                    <td className={t.won ? 'is-win' : 'is-loss'}>
                                                        {t.won ? '+' : '-'}${Math.abs(t.profit).toFixed(2)}
                                                    </td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                )}
                            </div>
                        ) : (
                            <div className='es-modal__log-box' role='log' aria-live='polite'>
                                {logs.length === 0 ? (
                                    <div className='es-modal__log-empty'>
                                        Press &ldquo;Scan Markets&rdquo; to begin live Volatility index monitoring, or &ldquo;Start Auto-Trade&rdquo; to arm automated execution.
                                    </div>
                                ) : (
                                    logs.map(entry => (
                                        <div key={entry.id} className={`es-modal__log-row es-modal__log-row--${entry.level}`}>
                                            <span className='es-modal__log-time'>{entry.timestamp}</span>
                                            <span>{entry.message}</span>
                                        </div>
                                    ))
                                )}
                            </div>
                        )}
                    </div>
                </div>

                {/* Footer Controls + Disclaimer */}
                <div className='es-modal__footer'>
                    <div className='es-modal__controls'>
                        <button
                            type='button'
                            className='es-modal__btn es-modal__btn--scan'
                            onClick={startScanning}
                        >
                            <Radar size={15} />
                            Scan Markets
                        </button>
                        <button
                            type='button'
                            className={`es-modal__btn ${isTradeRunning ? 'es-modal__btn--pause' : 'es-modal__btn--trade'}`}
                            onClick={toggleAutoTrade}
                        >
                            {isTradeRunning ? <Pause size={15} /> : <Play size={15} />}
                            {isTradeRunning ? 'Pause Auto-Trade' : isPaused ? 'Resume Auto-Trade' : 'Start Auto-Trade'}
                        </button>
                        <button
                            type='button'
                            className='es-modal__btn es-modal__btn--stop'
                            onClick={stopEngine}
                            disabled={engineState === 'IDLE' || engineState === 'STOPPED'}
                        >
                            <Square size={14} />
                            Stop
                        </button>
                    </div>

                    <p className='es-modal__disclaimer'>
                        <strong>Risk Disclaimer:</strong> EdgeScanner executes automated digit contracts using your active
                        Deriv account. Martingale recovery increases stake size after losses and can deplete your balance
                        rapidly. Always configure Stop Loss and test on a Demo account before trading real funds.
                    </p>
                </div>
            </div>
        </div>
    );
});
