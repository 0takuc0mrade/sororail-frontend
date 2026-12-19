import { NextResponse, type NextRequest } from 'next/server';

import { buildCsp } from './lib/csp';

/**
 * Sets a fresh CSP nonce on every page request (#610).
 *
 * The nonce goes out in the response's Content-Security-Policy and, as the
 * `x-nonce` request header, to the root layout, which passes it to its inline
 * script. Static assets are excluded by the matcher.
 */
export function middleware(request: NextRequest) {
  const nonce = btoa(crypto.randomUUID());
  const csp = buildCsp(nonce, process.env.NODE_ENV !== 'production');

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('Content-Security-Policy', csp);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set('Content-Security-Policy', csp);
  return response;
}

export const config = {
  matcher: [{ source: '/((?!_next/static|_next/image|favicon.ico).*)' }],
};
