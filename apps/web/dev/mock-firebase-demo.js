// Video harness only (vite.video.config.js puts this in place of src/lib/firebase.js):
// no Firebase app at all. `db` is the in-page Firestore of dev/mock-firestore-demo.js
// and `auth` a signed-in stand-in for the demo user, so nothing reaches a server.
import { getFirestore } from 'firebase/firestore';
import { DEMO_USER, DEMO_TEAM } from './fixtures-demo.js';

export const db = getFirestore();
export const auth = {
  currentUser: { email: DEMO_USER.email, displayName: DEMO_USER.name, uid: 'demo-owner', getIdToken: async () => 'demo-token' },
  onAuthStateChanged: (cb) => { setTimeout(() => cb(auth.currentUser), 0); return () => {}; },
  signOut: async () => {},
};
export const googleProvider = { providerId: 'google.com', addScope: () => {}, setCustomParameters: () => {} };
if (typeof window !== 'undefined') window.GA_TOKEN = async () => 'demo-token';

// The owner of this demo agency (always admin), and the team as the old seed listed it.
export const OWNER_EMAIL = DEMO_USER.email;
export const USERS = Object.fromEntries(DEMO_TEAM.map((u) => [u.email, { name: u.name, role: u.role }]));
export const ALLOWED_EMAILS = Object.keys(USERS);
