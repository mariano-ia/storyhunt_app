// ─── Stripe Checkout session → access ────────────────────────────────────────
// Shared by the webhook and by /api/access/verify (post-purchase page).

import type Stripe from 'stripe';
import { getStripe } from './stripe';
import { provisionAccess, type ProvisionAccessResult } from './fulfillment';

export const isPaid = (session: Stripe.Checkout.Session) =>
    session.payment_status === 'paid' || session.payment_status === 'no_payment_required';

// With Apple/Google Pay the address can land outside customer_details.
async function resolveEmail(session: Stripe.Checkout.Session): Promise<string> {
    const direct = session.customer_details?.email || session.customer_email;
    if (direct) return direct;
    try {
        if (session.customer) {
            const id = typeof session.customer === 'string' ? session.customer : session.customer.id;
            const customer = await getStripe().customers.retrieve(id);
            if (!('deleted' in customer) && customer.email) return customer.email;
        }
        if (session.payment_intent) {
            const id = typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent.id;
            return (await getStripe().paymentIntents.retrieve(id)).receipt_email || '';
        }
    } catch (err) {
        console.warn('[stripe] email lookup failed:', err);
    }
    return '';
}

export async function fulfillStripeSession(session: Stripe.Checkout.Session): Promise<ProvisionAccessResult> {
    const m = session.metadata || {};
    const email = await resolveEmail(session);
    if (!email) console.error(`[stripe] 🚨 No email for session ${session.id}: token created, access email NOT sent.`);

    return provisionAccess({
        email,
        experience_id: m.experience_id,
        experience_name: m.experience_name || '',
        lang: m.lang === 'es' ? 'es' : 'en',
        source: 'direct',
        stripe_session_id: session.id,
        amount: session.amount_total ?? 0,
        currency: session.currency ?? 'usd',
        coupon_code: m.coupon_code || null,
        discount_applied: session.total_details?.amount_discount ?? 0,
        utm_source: m.utm_source || null,
        utm_medium: m.utm_medium || null,
        utm_campaign: m.utm_campaign || null,
        referrer: m.referrer || null,
        client_ip: m.client_ip,
        client_ua: m.client_ua,
        fbp: m.fbp,
        fbc: m.fbc,
    });
}
