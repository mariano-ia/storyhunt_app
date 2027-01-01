// ─── Access control for paid experiences ─────────────────────────────────────
//
// Single place that decides whether someone may play. Every player endpoint
// goes through here, so the paywall lives on the server and not in the browser.

import type { DocumentReference } from 'firebase-admin/firestore';
import { getAdminDb, verifyAuth } from './firebase-admin';
import type { AccessToken, UserSession } from './types';

export type AccessDenial = 'blocked' | 'invalid' | 'expired' | 'used' | 'refunded';

export const DENIALS: Record<AccessDenial, { status: number; error: string }> = {
    blocked: { status: 402, error: 'This experience needs a ticket.' },
    invalid: { status: 404, error: 'This access link is not valid.' },
    expired: { status: 403, error: 'This access link has expired.' },
    used: { status: 403, error: 'This access link has already been used the maximum number of times.' },
    refunded: { status: 403, error: 'This purchase was refunded, so the link is no longer active.' },
};

/** Days a customer has to play, counted from the moment the walk really starts. */
export const ACTIVATION_DAYS = 30;

// SH- + 6 chars (first tokens ever issued), 8 (2026) or 12 (current).
const SH_TOKEN_RE = /^SH-[A-HJ-NP-Z2-9]{6,16}$/;
const STRIPE_SESSION_RE = /^cs_(live|test)_[A-Za-z0-9]{10,200}$/;

export const isStripeSessionId = (raw: unknown): raw is string => typeof raw === 'string' && STRIPE_SESSION_RE.test(raw);

export interface FoundToken {
    ref: DocumentReference;
    token: AccessToken;
}

/** Looks a token up by its SH- code, or by the Stripe session that paid for it. */
export async function findAccessToken(raw: unknown): Promise<FoundToken | null> {
    if (typeof raw !== 'string') return null;
    const field = SH_TOKEN_RE.test(raw) ? 'token' : isStripeSessionId(raw) ? 'stripe_session_id' : null;
    if (!field) return null;
    const snap = await getAdminDb().collection('access_tokens').where(field, '==', raw).limit(1).get();
    if (snap.empty) return null;
    const doc = snap.docs[0];
    return { ref: doc.ref, token: { ...doc.data(), id: doc.id } as AccessToken };
}

/** Why this token can't open the experience, or null. The use cap is checked when starting. */
export function denialFor(token: AccessToken, experienceId?: string): AccessDenial | null {
    if (experienceId && token.experience_id !== experienceId) return 'invalid';
    if (token.status === 'refunded') return 'refunded';
    if (token.status === 'expired' || !(new Date(token.expires_at) > new Date())) return 'expired';
    return null;
}

export type TokenCheck = { ok: true; found: FoundToken } | { ok: false; denial: AccessDenial };

export async function checkToken(raw: unknown, experienceId?: string): Promise<TokenCheck> {
    if (!raw) return { ok: false, denial: 'blocked' };
    const found = await findAccessToken(raw);
    if (!found) return { ok: false, denial: 'invalid' };
    const denial = denialFor(found.token, experienceId);
    return denial ? { ok: false, denial } : { ok: true, found };
}

/** For endpoints used by both the player and the dashboard preview. Returns who is calling, or why not. */
export async function authorizePlayer(
    req: Request,
    rawToken: unknown,
    experienceId: string,
): Promise<{ ok: true; callerId: string } | { ok: false; denial: AccessDenial }> {
    if (req.headers.get('authorization')) {
        const admin = await verifyAuth(req);
        if (admin) return { ok: true, callerId: `admin:${admin.uid}` };
    }
    const check = await checkToken(rawToken, experienceId);
    return check.ok ? { ok: true, callerId: check.found.ref.id } : check;
}

export function ownsSession(token: AccessToken, session: { access_token?: string }): boolean {
    return !!session.access_token
        && (session.access_token === token.token || session.access_token === token.stripe_session_id);
}

/**
 * Walk this customer can pick up again: in progress, or saved for when they
 * reach NYC. The one started on this device wins; otherwise the latest one,
 * except for admin passes, which several testers share.
 */
export async function findResumableSession(token: AccessToken, deviceSessionId?: unknown): Promise<UserSession | null> {
    const sessions = getAdminDb().collection('user_sessions');
    const keys = [token.token, token.stripe_session_id].filter((k): k is string => !!k);
    const snap = await sessions.where('access_token', 'in', keys).get();
    const open = snap.docs
        .map(d => ({ ...d.data(), id: d.id }) as UserSession)
        .filter(s => s.experience_id === token.experience_id
            && (s.status === 'in_progress' || s.status === 'awaiting_arrival'))
        .sort((a, b) => (b.started_at || '').localeCompare(a.started_at || ''));
    return open.find(s => s.id === deviceSessionId)
        ?? (token.source === 'admin_pass' ? null : open[0] ?? null);
}

const maskEmail = (email: string) => email.replace(/^(.{1,2})[^@]*(@.*)$/, '$1***$2');

/** The part of a token its holder may see. Never the full email or internal ids. */
export function toPublicToken(token: AccessToken) {
    return {
        token: token.token,
        experience_id: token.experience_id,
        lang: token.lang === 'es' ? 'es' as const : 'en' as const,
        email: token.email ? maskEmail(token.email) : '',
        expires_at: token.expires_at,
    };
}
export type PublicToken = ReturnType<typeof toPublicToken>;
