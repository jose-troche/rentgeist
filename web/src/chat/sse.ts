export type Block =
  | { type: 'text'; text: string }
  | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> }
  | { type: 'tool_result'; tool_use_id: string; content: string; is_error?: boolean };
export type Msg = { role: 'user' | 'assistant'; content: string | Block[] };

/** Parses an Anthropic Messages SSE stream into content blocks, reporting text deltas as they arrive. */
export async function readMessageStream(body: ReadableStream<Uint8Array>, onText?: (t: string) => void): Promise<{ content: Block[]; stop: string }> {
  const reader = body.getReader();
  const dec = new TextDecoder();
  const blocks: Array<{ type: string; text?: string; id?: string; name?: string; json?: string }> = [];
  let stop = 'end_turn';
  let buf = '';
  const handle = (data: string) => {
    let e: Record<string, any>;
    try { e = JSON.parse(data); } catch { return; }
    if (e.type === 'content_block_start') {
      const cb = e.content_block;
      blocks[e.index] = cb.type === 'tool_use' ? { type: 'tool_use', id: cb.id, name: cb.name, json: '' } : { type: 'text', text: cb.text ?? '' };
    } else if (e.type === 'content_block_delta') {
      const b = blocks[e.index];
      if (!b) return;
      if (e.delta.type === 'text_delta') { b.text = (b.text ?? '') + e.delta.text; onText?.(e.delta.text); }
      if (e.delta.type === 'input_json_delta') b.json = (b.json ?? '') + e.delta.partial_json;
    } else if (e.type === 'message_delta' && e.delta?.stop_reason) {
      stop = e.delta.stop_reason;
    } else if (e.type === 'error') {
      throw new Error(e.error?.message ?? 'Model error');
    }
  };
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const chunk = buf.slice(0, i);
      buf = buf.slice(i + 2);
      const data = chunk.split('\n').filter(l => l.startsWith('data:')).map(l => l.slice(5).trim()).join('');
      if (data) handle(data);
    }
  }
  const content: Block[] = blocks.filter(Boolean).map(b => {
    if (b.type === 'tool_use') {
      let input: Record<string, unknown> = {};
      try { input = b.json ? JSON.parse(b.json) : {}; } catch { input = {}; }
      return { type: 'tool_use', id: b.id!, name: b.name!, input };
    }
    return { type: 'text', text: b.text ?? '' };
  });
  return { content, stop };
}
