// Video harness: every route of src/App.jsx inside the real shell, on a
// fictional agency book (dev/fixtures-demo.js), for recording the product tour.
// vite.video.config.js serves it on port 3200; nothing reaches a server:
// Firestore is in this page's memory (dev/mock-firestore-demo.js), the
// Netlify functions answer from dev/mock-api-demo.js, and any fetch to
// another site is refused below.
//
//   http://127.0.0.1:3200/dev/video.html?path=/home/today&lang=en&theme=light
//     path   any app route (default /home/today)
//     lang   en (default) | he | ar      theme  light (default) | dark
//     role   admin (default) | manager | viewer
import React, { Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Routes, Route, Navigate } from 'react-router-dom';
import '../src/index.css';
import '../src/theme.css';
import Layout from 'components/layout/Layout';
import ErrorBoundary from 'components/ErrorBoundary';
import { ToastProvider } from 'components/ui/UI';
import { RoleContext } from 'lib/roleContext';
import { setSessionAccess } from 'lib/db';
import { applyTheme } from 'lib/theme';
import { DEMO_USER, DEMO_TEAM } from './fixtures-demo.js';

const q = new URLSearchParams(location.search);

// No call leaves the page: the app's own functions are answered by
// dev/mock-api-demo.js, and anything addressed to another site (club logos,
// map tiles) is refused, so the screens show their offline fallbacks.
const realFetch = window.fetch.bind(window);
window.fetch = (input, init) => {
  const url = String(typeof input === 'string' ? input : input?.url || '');
  if (/^(data|blob):/.test(url)) return realFetch(input, init);
  const u = new URL(url, location.href);
  if (u.origin === location.origin && !u.pathname.startsWith('/.netlify/')) return realFetch(input, init);
  return Promise.resolve(new Response(JSON.stringify({ error: 'offline (video harness)' }), { status: 503, headers: { 'Content-Type': 'application/json' } }));
};

const Home = lazy(() => import('pages/Home'));
const Players = lazy(() => import('pages/Players'));
const Pipeline = lazy(() => import('pages/Pipeline'));
const Requirements = lazy(() => import('pages/Requirements'));
const Matches = lazy(() => import('pages/Matches'));
const Contacts = lazy(() => import('pages/Contacts'));
const Notifications = lazy(() => import('pages/Notifications'));
const Team = lazy(() => import('pages/Team'));
const Tasks = lazy(() => import('pages/Tasks'));
const TmWatch = lazy(() => import('pages/TmWatch'));
const Social = lazy(() => import('pages/Social'));
const Clubs = lazy(() => import('pages/Clubs'));
const RecycleBin = lazy(() => import('pages/RecycleBin'));
const Migrations = lazy(() => import('pages/Migrations'));
const Player360 = lazy(() => import('pages/Player360'));
const Golda = lazy(() => import('pages/Golda'));
const Deals = lazy(() => import('pages/Deals'));
const Finance = lazy(() => import('pages/Finance'));
const Calendar = lazy(() => import('pages/Calendar'));
const Admin = lazy(() => import('pages/Admin'));
const DesignSystem = lazy(() => import('pages/DesignSystem'));
const FifaCalculator = lazy(() => import('pages/FifaCalculator'));
const TransferWindows = lazy(() => import('pages/TransferWindows'));
const FifaLibrary = lazy(() => import('pages/FifaLibrary'));
const Eligibility = lazy(() => import('pages/Eligibility'));
const DealSimulator = lazy(() => import('pages/DealSimulator'));
const ProspectRanking = lazy(() => import('pages/ProspectRanking'));
const CommissionForecast = lazy(() => import('components/finance/CommissionForecast'));
const PlayerPage = lazy(() => import('pages/PlayerPage'));
const SignPage = lazy(() => import('pages/SignPage'));

applyTheme(q.get('theme') === 'dark' ? 'dark' : 'light');

// The signed-in person: the agency's owner (admin) unless ?role= asks for a team member.
const asRole = ['manager', 'viewer'].includes(q.get('role')) ? q.get('role') : 'admin';
const person = asRole === 'admin' ? DEMO_USER : DEMO_TEAM.find((u) => u.role === asRole) || DEMO_USER;
const access = { email: person.email, name: person.name, role: asRole };
setSessionAccess(access);
const role = { ...access, canEdit: asRole !== 'viewer', isAdmin: asRole === 'admin', canDelete: asRole === 'admin' };
const admin = (el) => (asRole === 'admin' ? el : <Navigate to="/home" replace />);

const App = () => (
  <ErrorBoundary>
    <RoleContext.Provider value={role}>
      <MemoryRouter initialEntries={[q.get('path') || '/home/today']}>
        <ToastProvider />
        <Suspense fallback={null}>
          <Routes>
            <Route path="/" element={<Layout user={{ email: person.email, displayName: person.name }} />}>
              <Route index element={<Navigate to="/home" replace />} />
              <Route path="home" element={<Home />} />
              <Route path="home/:tab" element={<Home />} />
              <Route path="dashboard" element={<Navigate to="/home/snapshot" replace />} />
              <Route path="golda" element={<Golda />} />
              <Route path="social" element={<Social />} />
              <Route path="players" element={<Players />} />
              <Route path="players/:id" element={<Player360 />} />
              <Route path="matches" element={<Matches />} />
              <Route path="calendar" element={<Calendar />} />
              <Route path="market" element={<Navigate to="/market/prospects" replace />} />
              <Route path="market/prospects" element={<Pipeline />} />
              <Route path="market/requirements" element={<Requirements />} />
              <Route path="market/deals" element={<Deals />} />
              <Route path="requirements" element={<Navigate to="/market/requirements" replace />} />
              <Route path="clubs" element={<Clubs />} />
              <Route path="clubs/:id" element={<Clubs />} />
              <Route path="recycle" element={<RecycleBin />} />
              <Route path="finance" element={admin(<Finance />)} />
              <Route path="finance/forecast" element={admin(<CommissionForecast />)} />
              <Route path="admin" element={admin(<Admin />)} />
              <Route path="admin/design" element={admin(<DesignSystem />)} />
              <Route path="admin/:tab" element={admin(<Admin />)} />
              <Route path="admin/migrations" element={admin(<Migrations />)} />
              <Route path="contacts" element={<Contacts />} />
              <Route path="contacts/:tab" element={<Contacts />} />
              {['men', 'women', 'youth', 'jewish'].map((c) => <Route key={c} path={`pipeline/${c}`} element={<Pipeline category={c} />} />)}
              <Route path="pipeline/jewish/tm-watch" element={<Navigate to="/scouting/tm-watch" replace />} />
              <Route path="scouting" element={<Navigate to="/scouting/tm-watch" replace />} />
              <Route path="scouting/tm-watch" element={<TmWatch />} />
              <Route path="scouting/ranking" element={<ProspectRanking />} />
              <Route path="fifa" element={<Navigate to="/fifa/windows" replace />} />
              <Route path="fifa/calculator" element={<FifaCalculator />} />
              <Route path="fifa/windows" element={<TransferWindows />} />
              <Route path="fifa/library" element={<FifaLibrary />} />
              <Route path="fifa/eligibility" element={<Eligibility />} />
              <Route path="fifa/simulator" element={<DealSimulator />} />
              <Route path="notifications" element={<Notifications />} />
              <Route path="tasks" element={<Tasks />} />
              <Route path="team" element={admin(<Team />)} />
            </Route>
          </Routes>
        </Suspense>
      </MemoryRouter>
    </RoleContext.Provider>
  </ErrorBoundary>
);

// The two pages that live outside the shell, as a club or a signer sees them:
// ?path=/p/<token> (dev/mock-playerPages-demo.js) and ?path=/sign/<token>.
const path = q.get('path') || '';
const live = /^\/p\/([^/]*)$/.exec(path);
const sign = /^\/sign\/([^/]*)$/.exec(path);
createRoot(document.getElementById('root')).render(
  live ? <Suspense fallback={null}><PlayerPage token={live[1]} /></Suspense>
    : sign ? <Suspense fallback={null}><SignPage token={sign[1]} /></Suspense>
      : <App />,
);
