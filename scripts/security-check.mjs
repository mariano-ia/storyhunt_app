// Tries the attacks that used to work (or nearly) and checks that they fail.
// Everything here is anonymous and harmless: it asks, it must be told no.
//
//   node scripts/security-check.mjs                      → production
//   ABM_URL=http://localhost:3000 node scripts/security-check.mjs
const APP = process.env.ABM_URL || 'https://storyhunt-app.vercel.app';
const WEB = process.env.WEB_URL || 'https://storyhunt.city';
const PROJECT = process.env.FIREBASE_PROJECT || 'storyhunt-platform-961ec';
const EXPERIENCE = process.env.EXPERIENCE_ID || '4qtIlakWYLhoCJzzMWQT';
const FIRESTORE = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;
const DOC = `${APP}/api/experiences/${EXPERIENCE}`;
const live = !APP.includes('localhost');

const json = (method, body, headers = {}) => ({ method, headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
const FAKE_LOGIN = { Authorization: 'Bearer eyJhbGciOiJub25lIn0.eyJzdWIiOiJ4In0.' };

// [what the attacker tries, url, request, statuses that mean "refused"]
const attacks = [
    ['play without paying', `${APP}/api/play/${EXPERIENCE}/start`, json('POST', {}), [402]],
    ['play with an invented token', `${APP}/api/play/${EXPERIENCE}/start`, json('POST', { token: 'SH-AAAAAAAA' }), [404]],
    ['play claiming to be the editor', `${APP}/api/play/${EXPERIENCE}/start`, json('POST', { preview: true }), [401]],
    ['play with a forged login', `${APP}/api/play/${EXPERIENCE}/start`, json('POST', { preview: true }, FAKE_LOGIN), [401, 403]],
    ['use our AI for free', `${DOC}/preview`, json('POST', { userMessage: 'hi', stepIndex: 0 }), [401, 402]],
    ['read the full script', DOC, {}, [404, 405]],
    ['read the steps', `${DOC}/steps`, {}, [404, 405]],
    ['list customer sessions', `${APP}/api/sessions`, {}, [404, 405]],
    ['find a session by email', `${APP}/api/sessions/find`, json('POST', { email: 'a@example.com' }), [404, 405]],
    ['change someone else\'s session', `${APP}/api/sessions/update`, json('POST', { id: 'x', status: 'completed' }), [400, 401, 402, 403, 404]],
    ['issue an access pass', `${APP}/api/access/issue`, json('POST', { experience_id: EXPERIENCE }), [401]],
    ['redeem an invented purchase', `${APP}/api/access/verify`, json('POST', { token: `cs_live_${'a'.repeat(40)}` }), [404]],
    ['invite themselves as admin', `${APP}/api/users/invite`, json('POST', { email: 'a@example.com' }), [401]],
    ['list the admins', `${APP}/api/users/invite`, {}, [401]],
    ['create a coupon', `${APP}/api/coupons/sync`, json('POST', { code: 'FREE' }), [401]],
    ['publish an experience', `${APP}/api/experiences/publish`, json('POST', { experienceId: EXPERIENCE }), [401]],
    ['generate stories with our AI', `${APP}/api/ai-stories/generate`, json('POST', { prompt: 'x' }), [401]],
    ['read the sales funnel', `${APP}/api/dashboard/funnel?days=7`, {}, [401]],
    ['read the campaigns', `${APP}/api/campaigns`, {}, [401]],
    ['read the reconciliation', `${APP}/api/ops/reconcile`, {}, [401]],
    ['run a scheduled task', `${APP}/api/cron/security-watch`, {}, [401]],
    ['send the marketing emails', `${APP}/api/cron/nurturing`, {}, [401]],
    ['fake a Stripe payment', `${APP}/api/stripe/webhook`, json('POST', { type: 'checkout.session.completed' }), [400]],
    ['fake a Bokun booking', `${APP}/api/bokun/webhook?token=wrong`, json('POST', { id: 1 }), [401, 503]],
    ['sign up from a script', `${APP}/api/contacts`, json('POST', { email: 'bot@storyhunt-check.invalid' }), [403]],
    ['sign up with an address that can\'t get mail', `${APP}/api/contacts`, json('POST', { email: 'bot@storyhunt-check.invalid' }, { Origin: WEB }), [400]],
    ['buy an unknown experience', `${APP}/api/checkout`, json('POST', { experience_id: 'nope' }), [404]],
    ['use an invented coupon', `${APP}/api/checkout`, json('POST', { experience_id: EXPERIENCE, coupon_code: 'NOPE-NOPE' }), [400, 404]],
    ...['reconcile', 'dump', 'env', 'sessions'].map(name => [`open debug/${name}`, `${APP}/api/debug/${name}`, {}, [404]]),
];
if (live) {
    for (const name of ['experiences', `experiences/${EXPERIENCE}/steps`, 'access_tokens', 'contacts', 'sales', 'user_sessions', 'interactions',
        'discount_coupons', 'admins', 'events', 'stripe_events', 'bokun_events', 'rate_limits', 'security_state', 'cron_runs']) {
        attacks.push([`read ${name.replace(EXPERIENCE, '…')} straight from the database`, `${FIRESTORE}/${name}?pageSize=1`, {}, [403]]);
    }
    for (const name of ['experiences', 'discount_coupons', 'admins', 'access_tokens']) {
        attacks.push([`write into ${name}`, `${FIRESTORE}/${name}`, json('POST', { fields: {} }), [403]]);
    }
    for (const file of ['generate-reels-branded.py', 'publish-today.py', 'seo-pipeline/publish.log', 'social-calendar.json', 'board', 'CLAUDE.md', '.git/config']) {
        attacks.push([`open internal file ${file}`, `${WEB}/${file}`, {}, [404]]);
    }
}

let failures = 0;
const report = (ok, name, detail) => {
    if (!ok) failures++;
    console.log(`  ${ok ? '✓' : '✗'}  ${name.padEnd(62)} ${detail}`);
};

console.log(`\nAttacks that must be refused — ${APP}`);
const results = await Promise.all(attacks.map(async ([name, url, init, refused]) => {
    try {
        const res = await fetch(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(20_000) });
        return [refused.includes(res.status), name, String(res.status)];
    } catch (err) {
        return [false, name, String(err.cause?.code ?? err.name)];
    }
}));
results.forEach(row => report(...row));

console.log('\nWhat the public API shows');
const catalog = await fetch(`${APP}/api/public/experiences`).then(r => r.text());
report(!/llm_api_key|narrator_personality|message_to_send/.test(catalog), 'the catalog does not include the script or keys', `${catalog.length} bytes`);

console.log(failures ? `\n${failures} attack(s) were NOT refused.\n` : '\nAll refused.\n');
process.exit(failures ? 1 : 0);
