'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth';

export function Header() {
  const { user, logout } = useAuth();
  const pathname = usePathname();
  const router = useRouter();

  return (
    <header className="header">
      <Link href="/" className="brand">
        ✈️ Agentic <span>Travel Planner</span>
      </Link>
      <nav className="nav">
        <Link href="/" className={pathname === '/' ? 'active' : ''}>Planner</Link>
        <Link href="/trips" className={pathname.startsWith('/trips') ? 'active' : ''}>My trips</Link>
      </nav>
      {user && (
        <div className="user-box">
          <span>{user.name}</span>
          <button
            className="small"
            onClick={() => {
              logout();
              router.replace('/login');
            }}
          >
            Log out
          </button>
        </div>
      )}
    </header>
  );
}
