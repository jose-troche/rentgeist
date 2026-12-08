import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Catalog, Manifest } from '../../../shared/catalog';
import type { Mode } from '../charts/theme';
import { setDataContext } from '../db/query';

export interface Pulse {
  snapshot: string;
  latestMonth: string;
  kpis: { zori: number; yoy: number; realYoy: number | null; shareFalling: number; medianFmrGap: number | null; counties: number };
  national: Array<{ month: string; zori: number; yoy: number | null }>;
  topMetros: Array<{ metro_name: string; yoy: number; zori: number }>;
}
export interface ServerConfig { chatProvider: string; turnstileSiteKey: string | null; zillowEnabled: boolean }
export type EngineStatus = { state: 'loading' } | { state: 'ready'; version: string } | { state: 'error'; message: string };

interface AppState {
  mode: Mode;
  toggleMode: () => void;
  testMode: boolean;
  config: ServerConfig | null;
  manifest: Manifest | null;
  catalog: Catalog | null;
  pulse: Pulse | null;
  zillowOn: boolean;
  engine: EngineStatus;
  dataError: string | null;
}

const Ctx = createContext<AppState | null>(null);

/** Test hook: ?zillow=off simulates the ZC11 kill switch in the UI (the Worker side is covered by worker tests). */
function forceZillowOff(): boolean {
  return new URLSearchParams(location.search).get('zillow') === 'off' || sessionStorage.getItem('rg-zillow-off') === '1';
}

export function useApp(): AppState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useApp outside provider');
  return v;
}

function initialMode(): Mode {
  try {
    const saved = localStorage.getItem('rg-theme');
    if (saved === 'light' || saved === 'dark') return saved;
  } catch { /* storage unavailable */ }
  return typeof matchMedia !== 'undefined' && matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function AppProvider({ children }: { children: ReactNode }) {
  const testMode = useMemo(() => new URLSearchParams(location.search).has('test') || sessionStorage.getItem('rg-test') === '1', []);
  const [mode, setMode] = useState<Mode>(() => (new URLSearchParams(location.search).get('theme') as Mode) || initialMode());
  const [config, setConfig] = useState<ServerConfig | null>(null);
  const [manifest, setManifest] = useState<Manifest | null>(null);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [pulse, setPulse] = useState<Pulse | null>(null);
  const [engine, setEngine] = useState<EngineStatus>({ state: 'loading' });
  const [dataError, setDataError] = useState<string | null>(null);

  useEffect(() => {
    if (testMode) sessionStorage.setItem('rg-test', '1');
    if (new URLSearchParams(location.search).get('zillow') === 'off') sessionStorage.setItem('rg-zillow-off', '1');
  }, [testMode]);

  useEffect(() => {
    document.documentElement.dataset.theme = mode;
  }, [mode]);

  const toggleMode = useCallback(() => {
    setMode(m => {
      const next = m === 'dark' ? 'light' : 'dark';
      try { localStorage.setItem('rg-theme', next); } catch { /* ignore */ }
      return next;
    });
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [cfg, man] = await Promise.all([
          fetch('/api/config').then(r => r.json() as Promise<ServerConfig>).catch(() => ({ chatProvider: 'none', turnstileSiteKey: null, zillowEnabled: true })),
          fetch('/data/manifest.json', { cache: 'no-cache' }).then(r => {
            if (!r.ok) throw new Error(`No data published yet (manifest ${r.status}).`);
            return r.json() as Promise<Manifest>;
          }),
        ]);
        if (cancelled) return;
        setConfig(cfg);
        setManifest(man);
        const zOn = cfg.zillowEnabled && man.zillowEnabled && !forceZillowOff();
        const [cat, pul] = await Promise.all([
          fetch(`/data/${man.files.catalog}`).then(r => r.json() as Promise<Catalog>),
          zOn && man.files.pulse ? fetch(`/data/${man.files.pulse}`).then(r => (r.ok ? (r.json() as Promise<Pulse>) : null)).catch(() => null) : Promise.resolve(null),
        ]);
        if (cancelled) return;
        setCatalog(cat);
        setPulse(pul);
        setDataContext(man, cat, zOn);
        try {
          const [{ getEngine }, { createViews }] = await Promise.all([import('../db/engine'), import('../db/views')]);
          const e = await getEngine();
          await createViews(e.conn, man, zOn);
          if (!cancelled) setEngine({ state: 'ready', version: e.version });
        } catch (err) {
          if (!cancelled) setEngine({ state: 'error', message: String((err as Error)?.message ?? err) });
        }
      } catch (err) {
        if (!cancelled) {
          setDataError(String((err as Error)?.message ?? err));
          setEngine({ state: 'error', message: 'Data unavailable' });
        }
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const zillowOn = !!(config?.zillowEnabled && manifest?.zillowEnabled) && !forceZillowOff();
  const value = useMemo<AppState>(
    () => ({ mode, toggleMode, testMode, config, manifest, catalog, pulse, zillowOn, engine, dataError }),
    [mode, toggleMode, testMode, config, manifest, catalog, pulse, zillowOn, engine, dataError],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
