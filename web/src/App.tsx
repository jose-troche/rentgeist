import { lazy, Suspense, useState } from 'react';
import { NavLink, Route, Routes } from 'react-router';
import { useApp } from './state/app';
import { INDEPENDENCE_DISCLAIMER, ZILLOW_ATTRIBUTION } from '../../shared/catalog';
import { Pulse } from './pages/Pulse';

const MapPage = lazy(() => import('./pages/MapPage').then(m => ({ default: m.MapPage })));
const Place = lazy(() => import('./pages/Place').then(m => ({ default: m.Place })));
const Compare = lazy(() => import('./pages/Compare').then(m => ({ default: m.Compare })));
const Lab = lazy(() => import('./pages/Lab').then(m => ({ default: m.Lab })));
const Ask = lazy(() => import('./chat/AskPanel').then(m => ({ default: () => <m.AskPanel /> })));
const AskDrawer = lazy(() => import('./chat/AskPanel').then(m => ({ default: () => <m.AskPanel compact /> })));
const About = lazy(() => import('./pages/About').then(m => ({ default: m.About })));

function EnginePill() {
  const { engine } = useApp();
  const text = engine.state === 'ready' ? `DuckDB ${engine.version} · ready` : engine.state === 'loading' ? 'Loading engine…' : 'Engine error';
  const color = engine.state === 'ready' ? 'var(--good)' : engine.state === 'error' ? 'var(--up)' : 'var(--ink-2)';
  return (
    <span className="text-xs rounded-full px-2.5 py-1 flex items-center gap-1.5 tabular" style={{ border: '1px solid var(--border)' }} data-testid="engine-status" data-state={engine.state} title={engine.state === 'error' ? engine.message : undefined}>
      <span className="inline-block w-2 h-2 rounded-full" style={{ background: color }} aria-hidden />
      {text}
    </span>
  );
}

export function App() {
  const { mode, toggleMode, manifest, dataError, zillowOn } = useApp();
  const [drawer, setDrawer] = useState(false);
  const links: Array<[string, string]> = [['/', 'Pulse'], ['/map', 'Map'], ['/compare', 'Compare'], ['/lab', 'SQL Lab'], ['/ask', 'Ask'], ['/about', 'About']];
  return (
    <div className="min-h-screen flex flex-col">
      <a href="#main" className="sr-only focus:not-sr-only">Skip to content</a>
      <header className="sticky top-0 z-30 backdrop-blur" style={{ background: 'color-mix(in srgb, var(--page) 85%, transparent)', borderBottom: '1px solid var(--border)' }}>
        <div className="max-w-7xl mx-auto px-4 py-2.5 flex flex-wrap items-center gap-3">
          <NavLink to="/" className="flex items-center gap-2 no-underline" style={{ color: 'var(--ink)' }}>
            <img src="/favicon.svg" alt="" width={26} height={26} />
            <span className="font-semibold text-lg tracking-tight">Rentgeist</span>
          </NavLink>
          <nav className="flex flex-wrap gap-0.5" aria-label="Main">
            {links.map(([to, label]) => <NavLink key={to} to={to} end={to === '/'} className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}>{label}</NavLink>)}
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <EnginePill />
            <button className="btn" onClick={toggleMode} aria-label={`Switch to ${mode === 'dark' ? 'light' : 'dark'} mode`} data-testid="theme-toggle">{mode === 'dark' ? '☀' : '☾'}</button>
          </div>
        </div>
      </header>
      {manifest?.fixture && (
        <div className="text-center text-xs py-1" style={{ background: 'color-mix(in srgb, #f2a600 25%, var(--page))' }} data-testid="fixture-banner">
          Showing synthetic test data (rent values are generated, not real).
        </div>
      )}
      <main id="main" className="max-w-7xl w-full mx-auto px-4 py-6 flex-1">
        {dataError ? (
          <div className="card p-6" role="alert" data-testid="data-error">
            <h1 className="text-xl font-semibold m-0">Data is not available yet</h1>
            <p className="ink-2">{dataError}</p>
          </div>
        ) : (
          <Suspense fallback={<div className="ink-2">Loading…</div>}>
            <Routes>
              <Route path="/" element={<Pulse />} />
              <Route path="/map" element={<MapPage />} />
              <Route path="/place/:fips" element={<Place />} />
              <Route path="/compare" element={<Compare />} />
              <Route path="/lab" element={<Lab />} />
              <Route path="/ask" element={<Ask />} />
              <Route path="/about" element={<About />} />
              <Route path="*" element={<div className="card p-6">Page not found.</div>} />
            </Routes>
          </Suspense>
        )}
      </main>

      {!location.pathname.startsWith('/ask') && (
        <button className="btn btn-primary fixed bottom-5 right-5 z-40 shadow-lg rounded-full px-4 py-2" onClick={() => setDrawer(true)} data-testid="ask-fab">Ask Rentgeist</button>
      )}
      {drawer && (
        <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-label="Ask Rentgeist" onClick={() => setDrawer(false)}>
          <div className="h-full w-full max-w-md p-4 flex flex-col gap-3 shadow-2xl" style={{ background: 'var(--page)' }} onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold m-0">Ask Rentgeist</h2>
              <button className="btn" onClick={() => setDrawer(false)} aria-label="Close">✕</button>
            </div>
            <Suspense fallback={null}><AskDrawer /></Suspense>
          </div>
        </div>
      )}

      <footer className="text-xs ink-2" style={{ borderTop: '1px solid var(--border)' }} data-testid="footer">
        <div className="max-w-7xl mx-auto px-4 py-4 flex flex-col gap-1">
          {zillowOn && <p className="m-0">Rent index: Zillow Observed Rent Index (ZORI). {ZILLOW_ATTRIBUTION}.</p>}
          <p className="m-0">Also: HUD Fair Market Rents · U.S. Census Bureau ACS · BLS CPI-U. Not financial or real-estate advice.</p>
          <p className="m-0" data-testid="independence">{INDEPENDENCE_DISCLAIMER}</p>
          <p className="m-0">Built with DuckDB-WASM on Cloudflare's free tier · <a href="https://github.com/jose-troche/rentgeist">Source on GitHub</a></p>
        </div>
      </footer>
    </div>
  );
}
