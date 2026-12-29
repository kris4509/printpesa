import React from 'react';
import { observer } from 'mobx-react-lite';
import {
    Activity,
    ArrowDownRight,
    ArrowUpRight,
    Minus,
    Pause,
    Play,
    Radar,
    RotateCcw,
    Square,
    X,
} from 'lucide-react';
import { useStore } from '@/hooks/useStore';
import { VOLATILITY_MARKETS } from '@/constants/dcircles-markets';
import { useEdgeScanner } from './EdgeScannerContext';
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
        sessionProfit,
        currentStake,
        consecutiveLosses,
        tradesCount,
        winsCount,
        lossesCount,
        logs,
        startScanning,
        toggleAutoTrade,
        stopEngine,
        clearLogs,
    } = useEdgeScanner();

    if (!isModalOpen) return null;

    const displayState = isPaused ? 'PAUSED' : engineState;
    const stateClass = displayState.toLowerCase();
    const targetDigits = getTargetDigitsForMode(config.mode);
    const nextContractSpec = getContractForLossCount(config.mode, consecutiveLosses);

    const accountBalance = client?.balance ? Number(client.balance).toFixed(2) : '--';
    const accountCurrency = client?.currency || 'USD';
    const accountId = client?.loginid || 'Not signed in';

    const isTradeRunning = isAutoTrading && !isPaused;
    const isActiveEngine = engineState !== 'IDLE' && engineState !== 'STOPPED';

    const handleNumberChange = (key: keyof typeof config, raw: string, min: number, max?: number) => {
        const value = Number(raw);
        if (!Number.isFinite(value)) return;
        const clamped = max !== undefined ? Math.min(max, Math.max(min, value)) : Math.max(min, value);
        updateConfig({ [key]: clamped });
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
            <div className='es-modal'>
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
                        </div>
                    </div>

                    {/* Mode Selector */}
                    <div className='es-modal__section'>
                        <div className='es-modal__section-header'>
                            <h3 className='es-modal__section-title'>Strategy Mode</h3>
                            <span style={{ fontSize: '1.05rem', color: '#64748b' }}>
                                Target Digits: D{targetDigits[0]} &amp; D{targetDigits[1]} &lt; 10% (DEC / CST)
                            </span>
                        </div>
                        <div className='es-modal__mode-grid'>
                            <button
                                type='button'
                                className={`es-modal__mode-btn${
                                    config.mode === 'over_1' ? ' es-modal__mode-btn--active' : ''
                                }`}
                                onClick={() => updateConfig({ mode: 'over_1' })}
                            >
                                <span className='es-modal__mode-name'>{getModeDisplayName('over_1')}</span>
                                <span className='es-modal__mode-desc'>
                                    Base: Over 1 → L1: Over 4 → L2+: Under 6
                                </span>
                            </button>
                            <button
                                type='button'
                                className={`es-modal__mode-btn${
                                    config.mode === 'under_8' ? ' es-modal__mode-btn--active' : ''
                                }`}
                                onClick={() => updateConfig({ mode: 'under_8' })}
                            >
                                <span className='es-modal__mode-name'>{getModeDisplayName('under_8')}</span>
                                <span className='es-modal__mode-desc'>
                                    Base: Under 8 → L1: Under 6 → L2+: Over 4
                                </span>
                            </button>
                        </div>
                    </div>

                    {/* Config Inputs */}
                    <div className='es-modal__section'>
                        <div className='es-modal__section-header'>
                            <h3 className='es-modal__section-title'>Configuration</h3>
                            <label className='es-modal__rotate-toggle'>
                                <input
                                    type='checkbox'
                                    checked={config.resetStakeOnRotate}
                                    onChange={e => updateConfig({ resetStakeOnRotate: e.target.checked })}
                                />
                                Reset recovery stake on market rotation
                            </label>
                        </div>
                        <div className='es-modal__config-grid'>
                            <div className='es-modal__field'>
                                <label htmlFor='es-scan-depth'>Scan Depth (ticks)</label>
                                <input
                                    id='es-scan-depth'
                                    type='number'
                                    min={20}
                                    max={1000}
                                    step={10}
                                    value={config.scanDepth}
                                    onChange={e => handleNumberChange('scanDepth', e.target.value, 20, 1000)}
                                />
                            </div>
                            <div className='es-modal__field'>
                                <label htmlFor='es-base-stake'>Base Stake ($)</label>
                                <input
                                    id='es-base-stake'
                                    type='number'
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

                        <div className='es-modal__digits-grid'>
                            {Array.from({ length: 10 }, (_, digit) => {
                                const pct = activeMarketStats?.percentages[digit] ?? 0;
                                const trend: DigitTrend = activeMarketStats?.trends[digit] ?? 'constant';
                                const isTarget = targetDigits.includes(digit);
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
                                if (isLast) cellClasses.push('es-modal__digit-cell--last');

                                return (
                                    <div key={digit} className={cellClasses.join(' ')}>
                                        <span className='es-modal__digit-num'>D{digit}</span>
                                        <span className='es-modal__digit-pct'>{pct.toFixed(1)}%</span>
                                        <span className={`es-modal__digit-trend es-modal__digit-trend--${trend}`}>
                                            {renderTrendIcon(trend)}
                                            {trendShortLabel(trend)}
                                        </span>
                                    </div>
                                );
                            })}
                        </div>

                        {/* Compact status across all 13 Volatility markets */}
                        <div className='es-modal__markets-strip'>
                            {VOLATILITY_MARKETS.map(m => {
                                const stats = marketSnapshots[m.value];
                                const qual = evaluateMarketQualification(stats, config.mode);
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

                    {/* Action Log */}
                    <div className='es-modal__section'>
                        <div className='es-modal__section-header'>
                            <h3 className='es-modal__section-title'>Action Log</h3>
                            {logs.length > 0 && (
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
