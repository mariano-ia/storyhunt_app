import { NextRequest, NextResponse } from 'next/server';
import type Stripe from 'stripe';
import { getStripe } from '@/lib/stripe';
import { getAdminDb } from '@/lib/firebase-admin';
import { markAccessRefunded } from '@/lib/fulfillment';
import { fulfillStripeSession, isPaid } from '@/lib/stripe-fulfillment';

// ─── POST /api/stripe/webhook ────────────────────────────────────────────────
// Every handler is idempotent, so a failure answers 500 and lets Stripe retry
// (for up to 3 days). `stripe_events/{id}` is written only after success and
// just saves repeated work.

const idOf = (ref: string | { id: string } | null | undefined) => (typeof ref === 'string' ? ref : ref?.id ?? null);

async function revokeByPaymentIntent(paymentIntent: string | null, reason: string) {
    if (!paymentIntent) return;
    const sessions = await getStripe().checkout.sessions.list({ payment_intent: paymentIntent, limit: 1 });
    const session = sessions.data[0];
    if (!session?.metadata?.experience_id) return;
    await markAccessRefunded({ stripe_session_id: session.id });
    console.log(`[stripe/webhook] Revoked access for ${session.id} (${reason})`);
}

async function handle(event: Stripe.Event) {
    switch (event.type) {
        case 'checkout.session.completed':
        case 'checkout.session.async_payment_succeeded': {
            const session = event.data.object;
            // This Stripe account is shared with other projects.
            if (!session.metadata?.experience_id) return;
            // Delayed payment methods complete the checkout before the money arrives.
            if (!isPaid(session)) return;
            await fulfillStripeSession(session);
            return;
        }
        case 'charge.refunded':
            // Partial refunds (a goodwill gesture) keep the access alive.
            if (event.data.object.refunded) await revokeByPaymentIntent(idOf(event.data.object.payment_intent), event.type);
            return;
        case 'charge.dispute.created':
            await revokeByPaymentIntent(idOf(event.data.object.payment_intent), event.type);
            return;
    }
}

export async function POST(req: NextRequest) {
    const secret = process.env.STRIPE_WEBHOOK_SECRET;
    const signature = req.headers.get('stripe-signature');
    if (!secret) {
        console.error('[stripe/webhook] STRIPE_WEBHOOK_SECRET not configured');
        return NextResponse.json({ error: 'not configured' }, { status: 503 });
    }
    if (!signature) return NextResponse.json({ error: 'Missing stripe-signature header' }, { status: 400 });

    let event: Stripe.Event;
    try {
        event = getStripe().webhooks.constructEvent(await req.text(), signature, secret);
    } catch (err) {
        console.error('[stripe/webhook] Signature error:', err instanceof Error ? err.message : err);
        return NextResponse.json({ error: 'Invalid signature' }, { status: 400 });
    }

    try {
        const eventRef = getAdminDb().collection('stripe_events').doc(event.id);
        if ((await eventRef.get()).exists) return NextResponse.json({ received: true, duplicate: true });
        await handle(event);
        await eventRef.set({ type: event.type, received_at: new Date().toISOString() });
        return NextResponse.json({ received: true });
    } catch (err) {
        console.error(`[stripe/webhook] 🚨 ${event.type} ${event.id} failed, Stripe will retry:`, err);
        return NextResponse.json({ error: 'processing_failed' }, { status: 500 });
    }
}
