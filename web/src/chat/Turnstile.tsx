import { useEffect, useRef } from 'react';

declare global {
  interface Window { turnstile?: { render: (el: HTMLElement, o: Record<string, unknown>) => string; remove: (id: string) => void } }
}

let scriptPromise: Promise<void> | null = null;
function loadScript(): Promise<void> {
  if (!scriptPromise) {
    scriptPromise = new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      s.async = true;
      s.onload = () => res();
      s.onerror = () => rej(new Error('Turnstile failed to load'));
      document.head.appendChild(s);
    });
  }
  return scriptPromise;
}

/** Cloudflare Turnstile widget (FR-Q7). Only rendered when the server reports a site key. */
export function Turnstile({ siteKey, onToken, theme }: { siteKey: string; onToken: (t: string | null) => void; theme: 'light' | 'dark' }) {
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let id: string | null = null;
    void loadScript().then(() => {
      if (el.current && window.turnstile) {
        id = window.turnstile.render(el.current, { sitekey: siteKey, theme, size: 'flexible', callback: onToken, 'expired-callback': () => onToken(null) });
      }
    });
    return () => { if (id && window.turnstile) window.turnstile.remove(id); };
  }, [siteKey, theme, onToken]);
  return <div ref={el} />;
}
