import { after, NextRequest, NextResponse } from 'next/server';
import type Stripe from 'stripe';
import { getStripe } from '@/lib/stripe';
import { getAdminDb } from '@/lib/firebase-admin';
import { getExperienceDoc } from '@/lib/experience-data';
import { findOrCreateContact } from '@/lib/contacts';
import { callLLM } from '@/lib/llm';
import { limited } from '@/lib/rate-limit';
import { cleanText, clientIp, DOC_ID_RE, fail, normalizeEmail, readJson } from '@/lib/request';
import type { DiscountCoupon } from '@/lib/types';

// Ensure the experience has name + description in the requested lang.
// Translates from whatever source text exists and caches the result in Firestore
// under `<field>_<lang>` so subsequent checkouts are instant.
async function getLocalizedProduct(
    exp: Record<string, unknown>,
    experienceId: string,
    lang: 'es' | 'en',
): Promise<{ name: string; description: string }> {
    const nameField = `name_${lang}`;
    const descField = `web_description_${lang}`;

    const text = (field: string) => (typeof exp[field] === 'string' ? exp[field] as string : '');
    const cachedName = text(nameField);
    const cachedDesc = text(descField);
    if (cachedName && cachedDesc) {
        return { name: cachedName, description: cachedDesc };
    }

    const sourceName = text('name');
    const sourceDesc = text('web_description') || text('description');

    const apiKey = process.env.OPENAI_API_KEY || '';
    const targetLabel = lang === 'en' ? 'English' : 'neutral Latin American Spanish';
    const fallbackName = lang === 'en' ? 'StoryHunt Experience' : 'Experiencia StoryHunt';
    const fallbackDesc = lang === 'en'
        ? 'Immersive interactive StoryHunt experience'
        : 'Experiencia interactiva StoryHunt';

    const translate = async (text: string, fallback: string): Promise<string> => {
        if (!text?.trim()) return fallback;
        if (!apiKey) return fallback;
        const prompt = `You are a professional translator. Translate the text the user sends you into ${targetLabel}. Keep proper nouns, place names, and the tone intact. If the text is already in ${targetLabel}, return it unchanged. Respond ONLY with the translated text, no explanations or quotes.`;
        try {
            const result = await callLLM(apiKey, prompt, text, { temperature: 0.2, maxTokens: 400 });
            return result.text?.trim() || fallback;
        } catch (err) {
            console.error('[checkout] translate error', err);
            return fallback;
        }
    };

    const [name, description] = await Promise.all([
        cachedName ? Promise.resolve(cachedName) : translate(sourceName, fallbackName),
        cachedDesc ? Promise.resolve(cachedDesc) : translate(sourceDesc, fallbackDesc),
    ]);

    // Cache to Firestore so next checkout is instant (fire-and-forget, non-blocking)
    const updates: Record<string, string> = {};
    if (!cachedName && name) updates[nameField] = name;
    if (!cachedDesc && description) updates[descField] = description;
    if (Object.keys(updates).length > 0) {
        getAdminDb().collection('experiences').doc(experienceId).update(updates).catch(err => {
            console.error('[checkout] failed to cache translations', err);
        });
    }

    return { name, description };
}

// ─── Coupons ─────────────────────────────────────────────────────────────────
// Our database is the only source of truth: a code works when it exists there,
// is active, in date and has uses left. Codes that exist only in Stripe (which
// is shared with other projects) are never accepted.
async function findCoupon(code: string): Promise<{ coupon: DiscountCoupon } | { problem: string }> {
    const snap = await getAdminDb().collection('discount_coupons').where('code', '==', code).limit(1).get();
    const coupon = snap.empty ? null : ({ ...snap.docs[0].data(), id: snap.docs[0].id } as DiscountCoupon);

    if (!coupon || coupon.status === 'disabled' || !coupon.stripe_promo_id) return { problem: 'invalid' };
    if (coupon.status === 'expired' || (coupon.times_redeemed || 0) >= coupon.max_redemptions) return { problem: 'sold_out' };
    if (coupon.valid_until && !(new Date(coupon.valid_until) > new Date())) return { problem: 'expired' };
    return { coupon };
}

const COUPON_ERRORS: Record<string, { en: string; es: string }> = {
    invalid: { en: 'That code is not valid.', es: 'Ese código no es válido.' },
    expired: { en: 'That code has expired.', es: 'Ese código está vencido.' },
    sold_out: { en: 'That code has already been fully used.', es: 'Ese código ya se usó el máximo de veces.' },
};

// ─── POST /api/checkout ──────────────────────────────────────────────────────
// Creates a Stripe Checkout Session for an experience purchase.
// Body: { experience_id, lang, coupon_code?, email?, ...attribution }
// The price always comes from the database, never from the request.

export async function POST(req: NextRequest) {
    // Emergency kill switch — set KILL_SWITCH_PAYMENTS=true in Vercel env to
    // immediately stop accepting checkouts (e.g. mid-incident). Returns 503 so
    // the StoryHuntWeb cards can surface a friendly "temporarily unavailable".
    if (process.env.KILL_SWITCH_PAYMENTS === 'true') {
        return fail(503, 'Checkout temporarily unavailable. Please try again later.');
    }

    const body = await readJson(req);
    const experienceId = body?.experience_id;
    if (!body || typeof experienceId !== 'string' || !DOC_ID_RE.test(experienceId)) {
        return fail(400, 'experience_id is required');
    }
    const lang = body.lang === 'es' ? 'es' : 'en';
    const email = normalizeEmail(body.email); // optional: '' when missing or malformed
    const couponCode = cleanText(body.coupon_code, 64).toUpperCase();
    const ip = clientIp(req);

    const tooMany = await limited({ name: 'checkout', key: ip, max: 20, windowSec: 600 });
    if (tooMany) return tooMany;

    try {
        const experience = await getExperienceDoc(experienceId);
        if (!experience || experience.status !== 'published') return fail(404, 'This experience is not available.');
        const cents = Math.round(Number(experience.price) * 100);
        if (!Number.isFinite(cents) || cents < 50) return fail(400, 'This experience has no price yet.');

        let coupon: DiscountCoupon | null = null;
        if (couponCode) {
            const result = await findCoupon(couponCode);
            if ('problem' in result) return fail(400, COUPON_ERRORS[result.problem][lang], `coupon_${result.problem}`);
            coupon = result.coupon;

            const isFree = coupon.discount_type === 'percent'
                ? coupon.discount_value >= 100
                : coupon.discount_value * 100 >= cents;
            if (isFree) {
                // Free passes cost AI and email money: a handful per network per day.
                const tooManyFree = await limited({ name: 'checkout_free', key: ip, max: 8, windowSec: 86_400, durable: true });
                if (tooManyFree) return tooManyFree;
            }
        }

        // Guarantee product strings in the chosen lang (translates + caches on first miss)
        const { name: productName, description: productDescription } = await getLocalizedProduct(
            experience as unknown as Record<string, unknown>,
            experienceId,
            lang,
        );

        // Append starting point to Stripe product description if available
        const fullDescription = experience.starting_point
            ? `${productDescription.slice(0, 150)} | ${lang === 'en' ? 'Starts at' : 'Comienza en'}: ${experience.starting_point}`
            : productDescription;

        // Customers always come back to the public domain (it proxies /play/*).
        const origin = process.env.NODE_ENV === 'production' ? 'https://storyhunt.city' : req.nextUrl.origin;

        // Attribution + Meta CAPI match-quality fields. Stripe caps each value at 500 chars.
        const meta = (key: string) => cleanText(body[key], 500);

        // Use default payment_method_configuration (pmc_*) which has:
        // card=on, apple_pay=on, google_pay=on, link=off.
        // Omitting payment_method_types lets the PMC drive the offered methods.
        const sessionParams: NonNullable<Parameters<Stripe['checkout']['sessions']['create']>[0]> = {
            mode: 'payment',
            locale: lang === 'en' ? 'en' : 'es-419',
            line_items: [{
                price_data: {
                    currency: 'usd',
                    unit_amount: cents,
                    product_data: {
                        name: productName,
                        description: fullDescription.slice(0, 200),
                    },
                },
                quantity: 1,
            }],
            metadata: {
                experience_id: experienceId,
                lang,
                experience_name: experience.name.slice(0, 500),
                utm_source: meta('utm_source'),
                utm_medium: meta('utm_medium'),
                utm_campaign: meta('utm_campaign'),
                referrer: meta('referrer'),
                fbp: meta('fbp'),
                fbc: meta('fbc'),
                ga_client_id: meta('ga_client_id'),
                client_ip: ip,
                client_ua: (req.headers.get('user-agent') || '').slice(0, 500),
                ...(coupon ? { coupon_code: coupon.code } : {}),
            },
            success_url: `${origin}/play/t/{CHECKOUT_SESSION_ID}?success=1&lang=${lang}`,
            cancel_url: `${origin}/?cancelled=1`,
            // Pre-fill email at Stripe checkout (skips re-typing on mobile)
            ...(email ? { customer_email: email } : {}),
            // No `allow_promotion_codes`: the only way to apply a code is through our own check.
            ...(coupon ? { discounts: [{ promotion_code: coupon.stripe_promo_id }] } : {}),
        };

        const session = await getStripe().checkout.sessions.create(sessionParams);

        if (email) {
            // Lets us write to people who left the checkout halfway.
            after(() => findOrCreateContact(email, { lang, source: 'checkout-abandoned-capture' })
                .catch(err => console.error('[checkout] contact save failed', err)));
        }

        return NextResponse.json({ url: session.url, session_id: session.id });
    } catch (err) {
        console.error('[checkout]', err);
        return fail(500, 'We could not start the checkout. Please try again.');
    }
}
