import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';
import { ACTIVATION_DAYS, findAccessToken, ownsSession } from '@/lib/access';
import { limited } from '@/lib/rate-limit';
import { cleanText, clientIp, DOC_ID_RE, fail, readJson } from '@/lib/request';
import type { UserSession } from '@/lib/types';

// ─── POST /api/sessions/update ───────────────────────────────────────────────
// Progress reported by the player: { id, token, ...fields }. The token must be
// the one that opened the session, and only the fields below can change.

const ONE_OF = {
    status: ['completed', 'awaiting_arrival'],
    rating: ['positive', 'neutral', 'negative'],
    in_nyc: ['yes', 'no', 'unclear'],
} as const;

export async function POST(req: NextRequest) {
    const body = await readJson(req, 4_096);
    if (!body || typeof body.id !== 'string' || !DOC_ID_RE.test(body.id)) return fail(400, 'Invalid request');

    const tooMany = await limited({ name: 'session_update', key: clientIp(req), max: 120, windowSec: 60 });
    if (tooMany) return tooMany;

    const updates: Record<string, unknown> = {};
    for (const [field, allowed] of Object.entries(ONE_OF)) {
        if ((allowed as readonly unknown[]).includes(body[field])) updates[field] = body[field];
    }
    if (Number.isInteger(body.current_step) && (body.current_step as number) >= 0 && (body.current_step as number) < 5_000) {
        updates.current_step = body.current_step;
    }
    const comment = cleanText(body.rating_comment, 1_000);
    if (comment) updates.rating_comment = comment;
    const reply = cleanText(body.in_nyc_reply, 200);
    if (reply) updates.in_nyc_reply = reply;
    if (Object.keys(updates).length === 0) return fail(400, 'Nothing to update');

    try {
        const sessionRef = getAdminDb().collection('user_sessions').doc(body.id);
        const [snap, found] = await Promise.all([sessionRef.get(), findAccessToken(body.token)]);
        const session = snap.data() as UserSession | undefined;
        // Same answer for "doesn't exist" and "isn't yours".
        if (!session || !found || !ownsSession(found.token, session)) return fail(404, 'Session not found');
        if (session.status === 'completed') return NextResponse.json({ ok: true });

        const now = new Date();
        if (updates.status === 'completed') updates.completed_at = now.toISOString();
        await sessionRef.update(updates);

        // The customer is in NYC and starting: the 30-day clock begins here, not
        // when the link is opened at home (that is what the emails promise).
        if (updates.in_nyc === 'yes' && !found.token.first_used_at) {
            await found.ref.update({
                first_used_at: now.toISOString(),
                ...(found.token.activated_at === null ? {
                    activated_at: now.toISOString(),
                    expires_at: new Date(now.getTime() + ACTIVATION_DAYS * 86_400_000).toISOString(),
                } : {}),
            });
        }
        return NextResponse.json({ ok: true });
    } catch (err) {
        console.error('[sessions/update]', err);
        return fail(500, 'Could not save progress');
    }
}
