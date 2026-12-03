// Video harness only: 'firebase/auth' with no network. The demo user is always
// signed in (dev/mock-firebase-demo.js); sign-in pop-ups answer "cancelled".
export class GoogleAuthProvider {
  constructor() { this.providerId = 'google.com'; }
  addScope() { return this; }
  setCustomParameters() { return this; }
  static credentialFromResult() { return { accessToken: 'demo' }; }
}
const cancelled = async () => { const e = new Error('Not available in the demo.'); e.code = 'auth/popup-closed-by-user'; throw e; };
export const getAuth = () => ({ currentUser: null });
export const onAuthStateChanged = (auth, cb) => { setTimeout(() => cb(auth?.currentUser || null), 0); return () => {}; };
export const signOut = async () => {};
export const signInWithPopup = cancelled;
export const reauthenticateWithPopup = cancelled;
export const signInWithRedirect = cancelled;
export const getRedirectResult = async () => null;
export const setPersistence = async () => {};
export const browserLocalPersistence = {};
