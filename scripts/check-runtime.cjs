// Runs after every build (npm postbuild). Vercel's Node does not allow require()
// of ES modules, but a local Node does: a dependency that needs it works here and
// takes the whole API down there. This makes the build fail instead.
const { execFileSync } = require('node:child_process');
const modules = ['firebase-admin/app', 'firebase-admin/auth', 'firebase-admin/firestore', 'stripe', 'resend', '@vercel/blob'];
execFileSync(process.execPath, ['--no-experimental-require-module', '-e', modules.map(m => `require(${JSON.stringify(m)})`).join(';')], { stdio: 'inherit' });
console.log('✓ Server dependencies load under Vercel\'s runtime');
