import { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { useApp } from '../state/app';
import { useChat, type Turn } from './agent';
import { Turnstile } from './Turnstile';
import { ChartCard } from '../components/ChartCard';
import { DataTable } from '../components/DataTable';
import { specOption } from '../charts/options';
import { loadCountyMap } from '../charts/echarts';
import { CITATIONS } from '../../../shared/catalog';

export const STARTERS = [
  'Which of the 50 largest metros have negative real rent growth?',
  'Find counties where market rent is more than 20% above the HUD Fair Market Rent.',
  'Where are rents rising fastest right now?',
  'How has rent-to-income changed in Montgomery County, MD?',
  'Map year-over-year rent change by county.',
];

function TurnView({ t }: { t: Turn }) {
  const { mode } = useApp();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [mapReady, setMapReady] = useState(false);
  const spec = t.chart?.spec;
  if (spec?.type === 'choropleth' && !mapReady) void loadCountyMap().then(() => setMapReady(true));
  const option = useMemo(() => (t.chart && spec && spec.type !== 'table' && (spec.type !== 'choropleth' || mapReady) ? specOption(spec, t.chart.result.rows, mode) : null), [t.chart, mode, mapReady]);
  const fixed = t.steps.filter(s => !s.ok).length;

  return (
    <div className="flex flex-col gap-2" data-testid="turn" data-status={t.status}>
      <div className="self-end card px-3 py-2 text-sm max-w-[85%]" style={{ background: 'color-mix(in srgb, var(--accent) 10%, var(--surface))' }}>{t.question}</div>
      {t.steps.length > 0 && (
        <button className="text-xs ink-2 text-left underline-offset-2 hover:underline" onClick={() => setOpen(o => !o)} aria-expanded={open} data-testid="steps-toggle">
          {open ? '▾' : '▸'} Ran {t.steps.filter(s => s.kind === 'sql').length} {t.steps.filter(s => s.kind === 'sql').length === 1 ? 'query' : 'queries'}
          {fixed ? `, fixed ${fixed} ${fixed === 1 ? 'error' : 'errors'}` : ''}
        </button>
      )}
      {open && (
        <ol className="m-0 pl-5 text-xs flex flex-col gap-1" data-testid="steps">
          {t.steps.map((s, i) => (
            <li key={i}>
              <span className={s.ok ? '' : 'up'}>{s.ok ? '✓' : '✗'} {s.label}</span> <span className="ink-2">({s.detail})</span>
              {s.sql && <pre className="m-0 mt-1 whitespace-pre-wrap ink-2" style={{ fontFamily: 'ui-monospace, monospace' }}>{s.sql}</pre>}
            </li>
          ))}
        </ol>
      )}
      {t.chart && spec && (
        spec.type === 'table' ? (
          <div className="card p-2" data-testid="answer-table">
            <h3 className="text-sm font-semibold m-1">{spec.title}</h3>
            <DataTable columns={t.chart.result.columns} rows={t.chart.result.rows} height={Math.min(300, 40 + t.chart.result.rows.length * 28)} />
          </div>
        ) : (
          <ChartCard testId="answer-chart" title={spec.title} subtitle={spec.subtitle} sql={spec.sql} result={t.chart.result} option={option} height={300}
            controls={<button className="btn" onClick={() => navigate(`/lab?q=${encodeURIComponent(spec.sql)}`)}>Open in Lab</button>} />
        )
      )}
      {t.answer && <div className="text-sm leading-relaxed whitespace-pre-wrap" data-testid="answer-text">{t.answer}</div>}
      {t.status === 'running' && <Progress phase={t.phase} />}
      {t.error && <div className="card p-3 text-sm" role="alert" data-testid="answer-error">{t.error}</div>}
      {t.status === 'limit' && <div className="text-xs ink-2" data-testid="step-limit">Stopped after the maximum number of steps.</div>}
      {t.status !== 'running' && t.usedZillow && (
        <p className="text-xs ink-2 m-0" data-testid="answer-source">Source: {CITATIONS.zillow}</p>
      )}
    </div>
  );
}

function Progress({ phase }: { phase?: Turn['phase'] }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick(n => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  const secs = phase ? Math.floor((Date.now() - phase.since) / 1000) : 0;
  return (
    <div className="text-xs ink-2 flex items-center gap-2" role="status" aria-live="polite" data-testid="ask-progress">
      <span className="inline-block w-2 h-2 rounded-full animate-pulse" style={{ background: 'var(--accent)' }} aria-hidden />
      {phase ? `${phase.label}… ${secs}s` : 'Starting…'}
    </div>
  );
}

export function AskPanel({ compact = false }: { compact?: boolean }) {
  const { config, engine, mode } = useApp();
  const { turns, busy, ask, reset, setTurnstileToken } = useChat();
  const [q, setQ] = useState('');
  const loc = useLocation();
  const context = { page: loc.pathname, query: loc.search || undefined };
  const submit = (text: string) => { setQ(''); void ask(text, context); };
  const ready = engine.state === 'ready';

  return (
    <div className="flex flex-col gap-4 h-full" data-testid="ask-panel">
      {!compact && (
        <header>
          <h1 className="text-2xl font-semibold m-0">Ask Rentgeist</h1>
          <p className="ink-2 m-0 mt-1">
            Ask in plain English. An AI analyst writes DuckDB SQL, your browser runs it, and you get a chart and the SQL behind it.
            {config?.chatProvider === 'workers-ai' && ' (Running on the free Workers AI model.)'}
          </p>
        </header>
      )}
      <div className="flex flex-col gap-5 flex-1 overflow-auto">
        {turns.length === 0 && (
          <div className="flex flex-col gap-2" data-testid="starters">
            <span className="text-xs uppercase tracking-wide ink-2">Try one</span>
            {STARTERS.map(s => (
              <button key={s} className="card p-3 text-left text-sm cursor-pointer hover:shadow-md" disabled={!ready || busy} onClick={() => submit(s)}>{s}</button>
            ))}
          </div>
        )}
        {turns.map((t, i) => <TurnView key={i} t={t} />)}
      </div>
      {config?.turnstileSiteKey && <Turnstile siteKey={config.turnstileSiteKey} onToken={setTurnstileToken} theme={mode} />}
      <form className="flex gap-2" onSubmit={e => { e.preventDefault(); submit(q); }}>
        <input className="input flex-1" value={q} onChange={e => setQ(e.target.value)} placeholder={ready ? 'Ask about rents, growth, affordability…' : 'Loading the engine…'} aria-label="Question" data-testid="ask-input" disabled={!ready} />
        <button className="btn btn-primary" type="submit" disabled={!ready || busy || !q.trim()} data-testid="ask-submit">{busy ? '…' : 'Ask'}</button>
        {turns.length > 0 && <button className="btn" type="button" onClick={reset} disabled={busy}>Clear</button>}
      </form>
      <p className="text-xs ink-2 m-0">AI answers can be wrong. Check the SQL. Rentgeist is educational, not financial or real-estate advice.</p>
    </div>
  );
}
