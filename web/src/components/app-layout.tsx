import { Outlet } from 'react-router-dom';
import { AlertTriangle, ArrowUpRight, Building2, Check, LogOut, Moon, Sun } from 'lucide-react';
import { AppSidebar } from '@/components/app-sidebar';
import { BreadcrumbProvider, TopBarBreadcrumb } from '@/components/page-header';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu';
import { Separator } from '@/components/ui/separator';
import { SidebarInset, SidebarProvider, SidebarTrigger } from '@/components/ui/sidebar';
import { classicConsoleUrl } from '@/lib/api';
import { useSession } from '@/lib/session';
import { useTheme } from '@/lib/theme';

const ROLE_LABEL: Record<string, string> = { root: 'Root user', admin: 'Platform admin', teacher: 'Teacher' };

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join('');
}

function UserMenu() {
  const { user, orgs, org, switchOrg, logout } = useSession();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" className="h-9 gap-2 px-2">
          <Avatar className="size-7">
            <AvatarFallback className="bg-primary text-xs font-semibold text-primary-foreground">
              {initials(user.name)}
            </AvatarFallback>
          </Avatar>
          <span className="hidden max-w-40 truncate text-sm font-medium sm:inline">{user.name}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel className="font-normal">
          <div className="font-medium">{user.name}</div>
          <div className="truncate text-xs text-muted-foreground">
            {user.email || user.username} · {ROLE_LABEL[user.role] || user.role}
          </div>
        </DropdownMenuLabel>
        {orgs.length > 1 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="text-xs text-muted-foreground">Organization</DropdownMenuLabel>
            {orgs.map((o) => (
              <DropdownMenuItem key={o.id} onSelect={() => switchOrg(o.id)}>
                <Building2 />
                <span className="truncate">{o.name}</span>
                {org?.id === o.id && <Check className="ml-auto" />}
              </DropdownMenuItem>
            ))}
          </>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <a href={classicConsoleUrl()}>
            <ArrowUpRight />
            Open classic console
          </a>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => logout()} variant="destructive">
          <LogOut />
          Log out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ThemeToggle() {
  const { theme, toggleTheme } = useTheme();
  return (
    <Button variant="ghost" size="icon" onClick={toggleTheme} aria-label="Toggle dark mode">
      {theme === 'dark' ? <Sun /> : <Moon />}
    </Button>
  );
}

export function AppLayout() {
  const { user } = useSession();
  const pending = user.status !== 'approved' && user.role !== 'admin' && user.role !== 'root';

  return (
    <BreadcrumbProvider>
    <SidebarProvider>
      <AppSidebar />
      <SidebarInset className="min-w-0">
        <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center gap-2 border-b bg-background/80 px-4 backdrop-blur supports-[backdrop-filter]:bg-background/70">
          <SidebarTrigger className="-ml-1" />
          <Separator orientation="vertical" className="mr-1 data-[orientation=vertical]:h-4" />
          <div className="min-w-0 flex-1">
            <TopBarBreadcrumb />
          </div>
          <ThemeToggle />
          <UserMenu />
        </header>
        {pending && (
          <div className="flex items-start gap-2 border-b border-warning/30 bg-warning-soft px-4 py-2.5 text-sm text-warning">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
            <span>
              <b>Account pending approval.</b> An administrator needs to approve your account before you can create
              classes or mark work.
            </span>
          </div>
        )}
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 md:px-8 md:py-8">
          <Outlet />
        </main>
      </SidebarInset>
    </SidebarProvider>
    </BreadcrumbProvider>
  );
}
