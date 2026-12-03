// Video harness stand-in for data/website: Golda connected to the agency
// website, with her last card updates.
const H = 3600e3;
const DOC = {
  connection: { ok: true, at: Date.now() - 2 * H, why: '', waitingForPanel: false, serviceEmail: 'golda@gold-as-demo.iam.gserviceaccount.com' }, playerCount: 14,
  recent: [
    { id: 'w3', at: Date.now() - 3 * H, by: 'Lou Korek', lines: ['Eden Malka: caps "3" → "4"'], undoOf: null, undone: false },
    { id: 'w2', at: Date.now() - 27 * H, by: 'Maya Adler', lines: ['new card: Emma Lindqvist | Hammarby IF | AM | born 2002 | Right foot | Sweden'], undoOf: null, undone: false },
    { id: 'w1', at: Date.now() - 50 * H, by: 'Lou Korek', lines: ['Tomás Ferreira: club "FC Porto B" → "Maccabi Tel Aviv"'], undoOf: null, undone: false },
  ],
};
export const WEBSITE_URL = 'https://gold-as.com';
export const listenWebsite = (cb) => { const id = setTimeout(() => cb(DOC), 50); return () => clearTimeout(id); };
export const checkWebsite = async () => DOC.connection;
