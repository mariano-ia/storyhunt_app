// Gives dashboard access to an account that already exists in Firebase Auth.
// Normal way: dashboard → Usuarios → Invitar. This is the emergency door, for
// when nobody can get in.
//
//   node scripts/add-admin.mjs person@example.com
import { auth, db } from './_admin.mjs';

const email = process.argv[2]?.trim().toLowerCase();
if (!email) {
    console.error('Usage: node scripts/add-admin.mjs <email>');
    process.exit(1);
}
const user = await auth.getUserByEmail(email);
// firestore.rules and verifyAuth() look the admin up by uid: the id matters.
await db.collection('admins').doc(user.uid).set(
    { email, status: 'active', invited_at: new Date().toISOString(), invited_by: 'script' },
    { merge: true },
);
if (user.disabled) await auth.updateUser(user.uid, { disabled: false });
console.log(`Done: ${user.uid} can use the dashboard.`);
