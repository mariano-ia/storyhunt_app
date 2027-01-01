import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';
import { rejectUnlessCron } from '@/lib/cron-auth';
import { fail } from '@/lib/request';

// ─── GET /api/ops/reconcile?days=14 ──────────────────────────────────────────
// Health of the purchase flow: compares sales, tokens and sessions of the last
// N days. Returns counts and document ids only (no emails, no tokens).
// Auth: `Authorization: Bearer <CRON_SECRET>` — never in the URL, URLs get logged.

export async function GET(req: NextRequest) {
    const rejected = rejectUnlessCron(req);
    if (rejected) return rejected;

    const days = Math.min(Math.max(parseInt(req.nextUrl.searchParams.get('days') || '14', 10) || 14, 1), 90);
    const since = new Date(Date.now() - days * 86_400_000).toISOString();
    const db = getAdminDb();

    try {
        const [contacts, sales, tokens, sessions] = await Promise.all([
            db.collection('contacts').where('created_at', '>=', since).count().get(),
            db.collection('sales').where('created_at', '>=', since).get(),
            db.collection('access_tokens').where('created_at', '>=', since).get(),
            db.collection('user_sessions').where('started_at', '>=', since).get(),
        ]);
        const tokenIds = new Set(tokens.docs.map(d => d.id));
        return NextResponse.json({
            window_days: days,
            counts: {
                contacts: contacts.data().count,
                sales: sales.size,
                paid_sales: sales.docs.filter(d => (d.data().amount || 0) > 0).length,
                access_tokens: tokens.size,
                user_sessions: sessions.size,
            },
            sales_without_token: sales.docs.filter(d => !tokenIds.has(d.data().access_token_id)).map(d => d.id),
            tokens_without_email_sent: tokens.docs.filter(d => d.data().access_email_sent_at === null).map(d => d.id),
            tokens_never_used: tokens.docs.filter(d => !d.data().times_used).length,
        }, { headers: { 'Cache-Control': 'no-store' } });
    } catch (err) {
        console.error('[ops/reconcile]', err);
        return fail(500, 'reconcile failed');
    }
}
