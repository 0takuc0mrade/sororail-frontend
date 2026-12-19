'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

import { NetworkBadge } from '@/components/NetworkBadge';
import { ThemeToggle } from '@/components/ThemeToggle';
import { XlmBalance } from '@/components/XlmBalance';
import { shortAddress } from '@/lib/network';
import { useWallet } from '@/lib/wallet';

const links = [
  { href: '/', label: 'Overview' },
  { href: '/payroll', label: 'Payroll' },
  { href: '/streams', label: 'Streams' },
  { href: '/vesting', label: 'Vesting' },
  { href: '/escrow', label: 'Escrow' },
];

export function Nav() {
  const pathname = usePathname();
  const { address, connect, disconnect, connecting, error, networkError, accountSwitch } =
    useWallet();
  // #405 — below the mobile breakpoint the links collapse behind a toggle.
  const [menuOpen, setMenuOpen] = useState(false);
  const toggleRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!menuOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMenuOpen(false);
        toggleRef.current?.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [menuOpen]);

  return (
    <nav className="nav" aria-label="Main">
      <div className="nav__inner">
        <Link className="nav__brand" href="/">
          SoroRail
        </Link>
        <button
          ref={toggleRef}
          type="button"
          className="button--quiet nav__toggle"
          aria-expanded={menuOpen}
          aria-controls="nav-menu"
          onClick={() => setMenuOpen((open) => !open)}
        >
          Menu
        </button>
        <div id="nav-menu" className={`nav__menu${menuOpen ? ' nav__menu--open' : ''}`}>
          {links.map((link) => {
            const active = link.href === '/' ? pathname === '/' : pathname.startsWith(link.href);
            return (
              <Link
                key={link.href}
                href={link.href}
                className={`nav__link${active ? ' nav__link--active' : ''}`}
                aria-current={active ? 'page' : undefined}
              >
                {link.label}
              </Link>
            );
          })}
        </div>

        <div className="nav__spacer" />

        <ThemeToggle />
        <NetworkBadge />

        {address ? (
          <div className="row">
            <span className="addr" title={address}>
              {shortAddress(address, 6)}
            </span>
            <XlmBalance address={address} />
            <button type="button" className="button--quiet" onClick={disconnect}>
              Disconnect
            </button>
          </div>
        ) : (
          <button
            type="button"
            className="button--primary"
            onClick={() => void connect()}
            disabled={connecting}
          >
            {connecting ? 'Connecting…' : 'Connect wallet'}
          </button>
        )}
      </div>

      {error ? (
        <div className="nav__inner nav__feedback">
          <div className="notice notice--error" role="alert">
            <div>{error.message}</div>
          </div>
        </div>
      ) : null}

      {accountSwitch && !address ? (
        <div className="nav__inner nav__feedback">
          <div className="notice notice--warn" role="alert">
            <div className="notice__title">Freighter account changed</div>
            <div className="notice__detail">
              Freighter switched from{' '}
              <span className="addr" title={accountSwitch.previous}>
                {shortAddress(accountSwitch.previous, 6)}
              </span>{' '}
              to{' '}
              <span className="addr" title={accountSwitch.current}>
                {shortAddress(accountSwitch.current, 6)}
              </span>
              . Nothing will be signed until you reconnect.
            </div>
            <div className="row">
              <button
                type="button"
                className="button--primary"
                onClick={() => void connect()}
                disabled={connecting}
              >
                Reconnect as {shortAddress(accountSwitch.current, 6)}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {networkError ? (
        <div className="nav__inner nav__feedback">
          <div className="notice notice--error" role="alert">
            <div className="notice__title">Wrong network in Freighter</div>
            <div>{networkError}</div>
            <div className="notice__detail">
              Open Freighter, choose the network menu at the top, and select Testnet. This page
              updates on its own once it matches.
            </div>
          </div>
        </div>
      ) : null}
    </nav>
  );
}
