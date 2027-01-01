import { after, NextRequest, NextResponse } from 'next/server';
import { welcomeEmail } from '@/lib/email-templates';
import { trackServer } from '@/lib/analytics-server';
import { findOrCreateContact } from '@/lib/contacts';
import { escapeHtml } from '@/lib/html';
import { alertAdmins, sendEmail } from '@/lib/mailer';
import { limited } from '@/lib/rate-limit';
import { clientIp, normalizeEmail, readJson } from '@/lib/request';

// ─── POST /api/contacts ──────────────────────────────────────────────────────
// Newsletter signup. Accepts JSON (main.js, landings) and plain HTML forms (the
// ~500 static pages post straight here). Always answers the same whether the
// address was new or not, and never writes twice to the same person.

const CORS_HEADERS = {
    'Access-Control-Allow-Origin': 'https://storyhunt.city',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Accept',
};

const LANDINGS = ['secrets', 'intercepted', 'voicemail'];

function notifyTeam(email: string) {
    return alertAdmins(`New StoryHunt Signup: ${email}`, `
        <div style="font-family: monospace; background: #050505; color: #fff; padding: 40px; border-radius: 8px;">
            <h2 style="color: #ff0033; margin: 0 0 20px;">NEW_HUNTER_DETECTED</h2>
            <p style="color: #00d2ff; font-size: 18px; margin: 0 0 10px;">${escapeHtml(email)}</p>
            <p style="color: #888; font-size: 14px; margin: 0 0 30px;">${new Date().toLocaleString('en-US', { timeZone: 'America/New_York' })}</p>
            <a href="https://storyhunt-app.vercel.app/dashboard/contacts"
               style="display: inline-block; background: #ff0033; color: #fff; padding: 12px 24px; text-decoration: none; font-weight: bold; border-radius: 4px;">
                VIEW_ALL_CONTACTS
            </a>
        </div>`);
}

export async function OPTIONS() {
    return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}

export async function POST(req: NextRequest) {
    const isJson = (req.headers.get('content-type') ?? '').includes('application/json');
    const respond = (status: number, body: Record<string, unknown>) =>
        NextResponse.json(body, { status, headers: CORS_HEADERS });

    try {
        let fields: Record<string, unknown> | null;
        if (isJson) {
            fields = await readJson(req, 4_096);
        } else {
            fields = Object.fromEntries((await req.formData()).entries());
        }
        const email = normalizeEmail(fields?.email);
        if (!email) return respond(400, { error: 'A valid email is required' });
        const source = typeof fields?.source === 'string' && /^[a-z0-9_-]{1,40}$/i.test(fields.source) ? fields.source : 'website';

        const ip = clientIp(req);
        const tooMany = await limited(
            { name: 'signup_ip', key: ip, max: 10, windowSec: 3_600, durable: true },
            // Ceiling for the whole site: protects the sending reputation of the domain.
            { name: 'signup_total', key: 'all', max: 300, windowSec: 86_400, durable: true },
        );
        if (tooMany) return respond(429, { error: 'Too many requests. Please try again later.' });

        // Default to English: NYC market.
        const lang = (req.headers.get('accept-language') || '').toLowerCase().startsWith('es') ? 'es' as const : 'en' as const;
        const nowIso = new Date().toISOString();
        const { created, docs } = await findOrCreateContact(email, {
            lang, source, welcome_sent: true, welcome_sent_at: nowIso,
        });
        // Known only from an unfinished checkout: this is their real signup.
        const known = docs.map(d => d.data() ?? {});
        const firstSignup = created || known.every(c => !c.welcome_sent && !c.unsubscribed && !c.converted);

        if (firstSignup) {
            if (!created) await docs[0].ref.update({ welcome_sent: true, welcome_sent_at: nowIso, source, lang });
            const landing = LANDINGS.find(l => source.includes(l));
            const userAgent = req.headers.get('user-agent') || '';
            after(async () => {
                const { subject, html } = welcomeEmail(lang === 'en');
                await Promise.allSettled([
                    sendEmail({ to: email, subject, html }),
                    notifyTeam(email),
                    trackServer('Lead', { email, lang, client_ip_address: ip, client_user_agent: userAgent },
                        `https://storyhunt.city${landing ? `/${landing}` : ''}`),
                ]);
            });
        }

        // If it came from an HTML form, redirect to the success page
        if (!isJson) return NextResponse.redirect('https://storyhunt.city/success.html', 303);
        return respond(200, { success: true });
    } catch (err) {
        console.error('[contacts]', err);
        return respond(500, { error: 'We could not save your email. Please try again.' });
    }
}
