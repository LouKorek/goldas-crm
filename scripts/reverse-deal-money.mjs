#!/usr/bin/env node
// The way back from migration 011 (deal money on deal_money/{id}), from a terminal.
// docs/runbooks.md ("Deal money: the way back") says when and in what order.
//
// It puts each deal_money document's money back on its deal and each audit
// row's values back from deal_money_audit, and marks migrations/011-deal-money
// 'reverted' (and reverted: true) so the next deploy of the new code runs the
// migration again, with the deal's value winning over the deal_money left in
// place (what was edited during the rollback is kept; the old value is saved
// in deal_money_audit). deal_money and deal_money_audit are left as they are.
//
// Usage:
//   FIREBASE_SERVICE_ACCOUNT_KEY='<json>' node scripts/reverse-deal-money.mjs [--apply]
//
// Without --apply it only reports what it would write.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const admin = require('firebase-admin');
const { firestoreStore } = require('../netlify/functions/lib/migrations/store.js');
const migration = require('../netlify/functions/lib/migrations/011-deal-money.js');

const apply = process.argv.includes('--apply');
if (!process.env.FIREBASE_SERVICE_ACCOUNT_KEY) { console.error('FIREBASE_SERVICE_ACCOUNT_KEY is required (the reverse reads the database even in a dry run).'); process.exit(2); }
admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_KEY)) });
const store = firestoreStore(admin.firestore(), admin);

const { report, writes } = await migration.reverse(store);
console.log(report.summary);
console.log(`${writes.length} writes (${writes.filter((w) => w[0] === 'deals').length} deals, ${writes.filter((w) => w[0] === 'audit').length} audit rows).`);
if (!apply) { console.log('\nDry run. Add --apply to write them.'); process.exit(0); }

for (const [col, docId, data, merge] of writes) store.set(col, docId, data, merge !== false);
store.set('migrations', migration.id, { status: 'reverted', reverted: true, revertedAt: store.now(), error: null });
const n = await store.flush();
console.log(`Done: ${n} writes. migrations/${migration.id} is 'reverted'.`);
