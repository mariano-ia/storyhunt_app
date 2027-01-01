import { NextRequest, NextResponse } from 'next/server';
import { FieldValue } from 'firebase-admin/firestore';
import { getAdminDb, adminCreateSession, verifyAuth } from '@/lib/firebase-admin';
import { checkToken, DENIALS, findResumableSession } from '@/lib/access';
import { getExperienceBundle, toPlayerPayload } from '@/lib/experience-data';
import { limited } from '@/lib/rate-limit';
import { clientIp, DOC_ID_RE, fail, readJson } from '@/lib/request';

// ─── POST /api/play/[id]/start ───────────────────────────────────────────────
// The only way to get a story out of the database.
//   { token, lang, session_id? } → player: checks the token, creates or resumes
//                        the session, counts the use and returns the story.
//   { preview: true }  → dashboard preview: needs a signed-in admin. Creates no
//                        session and consumes nothing.

const NO_STORE = { headers: { 'Cache-Control': 'private, no-store' } };

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
    const { id } = await params;
    const body = await readJson(req);
    if (!body || !DOC_ID_RE.test(id)) return fail(400, 'Invalid request');

    const tooMany = await limited({ name: 'play_start', key: clientIp(req), max: 30, windowSec: 600 });
    if (tooMany) return tooMany;

    try {
        if (body.preview === true) {
            if (!(await verifyAuth(req))) return fail(401, 'Sign in to the dashboard to preview.', 'admin_required');
            const bundle = await getExperienceBundle(id, true);
            if (!bundle) return fail(404, 'Experience not found', 'not_found');
            return NextResponse.json({ ...toPlayerPayload(bundle), session: null }, NO_STORE);
        }

        const access = await checkToken(body.token, id);
        if (!access.ok) {
            const { status, error } = DENIALS[access.denial];
            return fail(status, error, access.denial);
        }
        const { ref, token } = access.found;

        const [bundle, open] = await Promise.all([getExperienceBundle(id), findResumableSession(token, body.session_id)]);
        if (!bundle) return fail(404, 'Experience not found', 'not_found');

        // Going back to a walk that was already started never costs a use.
        if (!open) {
            const uses = (token.times_used ?? 0) + 1;
            const max = token.max_uses ?? 20;
            if (uses > max) return fail(DENIALS.used.status, DENIALS.used.error, 'used');
            await ref.update({
                times_used: FieldValue.increment(1),
                used_at: new Date().toISOString(),
                ...(uses === max ? { status: 'used' } : {}),
            });
        } else if (open.status !== 'in_progress') {
            await getAdminDb().collection('user_sessions').doc(open.id).update({ status: 'in_progress' });
        }

        const session = open
            ? { id: open.id, in_nyc: open.in_nyc ?? null, current_step: open.current_step ?? 0 }
            : {
                id: await adminCreateSession({
                    experience_id: id,
                    email: token.email,
                    lang: body.lang === 'es' ? 'es' : 'en',
                    total_steps: bundle.steps.length,
                    access_token: token.token,
                }),
                in_nyc: null,
                current_step: 0,
            };

        return NextResponse.json({ ...toPlayerPayload(bundle), session }, NO_STORE);
    } catch (err) {
        console.error('[play/start]', err);
        return fail(500, 'We could not load the experience. Please try again.');
    }
}
