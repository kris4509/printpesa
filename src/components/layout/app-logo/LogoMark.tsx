// Printpesa's name is the logo mark, shared by the header and mobile drawer.
import { useEffect, useState } from 'react';
import { getPreviewAppName, subscribePreviewAppName } from '@/utils/live-branding-store';
import { getAppName } from '../../../utils/branding';

export const LogoMark = () => {
    const [previewAppName, setPreviewAppName] = useState<string | null>(getPreviewAppName());

    useEffect(() => subscribePreviewAppName(setPreviewAppName), []);

    const appName = previewAppName || getAppName();
    const isPrintpesa = appName.trim().toLowerCase() === 'printpesa';

    return (
        <span className='app-header__logo-mark'>
            {isPrintpesa ? (
                <span className='app-header__logo-text app-header__logo-text--split'>
                    <span className='app-header__logo-primary'>{appName.slice(0, 5)}</span>
                    <span className='app-header__logo-accent'>
                        {appName.slice(5, 8)}
                        <span className='app-header__logo-a-wrap'>
                            <span className='app-header__logo-a-char'>{appName.slice(8)}</span>
                            <svg
                                className='app-header__logo-arrow'
                                viewBox='0 0 28 24'
                                fill='none'
                                xmlns='http://www.w3.org/2000/svg'
                                aria-hidden='true'
                            >
                                <path
                                    d='M3 16.5L8.5 21L21 7.5'
                                    stroke='#00D1F0'
                                    strokeWidth='3.8'
                                    strokeLinecap='square'
                                    strokeLinejoin='miter'
                                />
                                <path d='M13.5 5.5L25.5 2.5L23.5 14.5L13.5 5.5Z' fill='#00D1F0' />
                            </svg>
                        </span>
                    </span>
                </span>
            ) : (
                <span className='app-header__logo-text'>{appName}</span>
            )}
        </span>
    );
};
