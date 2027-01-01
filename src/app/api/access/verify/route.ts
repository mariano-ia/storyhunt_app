import { NextRequest, NextResponse } from 'next/server';
import { DENIALS, denialFor, findAccessToken, findResumableSession, isStripeSessionId, toPublicToken, type AccessDenial } from '@/lib/access';
import { fulfillStripeSession, isPaid } from '@/lib/stripe-fulfillment';
import { getStripe } from '@/lib/stripe';
import { limited } from '@/lib/rate-limit';
import { clientIp, fail, readJson } from '@/lib/request';

// ─── POST /api/access/verify ─────────────────────────────────────────────────
// { token } is an SH- code, or the Stripe session id the customer returns with
// after paying. Read-only for SH- codes. For a paid Stripe session it also
// works as a safety net: if the webhook hasn't arrived yet, it fulfills the
// purchase (provisionAccess guarantees that happens only once).

const deny = (denial: AccessDenial) => fail(DENIALS[denial].status, DENIALS[denial].error, denial);

export async function POST(req: NextRequest) {
    const body = await readJson(req, 2_048);
    const raw = body?.token ?? body?.session_id;
    if (typeof raw !== 'string') return fail(400, 'token required');

    const tooMany = await limited({ name: 'access_verify', key: clientIp(req), max: 30, windowSec: 600 });
    if (tooMany) return tooMany;

    try {
        let found = await findAccessToken(raw);

        if (!found && isStripeSessionId(raw)) {
            const session = await getStripe().checkout.sessions.retrieve(raw).catch(() => null);
            // Not ours, or bought in another project of the same Stripe account.
            if (!session?.metadata?.experience_id) return deny('invalid');
            if (!isPaid(session)) return fail(402, 'Payment not completed', 'unpaid');
            try {
                await fulfillStripeSession(session);
            } catch (err) {
                // The token may exist even if the email failed; the webhook retries the rest.
                console.error('[access/verify] fulfillment incomplete:', err);
            }
            found = await findAccessToken(raw);
        }
        if (!found) return deny('invalid');

        const denial = denialFor(found.token);
        if (denial) return deny(denial);
        if ((found.token.times_used ?? 0) >= (found.token.max_uses ?? 20) && !(await findResumableSession(found.token))) {
            return deny('used');
        }
        return NextResponse.json({ access_token: toPublicToken(found.token) }, { headers: { 'Cache-Control': 'private, no-store' } });
    } catch (err) {
        console.error('[access/verify]', err);
        return fail(500, 'We could not verify your access. Please try again.');
    }
}
