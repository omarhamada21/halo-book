import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Archive, Check, KeyRound, Link2, RefreshCw, UserMinus, UserPlus, Users, X } from 'lucide-react';
import { toast } from 'sonner';
import { ConfirmDialog, CopyButton, EmptyState } from '@/components/common';
import { PageHeader } from '@/components/page-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { studentJoinLink } from '@/lib/api';
import { formatDate, plural } from '@/lib/utils';
import {
  generateStudentPassword,
  useArchiveClass,
  useClassDetail,
  useCreateStudent,
  useSetEnrollment,
  type Enrollment
} from './api';

type Credentials = { fullName: string; username: string; password: string };

function credentialsText(c: Credentials) {
  return `Name: ${c.fullName}\nUsername: ${c.username}\nPassword: ${c.password}\nSign in at: ${window.location.origin}/login.html`;
}

function AddStudentDialog({
  classId,
  open,
  onOpenChange
}: {
  classId: number;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const createStudent = useCreateStudent(classId);
  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [created, setCreated] = useState<Credentials | null>(null);

  function reset() {
    setFullName('');
    setUsername('');
    setPassword('');
    setCreated(null);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const input = { fullName: fullName.trim(), username: username.trim().toLowerCase(), password };
    try {
      await createStudent.mutateAsync(input);
      toast.success(`Account created for ${input.fullName}`);
      setCreated(input);
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o);
        if (!o) reset();
      }}
    >
      <DialogContent className="sm:max-w-md">
        {created ? (
          <div className="grid gap-5">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 font-sans">
                <span className="flex size-7 items-center justify-center rounded-full bg-success-soft text-success">
                  <Check className="size-4" />
                </span>
                Account ready
              </DialogTitle>
              <DialogDescription>
                Give these details to {created.fullName}. The password isn't shown again after you close this window.
              </DialogDescription>
            </DialogHeader>
            <pre className="rounded-lg border bg-muted/50 p-4 font-mono text-sm leading-relaxed whitespace-pre-wrap">
              {credentialsText(created)}
            </pre>
            <DialogFooter>
              <Button variant="outline" onClick={reset}>
                <UserPlus /> Add another
              </Button>
              <CopyButton text={credentialsText(created)} message="Student details copied." label="Copy details" variant="default" size="default" />
            </DialogFooter>
          </div>
        ) : (
          <form onSubmit={submit} className="grid gap-5">
            <DialogHeader>
              <DialogTitle className="font-sans">Add a student account</DialogTitle>
              <DialogDescription>
                For students without an email. The account is enrolled in this class straight away.
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-2">
              <Label htmlFor="st-name">Full name</Label>
              <Input id="st-name" value={fullName} onChange={(e) => setFullName(e.target.value)} autoFocus required />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="st-username">Username</Label>
              <Input
                id="st-username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="letters, numbers, . _ -"
                autoComplete="off"
                required
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="st-password">Password</Label>
              <div className="flex gap-2">
                <Input
                  id="st-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="8+ chars, upper, lower, number, symbol"
                  autoComplete="off"
                  className="font-mono"
                  required
                />
                <Button type="button" variant="outline" onClick={() => setPassword(generateStudentPassword())}>
                  <KeyRound /> Generate
                </Button>
              </div>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={createStudent.isPending}>
                {createStudent.isPending ? 'Creating…' : 'Create account'}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

function PendingRequests({ classId, pending }: { classId: number; pending: Enrollment[] }) {
  const setEnrollment = useSetEnrollment(classId);

  async function decide(e: Enrollment, status: 'active' | 'removed') {
    try {
      await setEnrollment.mutateAsync({ studentId: e.student_id, status });
      toast.success(status === 'active' ? `${e.full_name} approved` : `${e.full_name}'s request declined`);
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  if (!pending.length) return null;
  return (
    <Card className="border-warning/40 bg-warning-soft/40">
      <CardHeader>
        <CardTitle className="font-sans text-base">Waiting for your approval</CardTitle>
        <CardDescription>{plural(pending.length, 'student')} asked to join with the class code.</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-2">
        {pending.map((e) => (
          <div key={e.student_id} className="flex flex-wrap items-center gap-3 rounded-lg border bg-card px-4 py-2.5">
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium">{e.full_name}</div>
              <div className="truncate font-mono text-xs text-muted-foreground">{e.username}</div>
            </div>
            <Button size="sm" onClick={() => decide(e, 'active')} disabled={setEnrollment.isPending}>
              <Check /> Approve
            </Button>
            <Button size="sm" variant="ghost" onClick={() => decide(e, 'removed')} disabled={setEnrollment.isPending}>
              <X /> Decline
            </Button>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

function Roster({ classId, active, onAdd }: { classId: number; active: Enrollment[]; onAdd: () => void }) {
  const setEnrollment = useSetEnrollment(classId);
  const [toRemove, setToRemove] = useState<Enrollment | null>(null);
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const shown = q
    ? active.filter((e) => e.full_name.toLowerCase().includes(q) || (e.username || '').toLowerCase().includes(q))
    : active;

  async function remove() {
    if (!toRemove) return;
    try {
      await setEnrollment.mutateAsync({ studentId: toRemove.student_id, status: 'removed' });
      toast.success(`${toRemove.full_name} removed from the class`);
    } catch (err) {
      toast.error((err as Error).message);
    }
    setToRemove(null);
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="font-sans text-base">Students</CardTitle>
        <CardDescription>{plural(active.length, 'enrolled student')}</CardDescription>
        <CardAction>
          <Button size="sm" variant="outline" onClick={onAdd}>
            <UserPlus /> Add student
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent>
        {active.length === 0 ? (
          <EmptyState
            icon={Users}
            title="No students yet"
            description="Share the student link or code, or create accounts for students who don't have an email."
            className="py-10"
          />
        ) : (
          <>
            {active.length > 8 && (
              <Input
                placeholder="Search by name or username"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className="mb-3 max-w-xs"
              />
            )}
            <div className="overflow-hidden rounded-lg border">
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted/50 hover:bg-muted/50">
                    <TableHead>Name</TableHead>
                    <TableHead>Username</TableHead>
                    <TableHead className="hidden sm:table-cell">Joined</TableHead>
                    <TableHead className="w-12" />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {shown.map((e) => (
                    <TableRow key={e.student_id}>
                      <TableCell className="font-medium">{e.full_name}</TableCell>
                      <TableCell className="font-mono text-xs text-muted-foreground">{e.username}</TableCell>
                      <TableCell className="hidden text-muted-foreground sm:table-cell">{formatDate(e.joined_at)}</TableCell>
                      <TableCell>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Remove ${e.full_name}`}
                          className="text-muted-foreground hover:text-destructive"
                          onClick={() => setToRemove(e)}
                        >
                          <UserMinus />
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                  {shown.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={4} className="py-6 text-center text-muted-foreground">
                        No students match “{query}”.
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </div>
          </>
        )}
      </CardContent>
      <ConfirmDialog
        open={toRemove !== null}
        onOpenChange={(o) => !o && setToRemove(null)}
        title={`Remove ${toRemove?.full_name ?? 'student'}?`}
        description="They leave this class, but their account and past work are kept. They can rejoin with the class code."
        confirmLabel="Remove"
        destructive
        onConfirm={remove}
      />
    </Card>
  );
}

export function ClassDetailPage() {
  const classId = Number(useParams().classId);
  const navigate = useNavigate();
  const { data, isPending, error, refetch, isFetching } = useClassDetail(classId);
  const archiveClass = useArchiveClass();
  const [addOpen, setAddOpen] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);

  if (isPending) {
    return (
      <div className="grid gap-4">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-32 rounded-xl" />
        <Skeleton className="h-64 rounded-xl" />
      </div>
    );
  }
  if (error || !data) {
    return (
      <>
        <PageHeader title="Class" crumbs={[{ label: 'Classes', to: '/classes' }]} />
        <EmptyState
          icon={Users}
          title="Class not found"
          description={(error as Error | null)?.message || 'It may have been archived, or belong to another teacher.'}
          action={<Button variant="outline" onClick={() => navigate('/classes')}>Back to classes</Button>}
        />
      </>
    );
  }

  const cls = data.class;
  const pending = data.enrollments.filter((e) => e.status === 'pending');
  const active = data.enrollments.filter((e) => e.status === 'active');
  const link = studentJoinLink(cls.join_code);

  async function archive() {
    try {
      await archiveClass.mutateAsync(cls.id);
      toast.success(`"${cls.name}" archived`);
      navigate('/classes');
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  return (
    <>
      <PageHeader
        title={cls.name}
        crumbs={[{ label: 'Classes', to: '/classes' }]}
        description={
          <>
            {cls.subject && <>{cls.subject} · </>}
            {Number(cls.requires_approval) ? 'New students need your approval' : 'Students join instantly with the code'}
          </>
        }
        actions={
          <>
            <Button variant="ghost" size="icon" aria-label="Refresh" onClick={() => refetch()} disabled={isFetching}>
              <RefreshCw className={isFetching ? 'animate-spin' : undefined} />
            </Button>
            <Button variant="outline" onClick={() => setArchiveOpen(true)}>
              <Archive /> Archive
            </Button>
            <Button onClick={() => setAddOpen(true)}>
              <UserPlus /> Add student
            </Button>
          </>
        }
      />

      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <div className="grid min-w-0 content-start gap-6">
          <PendingRequests classId={cls.id} pending={pending} />
          <Roster classId={cls.id} active={active} onAdd={() => setAddOpen(true)} />
        </div>

        <Card className="h-fit min-w-0 overflow-hidden pt-0">
          <div className="bg-gradient-to-br from-[#14213D] via-[#1D3A66] to-[#2F5DA8] px-6 py-5 text-white">
            <div className="text-xs font-medium tracking-wider text-white/70 uppercase">Join code</div>
            <div className="mt-1 font-mono text-3xl font-medium tracking-[0.2em]">{cls.join_code}</div>
          </div>
          <CardContent className="grid min-w-0 gap-4">
            <p className="text-sm text-muted-foreground">
              Students sign up at the student page with this code, or open the link below directly.
            </p>
            <div className="flex min-w-0 items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2">
              <Link2 className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 truncate font-mono text-xs">{link}</span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <CopyButton text={cls.join_code} message="Join code copied." label="Copy code" />
              <CopyButton text={link} message="Student link copied." label="Copy link" variant="default" />
            </div>
            <div className="flex items-center justify-between border-t pt-4 text-sm">
              <span className="text-muted-foreground">Enrolled</span>
              <Badge variant="secondary" className="font-mono">{active.length}</Badge>
            </div>
          </CardContent>
        </Card>
      </div>

      <AddStudentDialog classId={cls.id} open={addOpen} onOpenChange={setAddOpen} />
      <ConfirmDialog
        open={archiveOpen}
        onOpenChange={setArchiveOpen}
        title={`Archive "${cls.name}"?`}
        description="It disappears from your list and its join code stops working. Student accounts and past submissions are kept."
        confirmLabel="Archive class"
        destructive
        onConfirm={archive}
      />
    </>
  );
}
