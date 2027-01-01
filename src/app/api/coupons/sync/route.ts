import { NextRequest, NextResponse } from 'next/server';
import { getStripe } from '@/lib/stripe';
import { verifyAuth } from '@/lib/firebase-admin';
import { fail, readJson } from '@/lib/request';

// ─── POST /api/coupons/sync ──────────────────────────────────────────────────
// Creates the coupon + promotion code in Stripe with the same discount, cap and
// expiry as ours, so the limits hold on both sides.

export async function POST(req: NextRequest) {
    if (!(await verifyAuth(req))) return fail(401, 'No autorizado');

    const data = await readJson(req, 4_096);
    const code = typeof data?.code === 'string' ? data.code.toUpperCase() : '';
    const value = Number(data?.discount_value);
    const max = Number(data?.max_redemptions);
    const until = new Date(String(data?.valid_until ?? ''));
    const isPercent = data?.discount_type === 'percent';

    if (!/^[A-Z0-9]{3,30}$/.test(code)) return fail(400, 'El código tiene que tener entre 3 y 30 letras o números.');
    if (!(value > 0) || (isPercent && value > 100)) return fail(400, 'El descuento no es válido.');
    if (!Number.isInteger(max) || max < 1 || max > 10_000) return fail(400, 'Los usos máximos tienen que ser entre 1 y 10.000.');
    if (!(until > new Date())) return fail(400, 'La fecha de vencimiento tiene que ser futura.');

    try {
        const stripe = getStripe();
        // Reusing an existing Stripe code could carry a different discount (the
        // account is shared with other projects), so it must be a new one.
        const existing = await stripe.promotionCodes.list({ code, active: true, limit: 1 });
        if (existing.data.length > 0) return fail(409, `El código ${code} ya existe en Stripe. Elegí otro.`);

        const coupon = await stripe.coupons.create({
            ...(isPercent ? { percent_off: value } : { amount_off: Math.round(value * 100), currency: 'usd' }),
            duration: 'once',
            name: code,
        });
        const promo = await stripe.promotionCodes.create({
            promotion: { type: 'coupon', coupon: coupon.id },
            code,
            max_redemptions: max,
            expires_at: Math.floor(until.getTime() / 1000),
        });
        return NextResponse.json({ stripe_coupon_id: coupon.id, stripe_promo_id: promo.id });
    } catch (err) {
        console.error('[coupons/sync]', err);
        return fail(502, 'Stripe rechazó el cupón. No se creó nada.');
    }
}
