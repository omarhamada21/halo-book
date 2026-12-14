import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  ClipboardList,
  Clock,
  GraduationCap,
  Headphones,
  MonitorCheck,
  Users
} from 'lucide-react';
import { StatCard } from '@/components/common';
import { PageHeader } from '@/components/page-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { api, classicConsoleUrl } from '@/lib/api';
import { useSession } from '@/lib/session';
import { formatDate, parseServerDate, plural } from '@/lib/utils';
import { useClasses } from '@/features/classes/api';

type Assignment = { id: number; code: string; bundle_code: string | null; group_title: string | null; title: string; deadline: string | null; created_at: string; submission_count: number };
type McqTest = { id: number; code: string; title: string; deadline: string | null; status: string; created_at: string; attempt_count: number };
type OnlineTest = { id: number; code: string; title: string; deadline: string | null; status: string; created_at: string; attempt_count: number };

type WorkItem = { key: string; kind: 'homework' | 'listening' | 'online'; title: string; created_at: string; deadline: string | null; count: number; draft: boolean };

const KIND = {
  homework: { icon: ClipboardList, label: 'Homework', mode: 'portal' },
  listening: { icon: Headphones, label: 'Listening', mode: 'mcq' },
  online: { icon: MonitorCheck, label: 'Online exam', mode: 'online-tests' }
} as const;

function useWork() {
  const { org } = useSession();
  return useQuery({
    queryKey: ['overview-work', org?.id],
    queryFn: async () => {
      const [a, m, o] = await Promise.all([
        api<{ assignments: Assignment[] }>('/api/assignments').catch(() => ({ assignments: [] as Assignment[] })),
        api<{ tests: McqTest[] }>('/api/mcq/teacher/tests').catch(() => ({ tests: [] as McqTest[] })),
        api<{ tests: OnlineTest[] }>('/api/online-tests').catch(() => ({ tests: [] as OnlineTest[] }))
      ]);

      // Tasks created together form one homework package
      const packages = new Map<string, WorkItem>();
      for (const x of a.assignments) {
        const key = x.bundle_code || x.code;
        const prev = packages.get(key);
        packages.set(key, {
          key: `hw-${key}`,
          kind: 'homework',
          title: x.group_title || x.title,
          created_at: prev && prev.created_at < x.created_at ? prev.created_at : x.created_at,
          deadline: x.deadline,
          count: (prev?.count || 0) + Number(x.submission_count || 0),
          draft: false
        });
      }
      const items: WorkItem[] = [
        ...packages.values(),
        ...m.tests.map((t) => ({ key: `mcq-${t.id}`, kind: 'listening' as const, title: t.title, created_at: t.created_at, deadline: t.deadline, count: Number(t.attempt_count || 0), draft: t.status !== 'published' })),
        ...o.tests.map((t) => ({ key: `ot-${t.id}`, kind: 'online' as const, title: t.title || 'Untitled exam', created_at: t.created_at, deadline: t.deadline, count: Number(t.attempt_count || 0), draft: t.status !== 'published' }))
      ];
      items.sort((x, y) => String(y.created_at).localeCompare(String(x.created_at)));
      return {
        items,
        homework: packages.size,
        listening: m.tests.length,
        online: o.tests.length
      };
    }
  });
}

function deadlineLabel(deadline: string | null) {
  const d = parseServerDate(deadline);
  if (!d) return 'No deadline';
  return d.getTime() < Date.now() ? `Closed ${formatDate(deadline)}` : `Due ${formatDate(deadline)}`;
}

export function OverviewPage() {
  const { user } = useSession();
  const classes = useClasses();
  const work = useWork();

  const students = (classes.data || []).reduce((n, c) => n + (Number(c.active_count) || 0), 0);
  const waiting = (classes.data || []).filter((c) => Number(c.pending_count) > 0);
  const waitingCount = waiting.reduce((n, c) => n + Number(c.pending_count), 0);
  const firstName = user.name.split(/\s+/)[0];
  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';

  return (
    <>
      <PageHeader title={`${greeting}, ${firstName}`} description="Here's what's happening across your classes." />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {classes.isPending ? (
          <>
            <Skeleton className="h-[106px] rounded-xl" />
            <Skeleton className="h-[106px] rounded-xl" />
          </>
        ) : (
          <>
            <StatCard icon={GraduationCap} label="Classes" value={classes.data?.length ?? 0} hint={plural(students, 'student') + ' enrolled'} />
            <StatCard
              icon={Clock}
              label="Waiting for approval"
              value={waitingCount}
              tone={waitingCount ? 'warning' : 'default'}
              hint={waitingCount ? `in ${plural(waiting.length, 'class')}` : 'All caught up'}
            />
          </>
        )}
        {work.isPending ? (
          <>
            <Skeleton className="h-[106px] rounded-xl" />
            <Skeleton className="h-[106px] rounded-xl" />
          </>
        ) : (
          <>
            <StatCard icon={ClipboardList} label="Homework packages" value={work.data?.homework ?? 0} />
            <StatCard
              icon={MonitorCheck}
              label="Tests & exams"
              value={(work.data?.listening ?? 0) + (work.data?.online ?? 0)}
              hint={`${work.data?.listening ?? 0} listening · ${work.data?.online ?? 0} online`}
            />
          </>
        )}
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_360px]">
        <Card>
          <CardHeader>
            <CardTitle className="font-sans text-base">Recent work</CardTitle>
            <CardDescription>Your latest homework, listening tests and online exams.</CardDescription>
            <CardAction>
              <Button asChild variant="ghost" size="sm">
                <a href={classicConsoleUrl('portal')}>
                  Open marking <ArrowUpRight />
                </a>
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent className="grid gap-1">
            {work.isPending &&
              Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-14 rounded-lg" />)}
            {work.data && work.data.items.length === 0 && (
              <p className="py-8 text-center text-sm text-muted-foreground">
                Nothing yet. Create homework or a test from the Assessments menu.
              </p>
            )}
            {work.data?.items.slice(0, 8).map((item) => {
              const k = KIND[item.kind];
              const Icon = k.icon;
              return (
                <a
                  key={item.key}
                  href={classicConsoleUrl(k.mode)}
                  className="flex items-center gap-3 rounded-lg px-3 py-2.5 transition-colors hover:bg-muted"
                >
                  <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-secondary text-primary">
                    <Icon className="size-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">{item.title}</div>
                    <div className="truncate text-xs text-muted-foreground">
                      {k.label} · {deadlineLabel(item.deadline)}
                    </div>
                  </div>
                  {item.draft ? (
                    <Badge variant="outline">Draft</Badge>
                  ) : (
                    <Badge variant="secondary" className="font-mono">
                      {item.count} {item.kind === 'homework' ? 'sub.' : 'att.'}
                    </Badge>
                  )}
                </a>
              );
            })}
          </CardContent>
        </Card>

        <Card className="h-fit">
          <CardHeader>
            <CardTitle className="font-sans text-base">Needs your attention</CardTitle>
            <CardDescription>Students waiting to join your classes.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-2">
            {classes.isPending && <Skeleton className="h-14 rounded-lg" />}
            {classes.data && waiting.length === 0 && (
              <div className="flex items-center gap-3 rounded-lg bg-success-soft px-4 py-3 text-sm text-success">
                <CheckCircle2 className="size-4 shrink-0" /> No one is waiting for approval.
              </div>
            )}
            {waiting.map((c) => (
              <Link
                key={c.id}
                to={`/classes/${c.id}`}
                className="flex items-center gap-3 rounded-lg border px-4 py-3 transition-colors hover:bg-muted"
              >
                <Users className="size-4 shrink-0 text-warning" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">{c.name}</div>
                  <div className="text-xs text-muted-foreground">{plural(Number(c.pending_count), 'request')}</div>
                </div>
                <ArrowRight className="size-4 text-muted-foreground" />
              </Link>
            ))}
            {classes.data && classes.data.length === 0 && (
              <Button asChild variant="outline" className="mt-1">
                <Link to="/classes">Create your first class</Link>
              </Button>
            )}
          </CardContent>
        </Card>
      </div>
    </>
  );
}
