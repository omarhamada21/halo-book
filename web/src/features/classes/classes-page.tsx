import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, Clock, GraduationCap, Plus, Users } from 'lucide-react';
import { toast } from 'sonner';
import { CopyButton, EmptyState } from '@/components/common';
import { PageHeader } from '@/components/page-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardFooter, CardHeader } from '@/components/ui/card';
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
import { Switch } from '@/components/ui/switch';
import { studentJoinLink } from '@/lib/api';
import { plural } from '@/lib/utils';
import { useClasses, useCreateClass, type ClassSummary } from './api';

function NewClassDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const navigate = useNavigate();
  const createClass = useCreateClass();
  const [name, setName] = useState('');
  const [subject, setSubject] = useState('');
  const [requiresApproval, setRequiresApproval] = useState(true);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    try {
      const { class: cls } = await createClass.mutateAsync({ name: name.trim(), subject: subject.trim(), requiresApproval });
      toast.success(`Class "${cls.name}" created`, { description: `Join code: ${cls.join_code}` });
      setName('');
      setSubject('');
      setRequiresApproval(true);
      onOpenChange(false);
      navigate(`/classes/${cls.id}`);
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="grid gap-5">
          <DialogHeader>
            <DialogTitle className="font-sans">New class</DialogTitle>
            <DialogDescription>Students join with a 6-character code or a link you share with them.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <Label htmlFor="class-name">Class name</Label>
            <Input id="class-name" placeholder="e.g. Grade 9 · Group B" value={name} onChange={(e) => setName(e.target.value)} autoFocus required />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="class-subject">
              Subject <span className="font-normal text-muted-foreground">(optional)</span>
            </Label>
            <Input id="class-subject" placeholder="e.g. English as a Second Language" value={subject} onChange={(e) => setSubject(e.target.value)} />
          </div>
          <div className="flex items-start justify-between gap-4 rounded-lg border bg-muted/40 p-3">
            <div>
              <Label htmlFor="class-approval">Approve new students</Label>
              <p className="mt-1 text-xs text-muted-foreground">
                {requiresApproval
                  ? 'Students who use the code wait until you approve them.'
                  : 'Anyone with the code joins instantly.'}
              </p>
            </div>
            <Switch id="class-approval" checked={requiresApproval} onCheckedChange={setRequiresApproval} />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!name.trim() || createClass.isPending}>
              {createClass.isPending ? 'Creating…' : 'Create class'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ClassCard({ cls }: { cls: ClassSummary }) {
  const active = Number(cls.active_count) || 0;
  const pending = Number(cls.pending_count) || 0;
  return (
    <Card className="group gap-0 py-0 transition-shadow hover:shadow-md">
      <CardHeader className="gap-1 p-5 pb-3">
        <div className="flex items-start justify-between gap-3">
          <Link to={`/classes/${cls.id}`} className="min-w-0">
            <h3 className="truncate font-sans text-base font-semibold group-hover:text-primary">{cls.name}</h3>
            <p className="truncate text-sm text-muted-foreground">{cls.subject || 'No subject'}</p>
          </Link>
          {pending > 0 && (
            <Badge className="shrink-0 border-transparent bg-warning-soft text-warning">
              <Clock /> {pending} waiting
            </Badge>
          )}
        </div>
      </CardHeader>
      <CardContent className="flex items-center gap-4 px-5 pb-4 text-sm">
        <span className="flex items-center gap-1.5 text-muted-foreground">
          <Users className="size-4" /> {plural(active, 'student')}
        </span>
        {cls.join_code && (
          <span className="flex items-center gap-1.5">
            <span className="text-muted-foreground">Code</span>
            <code className="rounded bg-secondary px-1.5 py-0.5 font-mono text-xs font-medium tracking-wider text-secondary-foreground">
              {cls.join_code}
            </code>
          </span>
        )}
      </CardContent>
      <CardFooter className="gap-2 border-t px-5 py-3">
        {cls.join_code && (
          <CopyButton text={studentJoinLink(cls.join_code)} message="Student link copied." label="Copy student link" variant="ghost" />
        )}
        <Button asChild size="sm" variant="ghost" className="ml-auto">
          <Link to={`/classes/${cls.id}`}>
            Manage <ArrowRight />
          </Link>
        </Button>
      </CardFooter>
    </Card>
  );
}

export function ClassesPage() {
  const { data: classes, isPending, error, refetch } = useClasses();
  const [dialogOpen, setDialogOpen] = useState(false);

  const newButton = (
    <Button onClick={() => setDialogOpen(true)}>
      <Plus /> New class
    </Button>
  );

  return (
    <>
      <PageHeader
        title="Classes & students"
        description="Create classes, share join codes, approve students and manage student accounts."
        actions={classes && classes.length > 0 ? newButton : undefined}
      />

      {isPending && (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-44 rounded-xl" />
          ))}
        </div>
      )}

      {error && (
        <EmptyState
          icon={GraduationCap}
          title="Couldn't load your classes"
          description={(error as Error).message}
          action={<Button variant="outline" onClick={() => refetch()}>Try again</Button>}
        />
      )}

      {classes && classes.length === 0 && (
        <EmptyState
          icon={GraduationCap}
          title="No classes yet"
          description="Create your first class to get a join code. Work you assign to a class appears on each student's page."
          action={newButton}
        />
      )}

      {classes && classes.length > 0 && (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {classes.map((cls) => (
            <ClassCard key={cls.id} cls={cls} />
          ))}
        </div>
      )}

      <NewClassDialog open={dialogOpen} onOpenChange={setDialogOpen} />
    </>
  );
}
