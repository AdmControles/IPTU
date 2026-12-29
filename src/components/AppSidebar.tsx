import { useRef } from 'react';
import {
  BookOpen,
  CalendarClock,
  ClipboardList,
  Download,
  LayoutGrid,
  Map as MapIcon,
  PanelLeftClose,
  PanelLeftOpen,
  X,
} from 'lucide-react';

export type NavTabId =
  | 'workspace'
  | 'vencimentos'
  | 'mapa'
  | 'consultas'
  | 'download'
  | 'metricas';

interface NavItem {
  id: NavTabId;
  label: string;
  description: string;
  icon: typeof LayoutGrid;
  featured?: boolean;
}

const FEATURED_ITEM: NavItem = {
  id: 'workspace',
  label: 'Pagamento de Guias',
  description: 'Guias e valores por cidade',
  icon: LayoutGrid,
  featured: true,
};

const PRIMARY_ITEMS: NavItem[] = [
  {
    id: 'vencimentos',
    label: 'Vencimentos',
    description: 'Agenda, atrasos e gráfico',
    icon: CalendarClock,
  },
  {
    id: 'mapa',
    label: 'Mapa',
    description: 'Estados, cidades e valores',
    icon: MapIcon,
  },
  {
    id: 'consultas',
    label: 'Consultas',
    description: 'Acesso e motivos por portal',
    icon: ClipboardList,
  },
  {
    id: 'download',
    label: 'Download',
    description: 'Tabela unificada e CSV',
    icon: Download,
  },
];

const SECONDARY_ITEMS: NavItem[] = [
  {
    id: 'metricas',
    label: 'Métricas',
    description: 'Indicadores operacionais',
    icon: BookOpen,
  },
];

interface AppSidebarProps {
  activeTab: NavTabId;
  onSelectTab: (tab: NavTabId) => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
  onExpand: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

export function AppSidebar({
  activeTab,
  onSelectTab,
  collapsed,
  onToggleCollapse,
  onExpand,
  mobileOpen,
  onCloseMobile,
}: AppSidebarProps) {
  const awaitingMouseLeaveRef = useRef(false);

  function handleSelect(tab: NavTabId) {
    onSelectTab(tab);
    onCloseMobile();
  }

  function handleCollapseClick() {
    if (!collapsed) {
      awaitingMouseLeaveRef.current = true;
    } else {
      awaitingMouseLeaveRef.current = false;
    }
    onToggleCollapse();
  }

  function handleDesktopMouseEnter() {
    if (collapsed && !awaitingMouseLeaveRef.current) {
      onExpand();
    }
  }

  function handleDesktopMouseLeave() {
    awaitingMouseLeaveRef.current = false;
  }

  function renderItem(item: NavItem, isCollapsed: boolean, quiet = false) {
    const Icon = item.icon;
    const isActive = activeTab === item.id;
    const isFeatured = Boolean(item.featured);

    return (
      <button
        key={item.id}
        type="button"
        onClick={() => handleSelect(item.id)}
        aria-current={isActive ? 'page' : undefined}
        title={isCollapsed ? item.label : undefined}
        className={`relative flex w-full items-center rounded-lg text-left transition-all duration-150 ${
          isCollapsed
            ? 'justify-center px-2 py-2.5'
            : isFeatured
              ? 'justify-between gap-2 px-3 py-3'
              : quiet
                ? 'justify-between gap-2 px-3 py-2'
                : 'justify-between gap-2 px-3 py-2.5'
        } ${
          isActive
            ? 'bg-[var(--accent-primary)] text-white shadow-xs'
            : isFeatured
              ? 'bg-[var(--accent-soft)]/80 text-[var(--blue)] hover:bg-[var(--accent-soft)]'
              : quiet
                ? 'text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
                : 'text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
        }`}
      >
        <span
          className={`flex min-w-0 items-center ${
            isCollapsed ? 'justify-center' : 'items-start gap-3'
          }`}
        >
          <span
            className={`${isCollapsed ? '' : 'mt-0.5'} shrink-0 ${
              isActive
                ? 'text-blue-100'
                : isFeatured
                  ? 'text-[var(--blue)]'
                  : 'text-[var(--text-muted)]'
            }`}
          >
            <Icon className="h-4 w-4" strokeWidth={1.8} />
          </span>

          {!isCollapsed && (
            <span className="min-w-0">
              <span
                className={`block truncate leading-tight whitespace-nowrap ${
                  isFeatured
                    ? 'text-[13px] font-bold'
                    : quiet
                      ? 'text-xs font-medium'
                      : 'text-[13px] font-semibold'
                }`}
              >
                {item.label}
              </span>
              <span
                className={`mt-0.5 block truncate text-[11px] ${
                  isActive ? 'text-blue-100/85' : 'text-[var(--text-muted)]'
                }`}
              >
                {item.description}
              </span>
            </span>
          )}
        </span>
      </button>
    );
  }

  function renderContent(isCollapsed: boolean) {
    return (
      <div className="flex h-full flex-col">
        <div
          className={`flex items-center border-b border-[var(--border-subtle)] px-3 py-3 ${
            isCollapsed ? 'justify-center' : 'justify-between gap-2'
          }`}
        >
          {!isCollapsed && (
            <span className="px-1 text-xs font-bold tracking-wider text-[var(--text-secondary)] uppercase">
              Menu
            </span>
          )}

          <button
            type="button"
            onClick={handleCollapseClick}
            title={isCollapsed ? 'Expandir menu' : 'Minimizar menu'}
            aria-label={isCollapsed ? 'Expandir menu' : 'Minimizar menu'}
            className="hidden shrink-0 items-center justify-center rounded-lg p-1.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] md:inline-flex"
          >
            {isCollapsed ? (
              <PanelLeftOpen className="h-4 w-4" strokeWidth={1.8} />
            ) : (
              <PanelLeftClose className="h-4 w-4" strokeWidth={1.8} />
            )}
          </button>

          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Fechar menu"
            className="rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] md:hidden"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <nav
          aria-label="Navegação principal"
          className="flex flex-1 flex-col overflow-y-auto p-2.5"
        >
          <div className="mb-3.5 border-b border-[var(--border-subtle)] pb-3.5">
            {renderItem(FEATURED_ITEM, isCollapsed)}
          </div>

          <div className="space-y-1">
            {PRIMARY_ITEMS.map((item) => renderItem(item, isCollapsed))}
          </div>

          <div className="mt-auto space-y-1 border-t border-[var(--border-subtle)] pt-3.5">
            {SECONDARY_ITEMS.map((item) => renderItem(item, isCollapsed, true))}
          </div>
        </nav>
      </div>
    );
  }

  return (
    <>
      {/* Menu 1 Desktop */}
      <aside
        aria-label="Menu principal"
        onMouseEnter={handleDesktopMouseEnter}
        onMouseLeave={handleDesktopMouseLeave}
        className={`portal-menu-1 z-10 hidden shrink-0 flex-col border-r transition-[width] duration-200 ease-out md:flex md:h-full ${
          collapsed ? 'w-16' : 'w-52 xl:w-60'
        }`}
      >
        {renderContent(collapsed)}
      </aside>

      {/* Menu 1 Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden">
          <div
            onClick={onCloseMobile}
            aria-hidden="true"
            className="fixed inset-0 bg-slate-950/45"
          />
          <aside
            aria-label="Menu principal móvel"
            className="portal-menu-1 animate-panel-fade relative z-10 h-full w-72 max-w-[85vw] border-r shadow-xl"
          >
            {renderContent(false)}
          </aside>
        </div>
      )}
    </>
  );
}
