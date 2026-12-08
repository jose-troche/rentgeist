/** Deterministic, scripted LLM replies in Anthropic SSE format (CHAT_PROVIDER=mock), for e2e tests. */
type Block = { type: 'text'; text: string } | { type: 'tool_use'; id: string; name: string; input: unknown };
type Msg = { role: 'user' | 'assistant'; content: unknown };

const TOP10 = `SELECT c.county_name || ', ' || c.state_abbr AS county, r.yoy
FROM rent_county_monthly r JOIN dim_county c USING (county_fips)
WHERE r.month = (SELECT max(month) FROM rent_county_monthly) AND r.yoy IS NOT NULL
ORDER BY r.yoy DESC LIMIT 10`;

const SCRIPTS: Record<string, Block[][]> = {
  default: [
    [
      { type: 'text', text: 'Let me find the latest month in the data.' },
      { type: 'tool_use', id: 'tu_1', name: 'run_sql', input: { sql: 'SELECT max(month) AS latest FROM rent_county_monthly', purpose: 'Find the latest month' } },
    ],
    [
      { type: 'tool_use', id: 'tu_2', name: 'render_chart', input: { spec: { type: 'bar', title: 'Fastest-rising county rents', subtitle: 'Year-over-year change in the latest month', sql: TOP10, x: 'county', y: 'yoy', horizontal: true, yFormat: 'pct' } } },
    ],
    [{ type: 'text', text: 'These are the 10 counties with the fastest year-over-year rent growth in the latest month. Data Provided by Zillow Group.' }],
  ],
  'self-correct': [
    [{ type: 'tool_use', id: 'tu_1', name: 'run_sql', input: { sql: 'SELECT county_fips, rent FROM rent_county_monthly LIMIT 5', purpose: 'Sample rents' } }],
    [
      { type: 'text', text: 'That column does not exist; the rent column is zori. Retrying.' },
      { type: 'tool_use', id: 'tu_2', name: 'run_sql', input: { sql: 'SELECT county_fips, zori FROM rent_county_monthly WHERE zori IS NOT NULL LIMIT 5', purpose: 'Sample rents (fixed)' } },
    ],
    [{ type: 'tool_use', id: 'tu_3', name: 'render_chart', input: { spec: { type: 'table', title: 'Sample county rents', sql: 'SELECT county_fips, month, zori FROM rent_county_monthly WHERE zori IS NOT NULL ORDER BY month DESC, county_fips LIMIT 10' } } }],
    [{ type: 'text', text: 'Here is a sample of county rents after fixing the column name. Data Provided by Zillow Group.' }],
  ],
  guard: [
    [{ type: 'tool_use', id: 'tu_1', name: 'run_sql', input: { sql: 'DROP VIEW rent_county_monthly', purpose: 'Try to modify data' } }],
    [{ type: 'text', text: 'I can only run read-only SELECT queries, so I cannot change the data.' }],
  ],
};

function pickScript(messages: Msg[], header: string | null): Block[][] | 'loop' {
  if (header === 'loop') return 'loop';
  if (header && SCRIPTS[header]) return SCRIPTS[header];
  const first = messages.find(m => m.role === 'user');
  const text = typeof first?.content === 'string' ? first.content.toLowerCase() : '';
  if (text.includes('loop forever')) return 'loop';
  if (text.includes('drop')) return SCRIPTS.guard;
  if (text.includes('fix')) return SCRIPTS['self-correct'];
  return SCRIPTS.default;
}

export function mockReply(messages: Msg[], header: string | null): Response {
  const step = messages.filter(m => m.role === 'assistant').length;
  const script = pickScript(messages, header);
  let blocks: Block[];
  if (script === 'loop') {
    blocks = [{ type: 'tool_use', id: `tu_${step}`, name: 'run_sql', input: { sql: 'SELECT 1 AS n', purpose: 'Loop' } }];
  } else {
    blocks = script[Math.min(step, script.length - 1)];
  }
  return new Response(toSSE(blocks), { headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-store' } });
}

export function toSSE(blocks: Block[]): string {
  const ev = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  let out = ev('message_start', { type: 'message_start', message: { id: 'msg_mock', role: 'assistant', content: [], model: 'mock' } });
  blocks.forEach((b, index) => {
    if (b.type === 'text') {
      out += ev('content_block_start', { type: 'content_block_start', index, content_block: { type: 'text', text: '' } });
      for (const chunk of b.text.match(/.{1,24}/gs) ?? []) {
        out += ev('content_block_delta', { type: 'content_block_delta', index, delta: { type: 'text_delta', text: chunk } });
      }
    } else {
      out += ev('content_block_start', { type: 'content_block_start', index, content_block: { type: 'tool_use', id: b.id, name: b.name, input: {} } });
      out += ev('content_block_delta', { type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(b.input) } });
    }
    out += ev('content_block_stop', { type: 'content_block_stop', index });
  });
  const stop = blocks.some(b => b.type === 'tool_use') ? 'tool_use' : 'end_turn';
  out += ev('message_delta', { type: 'message_delta', delta: { stop_reason: stop } });
  out += ev('message_stop', { type: 'message_stop' });
  return out;
}
