import { useEffect, useState } from 'react';
import { runQuery, type QueryResult } from './query';
import { useApp } from '../state/app';

export interface SqlState { result: QueryResult | null; error: string | null; loading: boolean }

/** Runs `sql` once the engine is ready. Pass null to skip. */
export function useSql(sql: string | null): SqlState {
  const { engine } = useApp();
  const [state, setState] = useState<SqlState>({ result: null, error: null, loading: !!sql });
  useEffect(() => {
    if (!sql) {
      setState({ result: null, error: null, loading: false });
      return;
    }
    if (engine.state !== 'ready') {
      setState(s => ({ ...s, loading: engine.state === 'loading', error: engine.state === 'error' ? engine.message : null }));
      return;
    }
    let live = true;
    setState(s => ({ ...s, loading: true, error: null }));
    runQuery(sql).then(
      result => live && setState({ result, error: null, loading: false }),
      e => live && setState({ result: null, error: String((e as Error).message ?? e), loading: false }),
    );
    return () => { live = false; };
  }, [sql, engine.state]);
  return state;
}
