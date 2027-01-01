'use client';

import { useState, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';

function UnsubscribeInner() {
    const searchParams = useSearchParams();
    const email = searchParams.get('email') || '';
    const [status, setStatus] = useState<'confirm' | 'sending' | 'ok' | 'error'>(email ? 'confirm' : 'error');

    // Asks before acting: mail scanners open every link in an email.
    const confirm = async () => {
        setStatus('sending');
        try {
            const res = await fetch('/api/unsubscribe', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email }),
            });
            setStatus(res.ok ? 'ok' : 'error');
        } catch {
            setStatus('error');
        }
    };

    return (
        <div style={{
            minHeight: '100vh',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: '#050505',
            color: '#fff',
            fontFamily: "'Fira Code', 'Courier New', monospace",
            padding: 24,
        }}>
            <div style={{ textAlign: 'center', maxWidth: 460 }}>
                <div style={{ fontSize: 11, color: '#00d2ff', letterSpacing: '0.15em', marginBottom: 12 }}>
                    UNSUBSCRIBE
                </div>
                {(status === 'confirm' || status === 'sending') && (
                    <>
                        <h1 style={{ fontSize: 22, margin: '0 0 12px' }}>Stop our emails?</h1>
                        <p style={{ color: '#94A3B8', lineHeight: 1.6, margin: '0 0 24px' }}>
                            We&apos;ll stop writing to <strong style={{ color: '#fff' }}>{email}</strong>.
                        </p>
                        <button
                            onClick={confirm}
                            disabled={status === 'sending'}
                            style={{
                                padding: '14px 28px', background: '#ff0033', color: '#fff', border: 'none',
                                borderRadius: 8, fontFamily: 'inherit', fontSize: 14, fontWeight: 700,
                                cursor: status === 'sending' ? 'wait' : 'pointer',
                            }}
                        >{status === 'sending' ? 'One second...' : 'Yes, unsubscribe me'}</button>
                    </>
                )}
                {status === 'ok' && (
                    <>
                        <h1 style={{ fontSize: 22, margin: '0 0 12px' }}>You&apos;re unsubscribed.</h1>
                        <p style={{ color: '#94A3B8', lineHeight: 1.6 }}>
                            We won&apos;t email <strong style={{ color: '#fff' }}>{email}</strong> again. If you bought a hunt, your access link keeps working.
                        </p>
                        <p style={{ color: '#666', lineHeight: 1.6, fontSize: 13, marginTop: 24 }}>
                            Changed your mind? Reply to any past email or write to{' '}
                            <a href="mailto:hello@storyhunt.city" style={{ color: '#00d2ff' }}>hello@storyhunt.city</a>.
                        </p>
                    </>
                )}
                {status === 'error' && (
                    <>
                        <h1 style={{ fontSize: 22, margin: '0 0 12px' }}>Something went wrong.</h1>
                        <p style={{ color: '#94A3B8', lineHeight: 1.6 }}>
                            Email{' '}
                            <a href="mailto:hello@storyhunt.city?subject=unsubscribe" style={{ color: '#00d2ff' }}>
                                hello@storyhunt.city
                            </a>{' '}
                            and we&apos;ll remove you manually.
                        </p>
                    </>
                )}
            </div>
        </div>
    );
}

export default function UnsubscribePage() {
    return (
        <Suspense fallback={null}>
            <UnsubscribeInner />
        </Suspense>
    );
}
