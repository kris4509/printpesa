import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { EdgeScannerFloatingButton } from '../EdgeScannerFloatingButton';

const mockToggleModal = jest.fn();

jest.mock('../EdgeScannerContext', () => ({
    useEdgeScanner: () => ({
        engineState: 'IDLE',
        isPaused: false,
        cooldownRemaining: 0,
        toggleModal: mockToggleModal,
        positionResetSignal: 0,
    }),
}));

describe('EdgeScannerFloatingButton', () => {
    beforeAll(() => {
        if (typeof window.PointerEvent === 'undefined') {
            class MockPointerEvent extends MouseEvent {
                public pointerId: number;
                public pointerType: string;
                constructor(type: string, props: PointerEventInit = {}) {
                    super(type, props);
                    this.pointerId = props.pointerId ?? 1;
                    this.pointerType = props.pointerType ?? 'mouse';
                }
            }
            (window as any).PointerEvent = MockPointerEvent;
        }
    });

    beforeEach(() => {
        jest.clearAllMocks();
        localStorage.clear();
        Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 1280 });
        Object.defineProperty(window, 'innerHeight', { writable: true, configurable: true, value: 720 });
    });

    it('opens modal once on pointer tap even when a synthetic click follows pointerup', () => {
        render(<EdgeScannerFloatingButton />);
        const button = screen.getByRole('button', { name: /toggle edgescanner modal/i });

        fireEvent.pointerDown(button, { pointerId: 1, button: 0, clientX: 500, clientY: 500, pointerType: 'mouse' });
        fireEvent.pointerUp(button, { pointerId: 1, button: 0, clientX: 501, clientY: 500, pointerType: 'mouse' });
        // Simulate browser firing synthetic click right after pointerup
        fireEvent.click(button);

        expect(mockToggleModal).toHaveBeenCalledTimes(1);
    });

    it('ignores click when dragged more than 5px', () => {
        render(<EdgeScannerFloatingButton />);
        const button = screen.getByRole('button', { name: /toggle edgescanner modal/i });

        fireEvent.pointerDown(button, { pointerId: 2, button: 0, clientX: 500, clientY: 500, pointerType: 'mouse' });
        fireEvent.pointerMove(button, { pointerId: 2, clientX: 540, clientY: 520, pointerType: 'mouse' });
        fireEvent.pointerUp(button, { pointerId: 2, button: 0, clientX: 540, clientY: 520, pointerType: 'mouse' });

        expect(mockToggleModal).not.toHaveBeenCalled();
    });
});
