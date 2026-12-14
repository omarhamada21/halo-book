import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';

export type Crumb = { label: string; to?: string };

// The current page's breadcrumb trail, shown in the sticky top bar of the layout.
const BreadcrumbContext = createContext<{ trail: Crumb[]; setTrail: (t: Crumb[]) => void }>({
  trail: [],
  setTrail: () => {}
});

export function BreadcrumbProvider({ children }: { children: ReactNode }) {
  const [trail, setTrail] = useState<Crumb[]>([]);
  return <BreadcrumbContext.Provider value={{ trail, setTrail }}>{children}</BreadcrumbContext.Provider>;
}

export function TopBarBreadcrumb() {
  const { trail } = useContext(BreadcrumbContext);
  return (
    <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1 text-sm text-muted-foreground">
      {trail.map((c, i) => (
        <span key={i} className="flex min-w-0 items-center gap-1">
          {i > 0 && <ChevronRight className="size-3.5 shrink-0" />}
          {c.to ? (
            <Link to={c.to} className="truncate hover:text-foreground">
              {c.label}
            </Link>
          ) : (
            <span className="truncate font-medium text-foreground">{c.label}</span>
          )}
        </span>
      ))}
    </nav>
  );
}

// Title block at the top of every page.
export function PageHeader({
  title,
  description,
  crumbs = [],
  actions
}: {
  title: string;
  description?: ReactNode;
  crumbs?: Crumb[];
  actions?: ReactNode;
}) {
  const { setTrail } = useContext(BreadcrumbContext);
  const key = JSON.stringify([crumbs, title]);
  useEffect(() => {
    setTrail([...crumbs, { label: title }]);
    document.title = `${title} · Mimir Marking`;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, setTrail]);

  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4 md:mb-8">
      <div className="min-w-0">
        <h1 className="text-2xl font-semibold text-foreground md:text-3xl">{title}</h1>
        {description && <p className="mt-1.5 max-w-2xl text-sm text-muted-foreground md:text-base">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
