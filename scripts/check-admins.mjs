// Lists who can use the dashboard, and every account that can sign in.
//   node scripts/check-admins.mjs
import { auth, db } from './_admin.mjs';

const admins = new Map((await db.collection('admins').get()).docs.map(d => [d.id, d.data()]));
const { users } = await auth.listUsers(1000);
for (const user of users) {
    const admin = admins.get(user.uid);
    console.log([user.uid, user.email, admin ? `ADMIN (${admin.status})` : 'no access', user.disabled ? 'disabled' : 'enabled'].join('  '));
    admins.delete(user.uid);
}
for (const id of admins.keys()) console.log(`WARNING: admins/${id} does not belong to any account — delete it.`);
