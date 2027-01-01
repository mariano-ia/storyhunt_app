'use client';

import { useSyncExternalStore } from 'react';
import { usePathname } from 'next/navigation';
import GA4 from './GA4';
import MetaPixel from './MetaPixel';
import PostHogProvider from './PostHogProvider';

// Marketing scripts run only on public pages. Never where a third party could
// read something private: the dashboard, the login and the player, whose URL
// carries the customer's access token. The post-purchase page is the exception
// (it reports the sale).
const PRIVATE = /^\/(dashboard|login|play)(\/|$)/;
const noSubscribe = () => () => { };

export default function Analytics() {
    const pathname = usePathname();
    const isPurchase = useSyncExternalStore(
        noSubscribe,
        () => window.location.pathname.startsWith('/play/t/cs_') && window.location.search.includes('success=1'),
        () => false,
    );
    if (PRIVATE.test(pathname) && !isPurchase) return null;
    return (
        <>
            <MetaPixel />
            <GA4 />
            <PostHogProvider />
        </>
    );
}
