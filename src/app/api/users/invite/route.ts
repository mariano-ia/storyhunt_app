import { NextRequest, NextResponse } from 'next/server';
import { getAdminAuth, getAdminDb, verifyAuth } from '@/lib/firebase-admin';
import { escapeHtml, safeUrl } from '@/lib/html';
import { sendEmail } from '@/lib/mailer';
import { fail, normalizeEmail, readJson } from '@/lib/request';

// ─── /api/users/invite ───────────────────────────────────────────────────────
// Manages who can use the dashboard. An admin is a document in `admins` whose
// id is the Firebase uid. Every method requires being an admin already.

export async function GET(req: NextRequest) {
    if (!(await verifyAuth(req))) return fail(401, 'No autorizado');
    const snap = await getAdminDb().collection('admins').get();
    const admins = snap.docs.map(d => {
        const { email, status, invited_at } = d.data();
        return { id: d.id, email, status, invited_at };
    });
    return NextResponse.json({ admins }, { headers: { 'Cache-Control': 'private, no-store' } });
}

export async function POST(req: NextRequest) {
    const inviter = await verifyAuth(req);
    if (!inviter) return fail(401, 'No autorizado');

    const email = normalizeEmail((await readJson(req, 1_024))?.email);
    if (!email) return fail(400, 'Email inválido');

    try {
        const auth = getAdminAuth();
        const existing = await auth.getUserByEmail(email).catch(() => null);
        const uid = existing?.uid ?? (await auth.createUser({ email })).uid;

        const ref = getAdminDb().collection('admins').doc(uid);
        if ((await ref.get()).exists) return fail(409, 'Esa persona ya tiene acceso.');
        // Someone could have registered this address before being invited: a
        // password we didn't set must not open the dashboard.
        if (existing) {
            await auth.updateUser(uid, { disabled: false, password: crypto.randomUUID() + crypto.randomUUID() });
            await auth.revokeRefreshTokens(uid);
        }

        const link = await auth.generatePasswordResetLink(email);
        await ref.set({ email, status: 'invited', invited_at: new Date().toISOString(), invited_by: inviter.uid });

        const sent = await sendEmail({
            to: email,
            unsubscribe: false,
            subject: 'Acceso al panel de StoryHunt',
            html: `
                <div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:24px;line-height:1.6">
                    <p>${escapeHtml(inviter.email)} te dio acceso al panel de StoryHunt.</p>
                    <p><a href="${safeUrl(link)}" style="display:inline-block;background:#7C3AED;color:#fff;padding:12px 24px;border-radius:8px;text-decoration:none">Elegir mi contraseña</a></p>
                    <p>Después entrá en <a href="https://storyhunt-app.vercel.app/login">storyhunt-app.vercel.app/login</a>.</p>
                    <p style="color:#666;font-size:13px">Si no esperabas este email, ignoralo.</p>
                </div>`,
        });
        if (!sent) return fail(502, 'La persona quedó habilitada, pero no se pudo enviar el email. Pedile que use "olvidé mi contraseña".');
        return NextResponse.json({ success: true });
    } catch (err) {
        console.error('[users/invite]', err);
        return fail(500, 'No se pudo enviar la invitación.');
    }
}

export async function DELETE(req: NextRequest) {
    const admin = await verifyAuth(req);
    if (!admin) return fail(401, 'No autorizado');

    const uid = (await readJson(req, 1_024))?.uid;
    if (typeof uid !== 'string' || !/^[A-Za-z0-9]{1,128}$/.test(uid)) return fail(400, 'Usuario inválido');
    if (uid === admin.uid) return fail(400, 'No podés quitarte el acceso a vos mismo.');

    try {
        await getAdminDb().collection('admins').doc(uid).delete();
        await getAdminAuth().updateUser(uid, { disabled: true }).catch(() => { /* account already gone */ });
        await getAdminAuth().revokeRefreshTokens(uid).catch(() => { });
        return NextResponse.json({ success: true });
    } catch (err) {
        console.error('[users/revoke]', err);
        return fail(500, 'No se pudo quitar el acceso.');
    }
}
