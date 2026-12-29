// @ts-nocheck
import React, { useEffect, useState, useRef, useMemo } from 'react';
import { DCIRCLES_MARKETS } from '@/constants/dcircles-markets';
import { useDcirclesTicks } from '@/hooks/useDcirclesTicks';
import { getDigitDistribution, getDigitTrends } from '@/utils/digit-statistics';
import './mini-dcircles-panel.scss';

const TICK_COUNTS = [
    { value: 100, label: '100' },
    { value: 500, label: '500' },
    { value: 1000, label: '1000' },
];

const MOBILE_BREAKPOINT = 768;
const MIN_PANEL_WIDTH = 300;
const MAX_PANEL_WIDTH = 780;
const DEFAULT_MOBILE_WIDTH = 320;
const DEFAULT_DESKTOP_WIDTH = 420;
const EXPANDED_DESKTOP_WIDTH = 660;

const getDefaultPanelWidth = () =>
    typeof window !== 'undefined' && window.innerWidth <= MOBILE_BREAKPOINT
        ? Math.min(DEFAULT_MOBILE_WIDTH, window.innerWidth - 16)
        : Math.min(DEFAULT_DESKTOP_WIDTH, window.innerWidth - 32);

const MiniDcirclesPanel: React.FC = () => {
    const [isOpen, setIsOpen] = useState(false);
    const [isMinimized, setIsMinimized] = useState(false);
    const [isExpanded, setIsExpanded] = useState(false);
    const [panelWidth, setPanelWidth] = useState<number>(getDefaultPanelWidth);
    const [isResizing, setIsResizing] = useState(false);
    const [hasCustomWidth, setHasCustomWidth] = useState(false);

    // ── All tick data comes from the shared singleton — same data as Dcircles page ──
    const {
        ticks,
        currentPrice,
        selectedMarket,
        selectedTicks,
        setMarket,
        setTickCount,
    } = useDcirclesTicks();

    // Panel Dragging state
    const [position, setPosition] = useState<{ x: number; y: number } | null>(null);
    const [isDragging, setIsDragging] = useState(false);
    const dragStartRef = useRef<{ mouseX: number; mouseY: number; posX: number; posY: number }>({
        mouseX: 0,
        mouseY: 0,
        posX: 0,
        posY: 0,
    });
    const resizeStartRef = useRef<{ mouseX: number; width: number }>({ mouseX: 0, width: DEFAULT_DESKTOP_WIDTH });
    const prevWidthRef = useRef<number>(getDefaultPanelWidth());
    const prevPositionRef = useRef<{ x: number; y: number } | null>(null);

    // Toggle Button Dragging state
    const [togglePosition, setTogglePosition] = useState<{ x: number; y: number } | null>(null);
    const [isToggleDragging, setIsToggleDragging] = useState(false);
    const toggleDragStartRef = useRef<{
        mouseX: number;
        mouseY: number;
        posX: number;
        posY: number;
        moved: boolean;
    }>({ mouseX: 0, mouseY: 0, posX: 0, posY: 0, moved: false });

    const panelRef = useRef<HTMLDivElement | null>(null);

    // ── Responsive default width on viewport resize ──────────────────────────
    useEffect(() => {
        const handleWindowResize = () => {
            if (!hasCustomWidth && !isExpanded) {
                setPanelWidth(getDefaultPanelWidth());
            } else {
                const maxAllowed = Math.max(MIN_PANEL_WIDTH, window.innerWidth - 16);
                setPanelWidth(prev => Math.min(prev, maxAllowed));
            }
            setPosition(prev => {
                if (!prev) return prev;
                return {
                    x: Math.max(8, Math.min(window.innerWidth - 200, prev.x)),
                    y: Math.max(8, Math.min(window.innerHeight - 60, prev.y)),
                };
            });
        };

        window.addEventListener('resize', handleWindowResize);
        return () => window.removeEventListener('resize', handleWindowResize);
    }, [hasCustomWidth, isExpanded]);

    // ── Panel drag ────────────────────────────────────────────────────────────
    const handleMouseDown = (e: React.MouseEvent | React.TouchEvent) => {
        const clientX = 'touches' in e ? e.touches[0].clientX : e.clientX;
        const clientY = 'touches' in e ? e.touches[0].clientY : e.clientY;
        const currentPos = position || {
            x: Math.max(10, window.innerWidth - panelWidth - 20),
            y: 70,
        };
        dragStartRef.current = {
            mouseX: clientX,
            mouseY: clientY,
            posX: currentPos.x,
            posY: currentPos.y,
        };
        setIsDragging(true);
    };

    useEffect(() => {
        if (!isDragging) return;
        const handleMouseMove = (e: MouseEvent | TouchEvent) => {
            const clientX = 'touches' in e ? e.touches[0].clientX : e.clientX;
            const clientY = 'touches' in e ? e.touches[0].clientY : e.clientY;
            const deltaX = clientX - dragStartRef.current.mouseX;
            const deltaY = clientY - dragStartRef.current.mouseY;
            const maxX = Math.max(10, window.innerWidth - Math.min(panelWidth, window.innerWidth - 20) - 10);
            const maxY = Math.max(10, window.innerHeight - (isMinimized ? 60 : 120));
            const newX = Math.max(10, Math.min(maxX, dragStartRef.current.posX + deltaX));
            const newY = Math.max(10, Math.min(maxY, dragStartRef.current.posY + deltaY));
            setPosition({ x: newX, y: newY });
        };
        const handleMouseUp = () => setIsDragging(false);

        window.addEventListener('mousemove', handleMouseMove);
        window.addEventListener('mouseup', handleMouseUp);
        window.addEventListener('touchmove', handleMouseMove);
        window.addEventListener('touchend', handleMouseUp);
        return () => {
            window.removeEventListener('mousemove', handleMouseMove);
            window.removeEventListener('mouseup', handleMouseUp);
            window.removeEventListener('touchmove', handleMouseMove);
            window.removeEventListener('touchend', handleMouseUp);
        };
    }, [isDragging, panelWidth, isMinimized]);

    // ── Panel corner resize ───────────────────────────────────────────────────
    const handleResizeMouseDown = (e: React.MouseEvent | React.TouchEvent) => {
        e.stopPropagation();
        const clientX = 'touches' in e ? e.touches[0].clientX : e.clientX;
        resizeStartRef.current = {
            mouseX: clientX,
            width: panelWidth,
        };
        setIsResizing(true);
    };

    useEffect(() => {
        if (!isResizing) return;
        const handleResizeMove = (e: MouseEvent | TouchEvent) => {
            const clientX = 'touches' in e ? e.touches[0].clientX : e.clientX;
            const deltaX = clientX - resizeStartRef.current.mouseX;
            const maxAllowed = Math.min(MAX_PANEL_WIDTH, window.innerWidth - 20);
            const nextWidth = Math.max(MIN_PANEL_WIDTH, Math.min(maxAllowed, resizeStartRef.current.width + deltaX));
            setPanelWidth(nextWidth);
            setHasCustomWidth(true);
            if (isExpanded) setIsExpanded(false);
        };
        const handleResizeUp = () => setIsResizing(false);

        window.addEventListener('mousemove', handleResizeMove);
        window.addEventListener('mouseup', handleResizeUp);
        window.addEventListener('touchmove', handleResizeMove);
        window.addEventListener('touchend', handleResizeUp);
        return () => {
            window.removeEventListener('mousemove', handleResizeMove);
            window.removeEventListener('mouseup', handleResizeUp);
            window.removeEventListener('touchmove', handleResizeMove);
            window.removeEventListener('touchend', handleResizeUp);
        };
    }, [isResizing, isExpanded]);

    const handleToggleMinimize = (e: React.MouseEvent | React.TouchEvent) => {
        e.stopPropagation();
        setIsMinimized(prev => !prev);
    };

    const handleToggleExpand = (e: React.MouseEvent | React.TouchEvent) => {
        e.stopPropagation();
        setIsMinimized(false);
        if (!isExpanded) {
            prevWidthRef.current = panelWidth;
            prevPositionRef.current = position;
            const targetWidth = Math.min(EXPANDED_DESKTOP_WIDTH, window.innerWidth - 24);
            setPanelWidth(targetWidth);
            setPosition({
                x: Math.max(12, Math.round((window.innerWidth - targetWidth) / 2)),
                y: 64,
            });
            setIsExpanded(true);
        } else {
            const restoredWidth = Math.min(prevWidthRef.current || getDefaultPanelWidth(), window.innerWidth - 20);
            setPanelWidth(restoredWidth);
            setPosition(prevPositionRef.current);
            setIsExpanded(false);
        }
    };

    // ── Toggle button drag ────────────────────────────────────────────────────
    const handleToggleMouseDown = (e: React.MouseEvent | React.TouchEvent) => {
        const clientX = 'touches' in e ? e.touches[0].clientX : e.clientX;
        const clientY = 'touches' in e ? e.touches[0].clientY : e.clientY;
        const currentPos = togglePosition || {
            x: window.innerWidth - 224,
            y: window.innerHeight - 120,
        };
        toggleDragStartRef.current = {
            mouseX: clientX,
            mouseY: clientY,
            posX: currentPos.x,
            posY: currentPos.y,
            moved: false,
        };
        setIsToggleDragging(true);
    };

    useEffect(() => {
        if (!isToggleDragging) return;
        const handleToggleMouseMove = (e: MouseEvent | TouchEvent) => {
            const clientX = 'touches' in e ? e.touches[0].clientX : e.clientX;
            const clientY = 'touches' in e ? e.touches[0].clientY : e.clientY;
            const deltaX = clientX - toggleDragStartRef.current.mouseX;
            const deltaY = clientY - toggleDragStartRef.current.mouseY;
            if (Math.abs(deltaX) > 3 || Math.abs(deltaY) > 3) {
                toggleDragStartRef.current.moved = true;
            }
            let newX = Math.max(10, Math.min(window.innerWidth - 58, toggleDragStartRef.current.posX + deltaX));
            let newY = Math.max(10, Math.min(window.innerHeight - 58, toggleDragStartRef.current.posY + deltaY));
            setTogglePosition({ x: newX, y: newY });
        };
        const handleToggleMouseUp = () => {
            if (!toggleDragStartRef.current.moved) {
                setIsOpen(prev => !prev);
            }
            setIsToggleDragging(false);
        };

        window.addEventListener('mousemove', handleToggleMouseMove);
        window.addEventListener('mouseup', handleToggleMouseUp);
        window.addEventListener('touchmove', handleToggleMouseMove);
        window.addEventListener('touchend', handleToggleMouseUp);
        return () => {
            window.removeEventListener('mousemove', handleToggleMouseMove);
            window.removeEventListener('mouseup', handleToggleMouseUp);
            window.removeEventListener('touchmove', handleToggleMouseMove);
            window.removeEventListener('touchend', handleToggleMouseUp);
        };
    }, [isToggleDragging]);

    // ── Derived values ────────────────────────────────────────────────────────
    const currentLastDigit = ticks.length > 0 ? ticks[ticks.length - 1].digit : null;

    // Use .toFixed(2) to match dcircles page and Deriv's SmartChart precision
    const { percentages, rankMap, trends } = useMemo(() => {
        const digits = ticks.map(tick => tick.digit);
        return {
            ...getDigitDistribution(digits),
            trends: getDigitTrends(digits),
        };
    }, [ticks]);

    const patternMetrics = useMemo(() => {
        let evenCount = 0,
            oddCount = 0,
            overCount = 0,
            underCount = 0;
        let riseCount = 0,
            fallCount = 0;
        ticks.forEach(t => {
            if (t.digit % 2 === 0) evenCount++;
            else oddCount++;
            if (t.digit >= 5) overCount++;
            else underCount++;
            if (t.direction === 'rise') riseCount++;
            else fallCount++;
        });
        const total = ticks.length || 1;
        const evenPct = (evenCount / total) * 100;
        const oddPct = (oddCount / total) * 100;
        const overPct = (overCount / total) * 100;
        const underPct = (underCount / total) * 100;

        return {
            evenPct: evenPct.toFixed(1),
            oddPct: oddPct.toFixed(1),
            evenOddDiff: Math.abs(evenPct - oddPct).toFixed(1),
            isEvenGreater: evenPct > oddPct,
            isOddGreater: oddPct > evenPct,
            overPct: overPct.toFixed(1),
            underPct: underPct.toFixed(1),
            overUnderDiff: Math.abs(overPct - underPct).toFixed(1),
            isOverGreater: overPct > underPct,
            isUnderGreater: underPct > overPct,
            risePct: ((riseCount / total) * 100).toFixed(1),
            fallPct: ((fallCount / total) * 100).toFixed(1),
        };
    }, [ticks]);

    const selectedMarketLabel = DCIRCLES_MARKETS.find(m => m.value === selectedMarket)?.shortLabel || selectedMarket;

    // Scale circles and typography smoothly relative to the baseline 320px width
    const panelScale = Math.max(1, Math.min(1.65, panelWidth / 320));
    const circleSize = Math.round(50 * Math.min(1.5, panelScale));

    const inlineStyle: React.CSSProperties = {
        width: `${panelWidth}px`,
        display: isOpen ? 'flex' : 'none',
        '--mini-dc-scale': panelScale,
        '--mini-dc-circle-size': `${circleSize}px`,
        ...(position
            ? {
                  left: `${position.x}px`,
                  top: `${position.y}px`,
                  right: 'auto',
                  bottom: 'auto',
                  borderRadius: '16px',
                  borderRight: '1px solid rgba(99, 179, 237, 0.2)',
              }
            : {
                  right: isOpen ? '0px' : `${-(panelWidth + 24)}px`,
              }),
    } as React.CSSProperties;

    const toggleInlineStyle = togglePosition
        ? {
              left: `${togglePosition.x}px`,
              top: `${togglePosition.y}px`,
              right: 'auto',
              bottom: 'auto',
          }
        : undefined;

    return (
        <>
            {/* Floating Toggle Button */}
            <button
                type='button'
                className={`mini-dc-toggle${isOpen ? ' mini-dc-toggle--active' : ''}${
                    isToggleDragging ? ' mini-dc-toggle--dragging' : ''
                }`}
                style={toggleInlineStyle}
                onMouseDown={handleToggleMouseDown}
                onTouchStart={handleToggleMouseDown}
                title='Digit Distribution'
                id='mini-dc-toggle-btn'
                aria-label='Toggle Digit Distribution Panel'
            >
                📊
            </button>

            {/* Draggable Slide-in / Floating Panel */}
            <div
                ref={panelRef}
                className={`mini-dc-panel${isOpen ? ' mini-dc-panel--open' : ''}${
                    isDragging ? ' mini-dc-panel--dragging' : ''
                }${isResizing ? ' mini-dc-panel--resizing' : ''}${
                    isMinimized ? ' mini-dc-panel--minimized' : ''
                }${isExpanded ? ' mini-dc-panel--expanded' : ''}`}
                style={inlineStyle}
                aria-hidden={!isOpen}
            >
                {/* Panel Header — Drag Handle */}
                <div
                    className='mini-dc-panel__header'
                    onMouseDown={handleMouseDown}
                    onTouchStart={handleMouseDown}
                    title='Click and drag to move panel'
                >
                    <div className='mini-dc-panel__header-info'>
                        <span className='mini-dc-panel__title'>
                            {isMinimized ? `${selectedMarketLabel} · ${currentPrice}` : 'LIVE ANALYSIS (DRAGGABLE ⣿)'}
                        </span>
                        <span className='mini-dc-panel__subtitle'>Digit Distribution</span>
                    </div>
                    <div
                        className='mini-dc-panel__window-actions'
                        onMouseDown={e => e.stopPropagation()}
                        onPointerDown={e => e.stopPropagation()}
                        onTouchStart={e => e.stopPropagation()}
                    >
                        <button
                            type='button'
                            className='mini-dc-panel__win-btn'
                            onClick={handleToggleMinimize}
                            title={isMinimized ? 'Restore panel' : 'Minimize panel'}
                            aria-label={isMinimized ? 'Restore digit panel' : 'Minimize digit panel'}
                        >
                            {isMinimized ? '▢' : '–'}
                        </button>
                        <button
                            type='button'
                            className='mini-dc-panel__win-btn'
                            onClick={handleToggleExpand}
                            title={isExpanded ? 'Restore size' : 'Enlarge panel'}
                            aria-label={isExpanded ? 'Restore digit panel size' : 'Enlarge digit panel'}
                        >
                            {isExpanded ? '❐' : '□'}
                        </button>
                        <button
                            type='button'
                            className='mini-dc-panel__close'
                            onClick={e => {
                                e.stopPropagation();
                                setIsOpen(false);
                            }}
                            onMouseUp={e => {
                                e.stopPropagation();
                                setIsOpen(false);
                            }}
                            onTouchEnd={e => {
                                e.preventDefault();
                                e.stopPropagation();
                                setIsOpen(false);
                            }}
                            aria-label='Close digit panel'
                        >
                            ✕
                        </button>
                    </div>
                </div>

                {!isMinimized && (
                    <>
                        {/* Market + Ticks Selectors */}
                <div className='mini-dc-panel__controls'>
                    <div className='mini-dc-panel__control-group'>
                        <label>MARKET</label>
                        <select value={selectedMarket} onChange={e => setMarket(e.target.value)}>
                            {DCIRCLES_MARKETS.map(m => (
                                <option key={m.value} value={m.value}>
                                    {m.shortLabel}
                                </option>
                            ))}
                        </select>
                    </div>
                    <div className='mini-dc-panel__control-group'>
                        <label>TICKS</label>
                        <select
                            value={selectedTicks}
                            onChange={e => setTickCount(Number(e.target.value))}
                        >
                            {TICK_COUNTS.map(t => (
                                <option key={t.value} value={t.value}>
                                    {t.label}
                                </option>
                            ))}
                        </select>
                    </div>
                </div>

                {/* Selected Market + Current Price */}
                <div className='mini-dc-panel__market-row'>
                    <span className='mini-dc-panel__market-name'>{selectedMarketLabel}</span>
                    <span className='mini-dc-panel__price'>{currentPrice}</span>
                </div>

                {/* 10 Digit Circles Grid (2 rows × 5) */}
                <div className='mini-dc-panel__digit-grid'>
                    {percentages.map((pct, digit) => {
                        const rank = rankMap[digit] || 'neutral';
                        const isCurrent = currentLastDigit === digit;
                        const trend = trends[digit] || { direction: 'flat', delta: 0, lookback: 0 };
                        const trendSymbol =
                            trend.direction === 'up' ? '▲' : trend.direction === 'down' ? '▼' : '–';
                        const trendTitle =
                            trend.lookback > 0
                                ? `Digit ${digit}: ${pct}% (${trendSymbol} ${trend.delta > 0 ? '+' : ''}${trend.delta.toFixed(2)}% over last ${trend.lookback} ticks)`
                                : `Digit ${digit}: ${pct}%`;
                        return (
                            <div
                                key={digit}
                                className={`mini-dc-circle mini-dc-circle--${rank}${isCurrent ? ' mini-dc-circle--active' : ''}`}
                                title={trendTitle}
                            >
                                <span className='mini-dc-circle__num'>{digit}</span>
                                <span className='mini-dc-circle__pct'>{pct}%</span>
                                <span
                                    className={`mini-dc-circle__trend mini-dc-circle__trend--${trend.direction}`}
                                    aria-label={`${trend.direction} ${trend.delta > 0 ? '+' : ''}${trend.delta.toFixed(1)}%`}
                                >
                                    {trendSymbol}
                                </span>
                                {isCurrent && <div className='mini-dc-circle__pointer' />}
                            </div>
                        );
                    })}
                </div>

                {/* Pattern Summary Bars */}
                <div className='mini-dc-panel__bars'>
                    <div className='mini-dc-bar-row'>
                        <span
                            className={`mini-dc-bar-row__label mini-dc-bar-row__label--green ${
                                patternMetrics.isEvenGreater ? 'mini-dc-bar-row__label--winning' : ''
                            }`}
                        >
                            EVEN {patternMetrics.evenPct}%{' '}
                            {patternMetrics.isEvenGreater && (
                                <span className='mini-dc-diff'>(+{patternMetrics.evenOddDiff}%)</span>
                            )}
                        </span>
                        <div className='mini-dc-bar-track'>
                            <div
                                className='mini-dc-bar-fill mini-dc-bar-fill--even'
                                style={{ width: `${patternMetrics.evenPct}%` }}
                            />
                        </div>
                        <span
                            className={`mini-dc-bar-row__label mini-dc-bar-row__label--red ${
                                patternMetrics.isOddGreater ? 'mini-dc-bar-row__label--winning' : ''
                            }`}
                        >
                            {patternMetrics.isOddGreater && (
                                <span className='mini-dc-diff'>(+{patternMetrics.evenOddDiff}%)</span>
                            )}{' '}
                            ODD {patternMetrics.oddPct}%
                        </span>
                    </div>
                    <div className='mini-dc-bar-row'>
                        <span className='mini-dc-bar-row__label mini-dc-bar-row__label--green'>
                            RISE {patternMetrics.risePct}%
                        </span>
                        <div className='mini-dc-bar-track'>
                            <div
                                className='mini-dc-bar-fill mini-dc-bar-fill--rise'
                                style={{ width: `${patternMetrics.risePct}%` }}
                            />
                        </div>
                        <span className='mini-dc-bar-row__label mini-dc-bar-row__label--red'>
                            FALL {patternMetrics.fallPct}%
                        </span>
                    </div>
                    <div className='mini-dc-bar-row'>
                        <span
                            className={`mini-dc-bar-row__label mini-dc-bar-row__label--green ${
                                patternMetrics.isOverGreater ? 'mini-dc-bar-row__label--winning' : ''
                            }`}
                        >
                            OVER 4 {patternMetrics.overPct}%{' '}
                            {patternMetrics.isOverGreater && (
                                <span className='mini-dc-diff'>(+{patternMetrics.overUnderDiff}%)</span>
                            )}
                        </span>
                        <div className='mini-dc-bar-track'>
                            <div
                                className='mini-dc-bar-fill mini-dc-bar-fill--over'
                                style={{ width: `${patternMetrics.overPct}%` }}
                            />
                        </div>
                        <span
                            className={`mini-dc-bar-row__label mini-dc-bar-row__label--red ${
                                patternMetrics.isUnderGreater ? 'mini-dc-bar-row__label--winning' : ''
                            }`}
                        >
                            {patternMetrics.isUnderGreater && (
                                <span className='mini-dc-diff'>(+{patternMetrics.overUnderDiff}%)</span>
                            )}{' '}
                            UNDER 5 {patternMetrics.underPct}%
                        </span>
                    </div>
                </div>

                        {/* Footer: Ticks count */}
                        <div className='mini-dc-panel__footer'>
                            <span>{ticks.length} ticks loaded</span>
                            <span className='mini-dc-panel__last-digit'>
                                LAST: <strong>{currentLastDigit !== null ? currentLastDigit : '-'}</strong>
                            </span>
                        </div>

                        {/* Bottom-right resize handle */}
                        <div
                            className='mini-dc-panel__resize-handle'
                            onMouseDown={handleResizeMouseDown}
                            onTouchStart={handleResizeMouseDown}
                            title='Drag to resize panel'
                            aria-hidden='true'
                        />
                    </>
                )}
            </div>
        </>
    );
};

export default MiniDcirclesPanel;
