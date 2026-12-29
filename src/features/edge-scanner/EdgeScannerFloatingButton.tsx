import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Radio } from 'lucide-react';
import { useEdgeScanner } from './EdgeScannerContext';
import type { EdgeScannerPosition } from './types';

const POSITION_STORAGE_KEY = 'edge_scanner_fab_position_v1';
const FAB_SIZE = 58;
const VIEWPORT_MARGIN = 12;
const DRAG_THRESHOLD_PX = 5;
const MOBILE_BREAKPOINT_PX = 768;

const getDefaultPosition = (): EdgeScannerPosition => {
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 720;
    return {
        x: Math.max(VIEWPORT_MARGIN, vw - FAB_SIZE - 24),
        y: Math.max(VIEWPORT_MARGIN, vh - FAB_SIZE - 92),
    };
};

const clampPosition = (pos: EdgeScannerPosition): EdgeScannerPosition => {
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 720;
    return {
        x: Math.min(Math.max(VIEWPORT_MARGIN, pos.x), Math.max(VIEWPORT_MARGIN, vw - FAB_SIZE - VIEWPORT_MARGIN)),
        y: Math.min(Math.max(VIEWPORT_MARGIN, pos.y), Math.max(VIEWPORT_MARGIN, vh - FAB_SIZE - 28)),
    };
};

const loadSavedPosition = (): EdgeScannerPosition => {
    try {
        const raw = localStorage.getItem(POSITION_STORAGE_KEY);
        if (!raw) return getDefaultPosition();
        const parsed = JSON.parse(raw);
        if (typeof parsed?.x === 'number' && typeof parsed?.y === 'number') {
            return clampPosition(parsed);
        }
    } catch {
        // ignore storage errors
    }
    return getDefaultPosition();
};

const persistPosition = (pos: EdgeScannerPosition) => {
    try {
        localStorage.setItem(POSITION_STORAGE_KEY, JSON.stringify(pos));
    } catch {
        // ignore storage errors
    }
};

export const EdgeScannerFloatingButton: React.FC = () => {
    const {
        engineState,
        isPaused,
        cooldownRemaining,
        toggleModal,
        positionResetSignal,
    } = useEdgeScanner();

    const [position, setPosition] = useState<EdgeScannerPosition>(loadSavedPosition);
    const [isDragging, setIsDragging] = useState(false);
    const [isMobile, setIsMobile] = useState(() =>
        typeof window !== 'undefined' ? window.innerWidth <= MOBILE_BREAKPOINT_PX : false
    );

    const dragStateRef = useRef<{
        pointerId: number | null;
        startX: number;
        startY: number;
        originX: number;
        originY: number;
        moved: boolean;
    }>({
        pointerId: null,
        startX: 0,
        startY: 0,
        originX: 0,
        originY: 0,
        moved: false,
    });
    const lastPointerToggleAtRef = useRef<number>(0);

    // Re-clamp on viewport resize and update mobile anchor state
    useEffect(() => {
        const handleResize = () => {
            setIsMobile(window.innerWidth <= MOBILE_BREAKPOINT_PX);
            setPosition(prev => {
                const clamped = clampPosition(prev);
                persistPosition(clamped);
                return clamped;
            });
        };
        window.addEventListener('resize', handleResize);
        return () => window.removeEventListener('resize', handleResize);
    }, []);

    // Listen to explicit "Reset Position" requests from modal
    const isFirstRender = useRef(true);
    useEffect(() => {
        if (isFirstRender.current) {
            isFirstRender.current = false;
            return;
        }
        const def = clampPosition(getDefaultPosition());
        setPosition(def);
        persistPosition(def);
    }, [positionResetSignal]);

    const handlePointerDown = useCallback(
        (e: React.PointerEvent<HTMLDivElement>) => {
            if (isMobile) return;
            if (e.button !== 0 && e.pointerType === 'mouse') return;

            dragStateRef.current = {
                pointerId: e.pointerId,
                startX: e.clientX,
                startY: e.clientY,
                originX: position.x,
                originY: position.y,
                moved: false,
            };

            try {
                e.currentTarget.setPointerCapture(e.pointerId);
            } catch {
                // ignore pointer capture issues
            }
        },
        [isMobile, position.x, position.y]
    );

    const handlePointerMove = useCallback(
        (e: React.PointerEvent<HTMLDivElement>) => {
            if (isMobile) return;
            const drag = dragStateRef.current;
            if (drag.pointerId !== e.pointerId) return;

            const dx = e.clientX - drag.startX;
            const dy = e.clientY - drag.startY;
            const distance = Math.hypot(dx, dy);

            if (!drag.moved && distance > DRAG_THRESHOLD_PX) {
                drag.moved = true;
                setIsDragging(true);
            }

            if (drag.moved) {
                setPosition(
                    clampPosition({
                        x: drag.originX + dx,
                        y: drag.originY + dy,
                    })
                );
            }
        },
        [isMobile]
    );

    const finishPointer = useCallback(
        (e: React.PointerEvent<HTMLDivElement>) => {
            if (isMobile) return;
            const drag = dragStateRef.current;
            if (drag.pointerId !== e.pointerId) return;

            const dx = e.clientX - drag.startX;
            const dy = e.clientY - drag.startY;
            const wasMoved = drag.moved || (Number.isFinite(dx) && Number.isFinite(dy) && Math.hypot(dx, dy) > DRAG_THRESHOLD_PX);
            drag.pointerId = null;
            drag.moved = false;
            setIsDragging(false);

            try {
                e.currentTarget.releasePointerCapture(e.pointerId);
            } catch {
                // ignore
            }

            if (wasMoved) {
                setPosition(prev => {
                    const clamped = clampPosition(prev);
                    persistPosition(clamped);
                    return clamped;
                });
            } else if (e.type === 'pointerup') {
                // Pointer capture on the wrapper div redirects click events away from
                // the child <button> in Chromium browsers, so trigger toggle directly here.
                lastPointerToggleAtRef.current = Date.now();
                toggleModal();
            }
        },
        [isMobile, toggleModal]
    );

    const handleClick = useCallback(
        (e: React.MouseEvent<HTMLButtonElement>) => {
            if (!isMobile) {
                // Ignore synthetic click that immediately follows pointerup toggle
                if (Date.now() - lastPointerToggleAtRef.current < 350) {
                    e.preventDefault();
                    return;
                }
                if (dragStateRef.current.moved) {
                    e.preventDefault();
                    e.stopPropagation();
                    return;
                }
            }
            toggleModal();
        },
        [isMobile, toggleModal]
    );

    const displayStatus = isPaused ? 'PAUSED' : engineState;
    const statusKey = displayStatus.toLowerCase();
    const badgeText =
        displayStatus === 'COOLDOWN' && cooldownRemaining > 0 ? `WAIT ${cooldownRemaining}s` : displayStatus;
    const showBadge = displayStatus !== 'IDLE';

    const ringClass =
        displayStatus === 'TRADING' || displayStatus === 'WATCHING' || displayStatus === 'QUALIFIED'
            ? 'es-fab__ring es-fab__ring--trading'
            : displayStatus === 'SCANNING' || displayStatus === 'ROTATING'
            ? 'es-fab__ring es-fab__ring--active'
            : displayStatus === 'COOLDOWN'
            ? 'es-fab__ring es-fab__ring--cooldown'
            : 'es-fab__ring';

    return (
        <div
            className={`es-fab${isDragging ? ' es-fab--dragging' : ''}${isMobile ? ' es-fab--mobile' : ''}`}
            style={
                isMobile
                    ? undefined
                    : {
                          left: `${position.x}px`,
                          top: `${position.y}px`,
                      }
            }
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={finishPointer}
            onPointerCancel={finishPointer}
        >
            <button
                type='button'
                className={`es-fab__btn es-fab__btn--state-${statusKey}`}
                onClick={handleClick}
                aria-label='Toggle EdgeScanner modal'
                title='EdgeScanner (click to open, drag to move)'
            >
                <span className={ringClass} aria-hidden='true' />
                <Radio className='es-fab__icon' strokeWidth={2.2} />
                <span className='es-fab__label'>ES</span>
            </button>
            {showBadge && (
                <span className={`es-fab__badge es-fab__badge--${statusKey}`} aria-live='polite'>
                    {badgeText}
                </span>
            )}
        </div>
    );
};
