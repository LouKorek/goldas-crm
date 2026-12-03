#!/usr/bin/env node
// The way back from migration 012 (contacts: club contacts and agency contacts), from a terminal.
// docs/runbooks.md ("Contacts: clubs and agencies, the way back") says when.
//
// Every contact 012 wrote loses kind and kindMigratedBy; each agent gets its
// clubName / clubId back from formerClubName / formerClubId. It marks
// migrations/012-contact-kinds 'reverted', so the next deploy of the new code
// runs the migration again.
//
// Usage:
//   FIREBASE_SERVICE_ACCOUNT_KEY='<json>' node scripts/reverse-contact-kinds.mjs [--apply]
//
// Without --apply it only reports what it would write.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const admin = require('firebase-admin');
const { firestoreStore } = require('../netlify/functions/lib/migrations/store.js');
const migration = require('../netlify/functions/lib/migrations/012-contact-kinds.js');

const apply = process.argv.includes('--apply');
if (!process.env.FIREBASE_SERVICE_ACCOUNT_KEY) { console.error('FIREBASE_SERVICE_ACCOUNT_KEY is required (the reverse reads the database even in a dry run).'); process.exit(2); }
admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_KEY)) });
const store = firestoreStore(admin.firestore(), admin);

const { report, writes } = await migration.reverse(store);
console.log(report.summary);
console.log(`${writes.length} writes to contacts.`);
if (!apply) { console.log('\nDry run. Add --apply to write them.'); process.exit(0); }

for (const [col, docId, data, merge] of writes) store.set(col, docId, data, merge !== false);
store.set('migrations', migration.id, { status: 'reverted', revertedAt: store.now(), error: null });
const n = await store.flush();
console.log(`Done: ${n} writes. migrations/${migration.id} is 'reverted'.`);
