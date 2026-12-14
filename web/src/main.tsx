import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, RouterProvider } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Compass } from 'lucide-react';
import { AppLayout } from '@/components/app-layout';
import { EmptyState } from '@/components/common';
import { PageHeader } from '@/components/page-header';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Toaster } from '@/components/ui/sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ClassDetailPage } from '@/features/classes/class-detail-page';
import { ClassesPage } from '@/features/classes/classes-page';
import { OverviewPage } from '@/features/overview/overview-page';
import { SessionProvider } from '@/lib/session';
import { ThemeProvider } from '@/lib/theme';
import './index.css';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 30_000, refetchOnWindowFocus: true }
  }
});

function NotFound() {
  return (
    <>
      <PageHeader title="Page not found" />
      <EmptyState
        icon={Compass}
        title="This page doesn't exist"
        description="The link may be out of date."
        action={
          <Button asChild variant="outline">
            <a href="/app/">Go to overview</a>
          </Button>
        }
      />
    </>
  );
}

function BootScreen() {
  return (
    <div className="flex min-h-svh">
      <div className="hidden w-64 bg-sidebar md:block" />
      <div className="flex-1 p-8">
        <Skeleton className="mb-3 h-9 w-72" />
        <Skeleton className="mb-8 h-5 w-96 max-w-full" />
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-[106px] rounded-xl" />
          ))}
        </div>
      </div>
    </div>
  );
}

const router = createBrowserRouter(
  [
    {
      element: <AppLayout />,
      children: [
        { index: true, element: <OverviewPage /> },
        { path: 'classes', element: <ClassesPage /> },
        { path: 'classes/:classId', element: <ClassDetailPage /> },
        { path: '*', element: <NotFound /> }
      ]
    }
  ],
  { basename: '/app' }
);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider delayDuration={200}>
          <SessionProvider fallback={<BootScreen />}>
            <RouterProvider router={router} />
          </SessionProvider>
          <Toaster richColors closeButton position="bottom-right" />
        </TooltipProvider>
      </QueryClientProvider>
    </ThemeProvider>
  </StrictMode>
);
