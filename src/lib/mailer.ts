// ─── Outgoing email ──────────────────────────────────────────────────────────
// Every email leaves through sendEmail(). The Resend SDK does not throw on API
// errors (it returns { error }), so callers must look at the boolean result.

import { Resend } from 'resend';
import { getAdminDb } from './firebase-admin';

let client: Resend | null = null;

export interface Email {
    to: string | string[];
    subject: string;
    html: string;
    from?: string;
    /** Adds the unsubscribe headers. Off only for internal alerts. */
    unsubscribe?: boolean;
}

export async function sendEmail({ to, subject, html, from, unsubscribe = true }: Email): Promise<boolean> {
    const key = process.env.RESEND_API_KEY;
    if (!key) {
        console.error('[mailer] RESEND_API_KEY not configured');
        return false;
    }
    client ??= new Resend(key);

    for (let attempt = 1; attempt <= 3; attempt++) {
        try {
            const { error } = await client.emails.send({
                from: from || 'StoryHunt <hello@storyhunt.city>',
                replyTo: 'hello@storyhunt.city',
                to,
                subject,
                html,
                ...(unsubscribe ? {
                    headers: {
                        // One-click unsubscribe (RFC 8058) is a POST made by Gmail/Outlook, so the
                        // URL is the API. Opened in a browser it leads to the confirmation page.
                        'List-Unsubscribe': `<mailto:hello@storyhunt.city?subject=unsubscribe>, <https://storyhunt.city/api/unsubscribe?email=${encodeURIComponent(String(to))}>`,
                        'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
                    },
                } : {}),
            });
            if (!error) return true;
            console.error(`[mailer] attempt ${attempt} failed: ${error.name} ${error.message}`);
            if (error.name !== 'rate_limit_exceeded' && error.name !== 'internal_server_error' && error.name !== 'application_error') return false;
        } catch (err) {
            console.error(`[mailer] attempt ${attempt} threw:`, err);
        }
        if (attempt < 3) await new Promise(r => setTimeout(r, attempt * 800));
    }
    return false;
}

/** Internal alert: goes to NOTIFICATION_EMAIL, or to every active dashboard admin when it is not set. */
export async function alertAdmins(subject: string, html: string): Promise<boolean> {
    let to = process.env.NOTIFICATION_EMAIL ? [process.env.NOTIFICATION_EMAIL] : [];
    if (to.length === 0) {
        const snap = await getAdminDb().collection('admins').where('status', '==', 'active').get();
        to = snap.docs.map(d => d.data().email as string).filter(Boolean);
    }
    if (to.length === 0) return false;
    return sendEmail({ to, subject, html, from: 'StoryHunt Ops <hello@storyhunt.city>', unsubscribe: false });
}
