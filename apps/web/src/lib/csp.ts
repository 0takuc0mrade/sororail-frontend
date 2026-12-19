const origin = (url: string | undefined, fallback: string): string => {
  try {
    return new URL(url || fallback).origin;
  } catch {
    return new URL(fallback).origin;
  }
};

/**
 * The Content-Security-Policy for one response (#403, #610).
 *
 * `script-src` allows only scripts carrying the per-request `nonce`, never
 * `'unsafe-inline'`. Next.js reads the nonce from this header and applies it
 * to its own inline scripts; the app's inline scripts take it as a prop.
 */
export function buildCsp(nonce: string, isDev: boolean): string {
  // #403 — only the configured RPC, Horizon and Friendbot origins may be reached.
  const connectSrc = [
    "'self'",
    origin(process.env.NEXT_PUBLIC_RPC_URL, 'https://soroban-testnet.stellar.org'),
    origin(process.env.NEXT_PUBLIC_HORIZON_URL, 'https://horizon-testnet.stellar.org'),
    'https://friendbot.stellar.org',
  ].join(' ');

  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src ${connectSrc}`,
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
  ].join('; ');
}
