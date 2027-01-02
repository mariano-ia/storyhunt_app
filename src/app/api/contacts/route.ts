import { after, NextRequest, NextResponse } from 'next/server';
import { welcomeEmail } from '@/lib/email-templates';
import { trackServer } from '@/lib/analytics-server';
import { findOrCreateContact } from '@/lib/contacts';
import { escapeHtml } from '@/lib/html';
import { alertAdmins, sendEmail } from '@/lib/mailer';
import { limited } from '@/lib/rate-limit';
import { clientIp, normalizeEmail, readJson } from '@/lib/request';
import { canReceiveMail, looksLikeBrowser } from '@/lib/signup-filter';

// ─── POST /api/contacts ──────────────────────────────────────────────────────
// Newsletter signup. Accepts JSON (main.js, landings) and plain HTML forms (the
// ~500 static pages post straight here). Always answers the same whether the
// address was new or not, and never writes twice to the same person. Bots are
// turned away before anything is saved or sent (lib/signup-filter).

const CORS_HEADERS = {
    'Access-Control-Allow-Origin': 'https://storyhunt.city',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Accept',
};

const LANDINGS = ['secrets', 'intercepted', 'voicemail'];

// Says plainly that this is not a login: the previous wording ("New Signup",
// "NEW_HUNTER_DETECTED") read like a break-in alert.
function notifyTeam(email: string, source: string) {
    const when = new Date().toLocaleString('es-AR', { timeZone: 'America/New_York', dateStyle: 'long', timeStyle: 'short' });
    return alertAdmins(`StoryHunt: ${email} dejó su email en el sitio`, `
        <div style="font-family:sans-serif;max-width:640px;line-height:1.5">
            <p><strong>${escapeHtml(email)}</strong> dejó su email en el formulario público de StoryHunt.</p>
            <p>Es un contacto nuevo para la lista. <strong>No es un ingreso a tu cuenta</strong> y no hace falta que hagas nada.</p>
            <p style="color:#666">${when} (hora de Nueva York) · Origen: ${escapeHtml(source)}</p>
            <p><a href="https://storyhunt-app.vercel.app/dashboard/contacts">Ver los contactos</a></p>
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
        if (!looksLikeBrowser(req)) {
            console.warn('[contacts] bot refused: not a browser');
            return respond(403, { error: 'Please sign up from storyhunt.city' });
        }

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
        const tooMany = () => respond(429, { error: 'Too many requests. Please try again later.' });
        if (await limited({ name: 'signup_ip', key: ip, max: 10, windowSec: 3_600, durable: true })) return tooMany();

        if (!(await canReceiveMail(email))) {
            console.warn(`[contacts] refused: no mail server at ${email.split('@')[1]}`);
            return respond(400, { error: 'That email address cannot receive mail. Please check it.' });
        }

        // Ceiling for the whole site: protects the sending reputation of the domain.
        // Counted after the filter, so bots can't use it up.
        if (await limited({ name: 'signup_total', key: 'all', max: 300, windowSec: 86_400, durable: true })) return tooMany();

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
                    notifyTeam(email, source),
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
