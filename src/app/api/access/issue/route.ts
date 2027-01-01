import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb, verifyAuth } from '@/lib/firebase-admin';
import { getExperienceDoc } from '@/lib/experience-data';
import { generateAccessToken } from '@/lib/fulfillment';
import { DOC_ID_RE, fail, readJson } from '@/lib/request';

// ─── POST /api/access/issue ──────────────────────────────────────────────────
// Creates a pass so an admin can share an experience (testers, press, support)
// without a purchase: 7 days, 10 uses. Shows up in access_tokens with
// source 'admin_pass' and who issued it.

const PASS_DAYS = 7;
const PASS_USES = 10;

export async function POST(req: NextRequest) {
    const admin = await verifyAuth(req);
    if (!admin) return fail(401, 'No autorizado');

    const body = await readJson(req, 1_024);
    const experienceId = body?.experience_id;
    if (typeof experienceId !== 'string' || !DOC_ID_RE.test(experienceId)) return fail(400, 'experience_id requerido');

    try {
        if (!(await getExperienceDoc(experienceId))) return fail(404, 'Experiencia no encontrada');

        const lang = body?.lang === 'es' ? 'es' : 'en';
        const token = generateAccessToken();
        const now = new Date();
        const expiresAt = new Date(now.getTime() + PASS_DAYS * 86_400_000).toISOString();
        await getAdminDb().collection('access_tokens').add({
            token,
            experience_id: experienceId,
            lang,
            email: '',
            max_uses: PASS_USES,
            times_used: 0,
            status: 'active',
            source: 'admin_pass',
            issued_by: admin.uid,
            expires_at: expiresAt,
            activated_at: now.toISOString(), // fixed expiry: doesn't extend when used
            first_used_at: now.toISOString(),
            created_at: now.toISOString(),
        });
        return NextResponse.json({
            url: `https://storyhunt.city/play/${experienceId}?lang=${lang}&token=${token}`,
            expires_at: expiresAt,
            max_uses: PASS_USES,
        });
    } catch (err) {
        console.error('[access/issue]', err);
        return fail(500, 'No se pudo crear el pase');
    }
}
