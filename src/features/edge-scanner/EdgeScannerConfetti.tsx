import React, { useEffect, useMemo, useState } from 'react';

interface EdgeScannerConfettiProps {
    triggerKey: number;
    intensity?: 'win' | 'target';
}

const CONFETTI_COLORS = ['#10b981', '#22d3ee', '#f59e0b', '#f8fafc', '#34d399', '#38bdf8'];

export const EdgeScannerConfetti: React.FC<EdgeScannerConfettiProps> = ({
    triggerKey,
    intensity = 'win',
}) => {
    const [activeKey, setActiveKey] = useState<number>(0);

    useEffect(() => {
        if (triggerKey <= 0) return;
        setActiveKey(triggerKey);
        const timer = window.setTimeout(() => {
            setActiveKey(0);
        }, intensity === 'target' ? 2400 : 1700);
        return () => window.clearTimeout(timer);
    }, [triggerKey, intensity]);

    const pieces = useMemo(() => {
        if (activeKey === 0) return [];
        const count = intensity === 'target' ? 42 : 20;
        return Array.from({ length: count }, (_, idx) => {
            // Deterministic pseudo-random spread seeded by triggerKey + idx
            const seed = Math.sin((activeKey * 9301 + idx * 49297) % 233280) * 10000;
            const r1 = seed - Math.floor(seed);
            const seed2 = Math.sin((activeKey * 1234 + idx * 7891) % 233280) * 10000;
            const r2 = seed2 - Math.floor(seed2);
            const seed3 = Math.sin((activeKey * 5557 + idx * 3313) % 233280) * 10000;
            const r3 = seed3 - Math.floor(seed3);

            return {
                id: `${activeKey}-${idx}`,
                left: 8 + r1 * 84,
                drift: (r2 - 0.5) * 160,
                delay: r3 * 0.25,
                duration: (intensity === 'target' ? 1.6 : 1.15) + r2 * 0.55,
                rotate: Math.round(r1 * 540 - 270),
                color: CONFETTI_COLORS[idx % CONFETTI_COLORS.length],
                isCircle: idx % 4 === 0,
            };
        });
    }, [activeKey, intensity]);

    if (activeKey === 0 || pieces.length === 0) return null;

    return (
        <div className='es-confetti' aria-hidden='true'>
            {pieces.map(p => (
                <span
                    key={p.id}
                    className={`es-confetti__piece${p.isCircle ? ' es-confetti__piece--circle' : ''}`}
                    style={
                        {
                            left: `${p.left}%`,
                            backgroundColor: p.color,
                            animationDelay: `${p.delay}s`,
                            animationDuration: `${p.duration}s`,
                            '--es-drift': `${p.drift}px`,
                            '--es-rot': `${p.rotate}deg`,
                        } as React.CSSProperties
                    }
                />
            ))}
        </div>
    );
};
