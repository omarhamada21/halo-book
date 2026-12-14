import { NavLink, useLocation } from 'react-router-dom';
import {
  ArrowUpRight,
  ClipboardList,
  FileStack,
  Headphones,
  LayoutDashboard,
  MonitorCheck,
  ShieldCheck,
  Users
} from 'lucide-react';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail
} from '@/components/ui/sidebar';
import { classicConsoleUrl } from '@/lib/api';
import { useSession } from '@/lib/session';

type NavItem = { label: string; icon: typeof Users } & ({ to: string } | { classic: string });

// "classic" items are not rebuilt yet: they open that tab of the classic console.
const WORKSPACE: NavItem[] = [
  { label: 'Overview', icon: LayoutDashboard, to: '/' },
  { label: 'Classes & students', icon: Users, to: '/classes' }
];
const ASSESSMENTS: NavItem[] = [
  { label: 'Homework & essays', icon: ClipboardList, classic: 'portal' },
  { label: 'Listening tests', icon: Headphones, classic: 'mcq' },
  { label: 'Online exams', icon: MonitorCheck, classic: 'online-tests' },
  { label: 'Batch marking', icon: FileStack, classic: 'manual' }
];

function NavItems({ items }: { items: NavItem[] }) {
  const { pathname } = useLocation();
  return (
    <SidebarMenu>
      {items.map((item) => {
        const Icon = item.icon;
        if ('to' in item) {
          const active = item.to === '/' ? pathname === '/' : pathname.startsWith(item.to);
          return (
            <SidebarMenuItem key={item.label}>
              <SidebarMenuButton asChild isActive={active} tooltip={item.label}>
                <NavLink to={item.to}>
                  <Icon />
                  <span>{item.label}</span>
                </NavLink>
              </SidebarMenuButton>
            </SidebarMenuItem>
          );
        }
        return (
          <SidebarMenuItem key={item.label}>
            <SidebarMenuButton asChild tooltip={`${item.label} (classic console)`}>
              <a href={classicConsoleUrl(item.classic)}>
                <Icon />
                <span>{item.label}</span>
                <ArrowUpRight className="ml-auto size-3.5 opacity-50" />
              </a>
            </SidebarMenuButton>
          </SidebarMenuItem>
        );
      })}
    </SidebarMenu>
  );
}

export function AppSidebar() {
  const { isPlatformAdmin, org } = useSession();

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" asChild className="hover:bg-transparent active:bg-transparent">
              <NavLink to="/">
                <img
                  src="/mimir.jpg"
                  alt=""
                  className="size-8 shrink-0 rounded-full object-cover object-top ring-2 ring-sidebar-primary/70"
                />
                <div className="grid flex-1 text-left leading-tight">
                  <span className="truncate font-serif text-base font-semibold text-white">Mimir Marking</span>
                  <span className="truncate text-xs text-sidebar-foreground/70">{org?.name || 'Smart marking'}</span>
                </div>
              </NavLink>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>

      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupLabel className="text-sidebar-foreground/50">Workspace</SidebarGroupLabel>
          <SidebarGroupContent>
            <NavItems items={WORKSPACE} />
          </SidebarGroupContent>
        </SidebarGroup>
        <SidebarGroup>
          <SidebarGroupLabel className="text-sidebar-foreground/50">Assessments</SidebarGroupLabel>
          <SidebarGroupContent>
            <NavItems items={ASSESSMENTS} />
          </SidebarGroupContent>
        </SidebarGroup>
        {isPlatformAdmin && (
          <SidebarGroup>
            <SidebarGroupLabel className="text-sidebar-foreground/50">Platform</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                <SidebarMenuItem>
                  <SidebarMenuButton asChild tooltip="User accounts (classic console)">
                    <a href={classicConsoleUrl(undefined, { admin: '1' })}>
                      <ShieldCheck />
                      <span>User accounts</span>
                      <ArrowUpRight className="ml-auto size-3.5 opacity-50" />
                    </a>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        )}
      </SidebarContent>

      <SidebarFooter>
        <p className="px-2 pb-1 text-[11px] leading-snug text-sidebar-foreground/50 group-data-[collapsible=icon]:hidden">
          Items marked <ArrowUpRight className="inline size-3" /> open in the classic console while they are being
          redesigned.
        </p>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
