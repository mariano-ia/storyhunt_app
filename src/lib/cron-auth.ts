import crypto from 'crypto';
import { NextResponse } from 'next/server';

/**
 * Guards machine-only endpoints with `Authorization: Bearer <CRON_SECRET>`.
 * Fails CLOSED: if the env var is missing nobody gets in. Returns a response
 * to send back when the caller is not allowed, or null when it is.
 */
export function rejectUnlessCron(req: Request): NextResponse | null {
    const secret = process.env.CRON_SECRET;
    if (!secret) {
        console.error('[cron-auth] CRON_SECRET is not configured — rejecting');
        return NextResponse.json({ error: 'not configured' }, { status: 503 });
    }
    const sent = Buffer.from(req.headers.get('authorization') || '');
    const expected = Buffer.from(`Bearer ${secret}`);
    if (sent.length !== expected.length || !crypto.timingSafeEqual(sent, expected)) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    return null;
}
