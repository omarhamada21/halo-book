import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, getSelectedOrgId, setSelectedOrgId } from '@/lib/api';

export type User = {
  id: number;
  name: string;
  username: string;
  email: string | null;
  status: 'pending' | 'approved' | 'rejected';
  role: 'teacher' | 'admin' | 'root' | 'student';
};

export type Org = { id: number; name: string; type: string; role: 'admin' | 'teacher' | 'student' };

type Session = {
  user: User;
  orgs: Org[];
  org: Org | null;
  switchOrg: (id: number) => void;
  isPlatformAdmin: boolean;
  logout: () => Promise<void>;
};

const SessionContext = createContext<Session | null>(null);

function loginRedirect() {
  const next = window.location.pathname + window.location.search;
  window.location.replace(`/login.html?next=${encodeURIComponent(next)}`);
}

export function SessionProvider({ children, fallback }: { children: ReactNode; fallback: ReactNode }) {
  const queryClient = useQueryClient();
  const { data, error, isPending } = useQuery({
    queryKey: ['session'],
    queryFn: () => api<{ user: User; orgs: Org[] }>('/api/auth/me'),
    // Only 401 means "signed out"; anything else (e.g. a 503 while the database blips) is retried
    retry: (count, err) => !(err instanceof ApiError && err.status === 401) && count < 3,
    staleTime: 5 * 60 * 1000
  });
  const [orgId, setOrgId] = useState<string | null>(getSelectedOrgId);

  const authFailed = error instanceof ApiError && error.status === 401;
  const isStudent = data?.user.role === 'student';

  useEffect(() => {
    if (authFailed) loginRedirect();
    else if (isStudent) window.location.replace('/student.html');
  }, [authFailed, isStudent]);

  // Staff orgs only; keep the stored choice if it is still valid, else take the first
  const staffOrgs = (data?.orgs || []).filter((o) => o.role === 'admin' || o.role === 'teacher');
  const org = staffOrgs.find((o) => String(o.id) === orgId) || staffOrgs[0] || null;
  // Stored synchronously (not in an effect): child pages fire API calls on their first render,
  // and every one of them needs the X-Org-Id header. Idempotent, so safe to do during render.
  if (org && String(org.id) !== getSelectedOrgId()) setSelectedOrgId(String(org.id));

  if (isPending || authFailed || isStudent) return <>{fallback}</>; // loading, or redirecting away
  if (error || !data) return <Offline />;
  if (!org) return <NoOrg />;

  const session: Session = {
    user: data!.user,
    orgs: staffOrgs,
    org,
    isPlatformAdmin: data!.user.role === 'admin' || data!.user.role === 'root',
    switchOrg: (id) => {
      setSelectedOrgId(String(id));
      setOrgId(String(id));
      // Everything except the session itself belongs to the previous org
      queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== 'session' });
    },
    logout: async () => {
      await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
      window.location.replace('/login.html');
    }
  };

  return <SessionContext.Provider value={session}>{children}</SessionContext.Provider>;
}

export function useSession() {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession must be used inside <SessionProvider>');
  return ctx;
}

function CenteredMessage({ title, body, action }: { title: string; body: string; action?: ReactNode }) {
  return (
    <div className="flex min-h-svh items-center justify-center p-6">
      <div className="max-w-md text-center">
        <img src="/mimir.jpg" alt="" className="mx-auto mb-4 size-14 rounded-full object-cover object-top" />
        <h1 className="text-2xl font-semibold">{title}</h1>
        <p className="mt-2 text-muted-foreground">{body}</p>
        {action && <div className="mt-5">{action}</div>}
      </div>
    </div>
  );
}

function Offline() {
  return (
    <CenteredMessage
      title="Can't reach the server"
      body="We couldn't load your account right now. This is usually a short network problem."
      action={
        <button className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground" onClick={() => window.location.reload()}>
          Try again
        </button>
      }
    />
  );
}

function NoOrg() {
  return (
    <CenteredMessage
      title="No workspace yet"
      body="Your account isn't a teacher in any organization. Ask an administrator to add you, or sign in with a different account."
    />
  );
}
