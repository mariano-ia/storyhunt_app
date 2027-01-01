// Firebase Admin for the scripts in this folder. Credentials come from .env.local
// (FIREBASE_SERVICE_ACCOUNT_KEY). Never print them.
import fs from 'node:fs';
import path from 'node:path';
import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

const envFile = path.join(import.meta.dirname, '..', '.env.local');
const line = fs.readFileSync(envFile, 'utf8').match(/^FIREBASE_SERVICE_ACCOUNT_KEY=(.*)$/m)?.[1];
if (!line) throw new Error('FIREBASE_SERVICE_ACCOUNT_KEY is missing in .env.local');
const json = line.replace(/\\"/g, '"');
const field = name => json.match(new RegExp(`"${name}"\\s*:\\s*"([^"]+)"`))?.[1] ?? '';

if (!getApps().length) {
    initializeApp({
        credential: cert({
            projectId: field('project_id'),
            clientEmail: field('client_email'),
            privateKey: field('private_key').replace(/\\+n/g, '\n'),
        }),
    });
}

export const db = getFirestore();
export const auth = getAuth();
