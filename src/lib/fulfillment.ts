// ─── Shared purchase fulfillment ──────────────────────────────────────────────
//
// Both Stripe (direct) and Bokun (OTA distribution: Viator / TripAdvisor /
// GetYourGuide) land in the same place: generate an access token, write a
// sales row with attribution, mark the contact converted, send the access
// email, and fire the server-side Purchase event. Refunds flip token + sale
// to status='refunded'. Keeping the flow in one helper means a single source
// of truth for what a "successful purchase" means in our system.

import crypto from 'crypto';
import { getAdminDb } from './firebase-admin';
import { trackServer } from './analytics-server';
import { escapeHtml } from './html';
import { sendEmail } from './mailer';
import type { AccessToken, DiscountCoupon } from './types';

export type FulfillmentSource =
    | 'direct'
    | 'bokun_viator'
    | 'bokun_tripadvisor'
    | 'bokun_gyg'
    | 'bokun_direct';

// 32 chars (no 0/O/1/I) x 12 positions = 60 bits of entropy.
const TOKEN_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateAccessToken(): string {
    const bytes = crypto.randomBytes(12);
    return 'SH-' + Array.from(bytes, b => TOKEN_ALPHABET[b % TOKEN_ALPHABET.length]).join('');
}

async function sendAccessEmail(
    email: string,
    token: string,
    experienceName: string,
    lang: 'es' | 'en',
    startingPoint?: string,
): Promise<boolean> {
    const playUrl = `https://storyhunt.city/play/t/${token}`;
    const isEn = lang === 'en';

    return sendEmail({
            to: email,
            subject: isEn
                ? `[StoryHunt] Your hunt is ready — ${experienceName}`
                : `[StoryHunt] Tu aventura está lista — ${experienceName}`,
            html: `
<!DOCTYPE html>
<html><head><meta charset="UTF-8"></head>
<body style="margin:0;padding:0;background:#050505;font-family:'Courier New',monospace;">
<table width="100%" cellpadding="0" cellspacing="0" style="background:#050505;padding:40px 20px;">
<tr><td align="center">
<table width="560" cellpadding="0" cellspacing="0" style="background:#0a0a0a;border:1px solid #1a1a1a;border-radius:8px;overflow:hidden;">

<tr><td style="padding:32px 40px 24px;border-bottom:1px solid #1a1a1a;">
    <span style="font-size:20px;font-weight:700;color:#fff;letter-spacing:0.1em;">STORY</span><span style="font-size:20px;font-weight:700;color:#ff0033;letter-spacing:0.1em;">HUNT</span>
</td></tr>

<tr><td style="padding:24px 40px 0;">
    <span style="font-size:12px;color:#00d2ff;letter-spacing:0.15em;">ACCESS_GRANTED // MISSION_READY</span>
</td></tr>

<tr><td style="padding:20px 40px;">
    <h1 style="font-size:28px;color:#fff;margin:0 0 16px;line-height:1.3;font-family:'Courier New',monospace;">
        ${isEn ? 'Your hunt is ready.' : 'Tu aventura está lista.'}
    </h1>
    <p style="font-size:16px;color:#888;line-height:1.6;margin:0 0 24px;">
        ${isEn
            ? `You now have access to <strong style="color:#fff;">${escapeHtml(experienceName)}</strong>. Open the link below on your phone when you're ready to start walking.`
            : `Ya tenés acceso a <strong style="color:#fff;">${escapeHtml(experienceName)}</strong>. Abrí el link de abajo desde tu teléfono cuando estés listo para salir a caminar.`
        }
    </p>
</td></tr>

${startingPoint ? `
<tr><td style="padding:0 40px 16px;">
    <div style="background:rgba(255,0,51,0.08);border:1px solid rgba(255,0,51,0.25);border-radius:8px;padding:12px 16px;">
        <div style="font-size:11px;color:#ff0033;letter-spacing:0.15em;margin-bottom:4px;">${isEn ? 'MEET_POINT' : 'PUNTO_DE_INICIO'}</div>
        <div style="font-size:16px;color:#fff;font-weight:600;">${escapeHtml(startingPoint)}</div>
        <div style="font-size:12px;color:#666;margin-top:4px;">${isEn ? 'Be there before you tap START' : 'Estando ahí, tocá COMENZAR'}</div>
    </div>
</td></tr>
` : ''}

<tr><td style="padding:0 40px 24px;">
    <a href="${playUrl}" style="display:inline-block;background:#ff0033;color:#fff;padding:16px 32px;text-decoration:none;font-weight:700;font-size:16px;letter-spacing:0.08em;border-radius:4px;font-family:'Courier New',monospace;">
        ${isEn ? 'START_THE_HUNT' : 'COMENZAR_LA_AVENTURA'}
    </a>
</td></tr>

<tr><td style="padding:0 40px 16px;">
    <p style="font-size:13px;color:#666;line-height:1.6;margin:0;">
        ${isEn
            ? '• Open the link on your phone<br>• Go to the starting location<br>• Follow the chat clues<br>• You can close and come back anytime — use this same link to continue where you left off'
            : '• Abrí el link desde tu celular<br>• Andá al punto de inicio<br>• Seguí las pistas del chat<br>• Podés cerrar y volver cuando quieras — usá este mismo link para continuar donde lo dejaste'
        }
    </p>
</td></tr>

<tr><td style="padding:0 40px 32px;">
    <div style="background:rgba(0,210,255,0.06);border:1px solid rgba(0,210,255,0.2);border-radius:8px;padding:12px 16px;">
        <div style="font-size:11px;color:#00d2ff;letter-spacing:0.15em;margin-bottom:6px;">${isEn ? 'COMING_TO_NYC_SOON?' : '¿VIAJÁS_PRONTO_A_NYC?'}</div>
        <div style="font-size:13px;color:#aaa;line-height:1.6;">
            ${isEn
                ? 'Save this link for your trip. Your <strong style="color:#fff;">30-day clock starts when you begin the hunt in New York</strong> — not before.'
                : 'Guardá este link para tu viaje. <strong style="color:#fff;">Los 30 días arrancan recién cuando empieces la aventura en Nueva York</strong> — no antes.'
            }
        </div>
    </div>
</td></tr>

<tr><td style="padding:20px 40px;border-top:1px solid #1a1a1a;">
    <p style="font-size:11px;color:#444;margin:0;letter-spacing:0.05em;">
        STORYHUNT // DECODE_THE_CITY<br>
        <a href="https://storyhunt.city" style="color:#444;text-decoration:none;">storyhunt.city</a>
        &nbsp;·&nbsp;
        <a href="https://www.instagram.com/storyhunt.city/" style="color:#444;text-decoration:none;">@storyhunt.city</a>
    </p>
</td></tr>

</table>
</td></tr>
</table>
</body></html>`,
    });
}

export interface ProvisionAccessArgs {
    email: string;
    experience_id: string;
    experience_name: string;
    lang: 'es' | 'en';
    source: FulfillmentSource;

    // External booking reference — Stripe session_id OR Bokun booking_id.
    // Used for refund handling joins.
    stripe_session_id?: string;
    bokun_booking_id?: string;

    // Sales record fields
    amount?: number;            // cents
    currency?: string;          // 'usd' default
    coupon_code?: string | null;
    discount_applied?: number;  // cents

    // Attribution (Stripe metadata or Bokun-equivalent)
    utm_source?: string | null;
    utm_medium?: string | null;
    utm_campaign?: string | null;
    referrer?: string | null;

    // Meta CAPI matching signals (Stripe-only for now)
    client_ip?: string;
    client_ua?: string;
    fbp?: string;
    fbc?: string;
}

export interface ProvisionAccessResult {
    token: string;
    access_token_id: string;
    /** false when this purchase had already been fulfilled. */
    created: boolean;
}

// The Stripe webhook, its retries and the post-purchase page can all ask to
// fulfill the same purchase at the same moment. Token and sale use an id
// derived from the purchase and are written in one transaction, so a purchase
// yields exactly one token, one sale, one coupon redemption and one email.
export async function provisionAccess(args: ProvisionAccessArgs): Promise<ProvisionAccessResult> {
    const db = getAdminDb();
    const nowIso = new Date().toISOString();
    const [keyName, keyValue] = args.stripe_session_id
        ? ['stripe_session_id', args.stripe_session_id]
        : ['bokun_booking_id', args.bokun_booking_id];
    if (!keyValue) throw new Error('provisionAccess needs a stripe_session_id or bokun_booking_id');

    const docId = `${keyName === 'stripe_session_id' ? 'stripe' : 'bokun'}_${keyValue.replace(/[^A-Za-z0-9_-]/g, '_')}`;
    const tokenRef = db.collection('access_tokens').doc(docId);
    const saleRef = db.collection('sales').doc(docId);
    const couponCode = args.coupon_code ? args.coupon_code.toUpperCase() : null;

    const { created, ref, token } = await db.runTransaction(async tx => {
        const existing = await tx.get(db.collection('access_tokens').where(keyName, '==', keyValue).limit(1));
        if (!existing.empty) {
            const doc = existing.docs[0];
            return { created: false, ref: doc.ref, token: doc.data() as AccessToken };
        }
        const couponSnap = couponCode
            ? await tx.get(db.collection('discount_coupons').where('code', '==', couponCode).limit(1))
            : null;

        const newToken = {
            token: generateAccessToken(),
            experience_id: args.experience_id,
            lang: args.lang,
            email: args.email,
            max_uses: 20,
            times_used: 0,
            status: 'active' as const,
            source: args.source,
            // One year to start; the 30-day clock begins when the walk does.
            expires_at: new Date(Date.now() + 365 * 86_400_000).toISOString(),
            activated_at: null,
            access_email_sent_at: null,
            [keyName]: keyValue,
            created_at: nowIso,
        };
        tx.create(tokenRef, newToken);
        tx.create(saleRef, {
            experience_id: args.experience_id,
            experience_name: args.experience_name,
            email: args.email,
            amount: args.amount ?? 0,
            currency: args.currency ?? 'usd',
            coupon_code: couponCode,
            discount_applied: args.discount_applied ?? 0,
            [keyName]: keyValue,
            access_token_id: tokenRef.id,
            source: args.source,
            utm_source: args.utm_source ?? null,
            utm_medium: args.utm_medium ?? null,
            utm_campaign: args.utm_campaign ?? null,
            referrer: args.referrer ?? null,
            created_at: nowIso,
        });
        if (couponSnap && !couponSnap.empty) {
            const coupon = couponSnap.docs[0].data() as DiscountCoupon;
            const redeemed = (coupon.times_redeemed || 0) + 1;
            tx.update(couponSnap.docs[0].ref, {
                times_redeemed: redeemed,
                ...(redeemed >= coupon.max_redemptions ? { status: 'expired' } : {}),
            });
        }
        return { created: true, ref: tokenRef, token: newToken as unknown as AccessToken };
    });

    // Send the access email once. A retry that arrives later completes an email
    // that failed the first time (the 2-minute margin avoids racing the first run).
    const emailPending = token.access_email_sent_at === null
        && (created || Date.now() - Date.parse(token.created_at) > 120_000);
    let emailFailed = false;
    if (token.email && emailPending) {
        const experience = (await db.collection('experiences').doc(args.experience_id).get()).data();
        const sent = await sendAccessEmail(token.email, token.token, args.experience_name, args.lang, experience?.starting_point);
        if (sent) await ref.update({ access_email_sent_at: new Date().toISOString() });
        emailFailed = !sent;
    }

    if (created) {
        if (args.email) {
            try {
                // Stops the nurturing emails for people who already bought.
                const contacts = await db.collection('contacts').where('email', '==', args.email.toLowerCase()).get();
                await Promise.all(contacts.docs.map(c => c.ref.update({ converted: true, converted_at: nowIso })));
            } catch (err) {
                console.error('[fulfillment] Failed to mark contact converted:', err);
            }
        }

        // Server-side Purchase event (Meta CAPI + GA4 MP + PostHog + Firestore log)
        try {
            await trackServer('Purchase', {
                event_id: keyValue,
                value: (args.amount ?? 0) / 100,
                currency: (args.currency || 'usd').toUpperCase(),
                content_ids: [args.experience_id],
                content_name: args.experience_name,
                email: args.email || undefined,
                coupon: args.coupon_code || undefined,
                lang: args.lang,
                transaction_id: keyValue,
                client_ip_address: args.client_ip || undefined,
                client_user_agent: args.client_ua || undefined,
                fbp: args.fbp || undefined,
                fbc: args.fbc || undefined,
            }, 'https://storyhunt.city/start');
        } catch (err) {
            console.error('[fulfillment] trackServer Purchase failed:', err);
        }
        console.log(`[fulfillment] Sale recorded (${args.source}): ${args.experience_name} → token ${token.token.slice(0, 5)}***`);
    }

    if (emailFailed) throw new Error(`access email not sent for ${ref.id}`);
    return { token: token.token, access_token_id: ref.id, created };
}

// ─── Refund handling ─────────────────────────────────────────────────────────
// Flips both the access token AND the corresponding sale row to status='refunded'.
// Lookup key is the external booking ref (stripe_session_id OR bokun_booking_id).

export type RefundLookupKey =
    | { stripe_session_id: string }
    | { bokun_booking_id: string };

export async function markAccessRefunded(key: RefundLookupKey): Promise<{ tokensRefunded: number; salesRefunded: number }> {
    const db = getAdminDb();
    const nowIso = new Date().toISOString();
    const [keyName, keyValue] = Object.entries(key)[0];

    const tokens = await db.collection('access_tokens').where(keyName, '==', keyValue).get();
    for (const t of tokens.docs) {
        await t.ref.update({ status: 'refunded', refunded_at: nowIso });
    }
    const sales = await db.collection('sales').where(keyName, '==', keyValue).get();
    for (const s of sales.docs) {
        await s.ref.update({ status: 'refunded', refunded_at: nowIso });
    }

    console.log(`[fulfillment] Refunded ${tokens.size} token(s) + ${sales.size} sale(s) for ${keyName}=${keyValue}`);
    return { tokensRefunded: tokens.size, salesRefunded: sales.size };
}
