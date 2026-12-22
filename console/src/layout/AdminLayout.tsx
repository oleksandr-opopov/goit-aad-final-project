import { useEffect, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import {
  ActivityIcon, BellIcon, BookOpenIcon, BotIcon, ChartColumnIcon, CircleCheckIcon, ClipboardListIcon, FileSearchIcon, ImageIcon, KeyRoundIcon,
  LayoutDashboardIcon, LogOutIcon, MessageSquareIcon, SearchIcon, ShieldCheckIcon, ShoppingBagIcon, UsersIcon, WrenchIcon,
} from "lucide-react";
import { AvatarDialog, ChangePasswordDialog } from "../components/AccountDialogs";
import { useAuth } from "../auth/AuthContext";
import type { Permission } from "../auth/roles";
import { roleOfUser, roleTitle } from "../auth/access";
import { api, startSimulation, subscribeAlerts } from "../api/mock";
import type { Alert, SearchHit, ServiceHealth } from "../api/types";
import { StatusTag } from "../components/StatusTag";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverDescription, PopoverHeader, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupContent, SidebarGroupLabel, SidebarHeader, SidebarInset, SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { toast } from "@/components/ui/toast";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CURRENCIES, CURRENCY_META, useCurrency } from "../lib/currency";
import { TIME_ZONES, setZone, useTimeZone, zoneOpt, type TimeZoneId } from "../lib/time";
import { useRefreshEpoch } from "../lib/refresh";
import { LiveClock, RefreshRing } from "../components/RefreshRing";
import type { Currency } from "../api/types";

interface NavItem {
  to: string;
  label: string;
  icon: typeof LayoutDashboardIcon;
  permission?: Permission | Permission[]; // будь-яке з переліку дає доступ
}

const NAV: NavItem[] = [
  { to: "/", label: "Огляд", icon: LayoutDashboardIcon },
  { to: "/stats", label: "Статистика", icon: ChartColumnIcon, permission: "analytics:read" },
  { to: "/orders", label: "Замовлення", icon: ShoppingBagIcon, permission: "orders:read" },
  { to: "/approvals", label: "Погодження агентів", icon: CircleCheckIcon, permission: "approvals:read" },
  { to: "/customers", label: "Клієнти", icon: UsersIcon, permission: "customers:read" },
  { to: "/agents", label: "Агенти", icon: BotIcon, permission: ["agents:read", "agents:kb"] },
  { to: "/kb", label: "База знань", icon: BookOpenIcon, permission: "kb:read" },
  { to: "/feedback", label: "Відгуки і якість", icon: MessageSquareIcon, permission: "feedback:read" },
  { to: "/status-admin", label: "Стан системи", icon: ActivityIcon, permission: "status:read" },
  { to: "/maintenance", label: "Обслуговування", icon: WrenchIcon, permission: ["services:restart", "kb:reindex_all", "backups:read"] },
  { to: "/audit", label: "Журнал аудиту", icon: ClipboardListIcon, permission: "audit:read" },
  { to: "/users", label: "Користувачі і ролі", icon: ShieldCheckIcon, permission: "users:manage" },
];

const KIND_PERM: Record<SearchHit["kind"], Permission> = {
  order: "orders:read", customer: "customers:read", agent: "agents:read", kb: "kb:read", approval: "approvals:read",
};

// Алерт показується, лише якщо роль має право на розділ, куди він веде. Текст алерту теж може розкривати дані.
const LINK_PERM: [string, Permission][] = [
  ["/approvals", "approvals:read"], ["/orders", "orders:read"], ["/customers", "customers:read"], ["/kb", "kb:read"], ["/status", "status:read"],
];

export function AdminLayout() {
  const { session, logout, can, avatarOf } = useAuth();
  const has = (p: Permission | Permission[]) => (Array.isArray(p) ? p.some((x) => can(x)) : can(p));
  const alertVisible = (a: Alert) => {
    const rule = LINK_PERM.find(([prefix]) => a.link?.startsWith(prefix));
    return !rule || can(rule[1]);
  };
  const navigate = useNavigate();
  const location = useLocation();
  const { display, setDisplay } = useCurrency();
  const zone = useTimeZone();
  const epoch = useRefreshEpoch();
  const [dialog, setDialog] = useState<null | "password" | "avatar">(null);
  const avatarSrc = session ? avatarOf(session.userId) : undefined;
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [services, setServices] = useState<ServiceHealth[]>([]);
  const [kbAgents, setKbAgents] = useState<string[]>([]);

  // Алерти і стан сервісів — лише для ролей з правом status:read (сервер теж перевіряє).
  const canStatus = can("status:read");
  useEffect(() => {
    if (!canStatus) return;
    startSimulation();
    api.listAlerts().then(setAlerts);
    const off = subscribeAlerts((a) => {
      setAlerts((prev) => [a, ...prev].slice(0, 50));
      if (a.severity === "critical") toast.add({ title: "Критичний алерт", description: a.message });
    });
    return () => {
      off();
    };
  }, [canStatus]);

  // Стан сервісів і алерти оновлюються разом з рештою розділів (кожні 5 с).
  useEffect(() => {
    if (!canStatus) return;
    api.listServices().then(setServices);
    api.listAlerts().then(setAlerts);
  }, [canStatus, epoch]);

  // Куратор бази знань бачить лише агентів, які працюють з базою знань.
  useEffect(() => {
    if (!can("agents:kb") || can("agents:read")) return;
    api.listAgents().then((list) => setKbAgents(list.filter((a) => a.usesKb).map((a) => a.id)));
  }, [can]);

  // Пошук: debounce 250 мс, лише типи, на які є право (сервер теж фільтрує).
  useEffect(() => {
    const t = setTimeout(() => {
      if (!query.trim()) return setHits([]);
      api.search(query).then((all) => setHits(all.filter((h) => {
        if (h.kind !== "agent") return can(KIND_PERM[h.kind]);
        return can("agents:read") || (can("agents:kb") && kbAgents.includes(h.id));
      })));
    }, 250);
    return () => clearTimeout(t);
  }, [query, can, kbAgents]);

  const visibleAlerts = alerts.filter(alertVisible);
  const unread = visibleAlerts.filter((a) => !a.acked).length;
  const degraded = services.filter((s) => s.status !== "ok").length;
  const visibleNav = NAV.filter((n) => !n.permission || has(n.permission));

  const ackAlert = async (id: string) => {
    if (!session) return;
    await api.ackAlert(id, session.name);
    setAlerts((prev) => prev.map((a) => (a.id === id ? { ...a, acked: true } : a)));
  };

  const initials = session?.name.split(" ").map((w) => w[0]).slice(0, 2).join("") ?? "?";

  return (
    <SidebarProvider>
      <Sidebar variant="floating" collapsible="offcanvas">
        <SidebarHeader className="px-4 pt-5 pb-3">
          <div className="flex items-center gap-3">
            <div className="grid size-9 place-items-center rounded-xl bg-primary text-primary-foreground shadow-lift">
              <ActivityIcon className="size-5" />
            </div>
            <div className="flex min-w-0 flex-col leading-tight">
              <span className="truncate text-sm font-semibold">Travel Automation</span>
              <span className="truncate text-xs text-muted-foreground">Console</span>
            </div>
          </div>
        </SidebarHeader>
        <SidebarContent className="px-2">
          <SidebarGroup>
            <SidebarGroupLabel className="px-3 text-[11px] tracking-wider text-muted-foreground uppercase">Меню</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu className="gap-1">
                {visibleNav.map((n) => {
                  const active = n.to === "/" ? location.pathname === "/" : location.pathname.startsWith(n.to);
                  return (
                    <SidebarMenuItem key={n.to}>
                      <SidebarMenuButton
                        isActive={active}
                        tooltip={n.label}
                        render={<NavLink to={n.to} />}
                        className="h-10 rounded-xl px-3 text-sm font-medium data-[active=true]:bg-primary data-[active=true]:text-primary-foreground data-[active=true]:shadow-lift data-[active=true]:hover:bg-primary/90 data-[active=true]:hover:text-primary-foreground"
                      >
                        <n.icon />
                        <span>{n.label}</span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  );
                })}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        </SidebarContent>
        <SidebarFooter className="p-3">
          <div className="flex items-center gap-3 rounded-xl bg-accent/60 p-3">
            <Avatar className="size-9">
              {avatarSrc && <AvatarImage src={avatarSrc} alt="" />}
              <AvatarFallback className="bg-primary text-xs text-primary-foreground">{initials}</AvatarFallback>
            </Avatar>
            <div className="flex min-w-0 flex-col leading-tight">
              <span className="truncate text-sm font-medium">{session?.name}</span>
              <span className="truncate text-xs text-muted-foreground">{session ? roleTitle(roleOfUser(session.userId)) : ""}</span>
            </div>
          </div>
        </SidebarFooter>
      </Sidebar>

      <SidebarInset className="min-w-0 bg-transparent">
        <header className="sticky top-0 z-20 flex h-16 shrink-0 items-center gap-3 px-4 md:px-6">
          <div className="glass flex h-14 w-full items-center gap-3 rounded-2xl px-3 shadow-card ring-1 ring-foreground/5 md:px-4">
            <SidebarTrigger className="rounded-xl" />
            <div className="relative hidden min-w-0 flex-1 max-w-xl md:block">
              <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                className="h-9 rounded-xl border-transparent bg-muted/70 pl-9 shadow-none focus-visible:bg-background"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Пошук: замовлення, клієнти, агенти, КБ…"
                aria-label="Глобальний пошук"
              />
              {query.trim() && hits.length > 0 && (
                <div className="absolute top-full mt-2 w-full rounded-xl border bg-popover p-1 text-popover-foreground shadow-lift">
                  {hits.map((h) => (
                    <button
                      key={`${h.kind}:${h.id}`}
                      type="button"
                      className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm hover:bg-accent"
                      onClick={() => { setQuery(""); navigate(h.link); }}
                    >
                      <span className="font-medium">{h.title}</span>
                      <span className="truncate text-xs text-muted-foreground">{h.subtitle}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="ml-auto flex items-center gap-1 md:gap-2">
              <Select
                value={display}
                onValueChange={(v) => v && setDisplay(v as Currency)}
                items={CURRENCIES.map((c) => ({ value: c, label: `${CURRENCY_META[c].symbol} ${c}` }))}
              >
                <SelectTrigger size="sm" className="w-20 rounded-xl md:w-24" aria-label="Валюта відображення">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CURRENCIES.map((c) => (
                    <SelectItem key={c} value={c}>{CURRENCY_META[c].symbol} {c}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select
                value={zone}
                onValueChange={(v) => v && setZone(v as TimeZoneId)}
                items={TIME_ZONES.map((z) => ({ value: z.value, label: z.label }))}
              >
                <SelectTrigger size="sm" className="w-[5.25rem] rounded-xl sm:w-28" aria-label="Часовий пояс">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {TIME_ZONES.map((z) => (
                    <SelectItem key={z.value} value={z.value}>{z.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <span className="hidden xl:inline"><LiveClock zone={zone} /></span>
              <RefreshRing />
              {canStatus && (
                <Button variant="ghost" size="sm" className="hidden rounded-xl sm:inline-flex" onClick={() => navigate("/status-admin")} aria-label="Стан системи">
                  <span className={degraded ? "size-2 rounded-full bg-warning" : "size-2 rounded-full bg-success"} />
                  {degraded ? `${degraded} з деградацією` : "Сервіси працюють"}
                </Button>
              )}
              {canStatus && (
                <Popover>
                  <PopoverTrigger render={<Button variant="ghost" size="icon" aria-label="Сповіщення" className="relative rounded-xl" />}>
                    <BellIcon />
                    {unread > 0 && (
                      <Badge className="absolute -top-1 -right-1 h-4 min-w-4 bg-warning px-1 text-[10px] text-white">{unread}</Badge>
                    )}
                  </PopoverTrigger>
                  <PopoverContent align="end" className="w-[min(24rem,calc(100vw-2rem))]">
                    <PopoverHeader>
                      <PopoverTitle>Сповіщення</PopoverTitle>
                      <PopoverDescription>{unread} непрочитаних</PopoverDescription>
                    </PopoverHeader>
                    {visibleAlerts.length === 0 ? (
                      <p className="py-6 text-center text-sm text-muted-foreground">Немає сповіщень</p>
                    ) : (
                      <ul className="flex max-h-96 flex-col gap-2 overflow-y-auto">
                        {visibleAlerts.slice(0, 12).map((a) => (
                          <li key={a.id} className={`flex flex-col gap-1 rounded-xl border p-3 text-sm ${a.acked ? "opacity-55" : ""}`}>
                            <div className="flex items-center gap-2">
                              <StatusTag kind="severity" value={a.severity} />
                              <span className="text-xs text-muted-foreground">{a.source}</span>
                            </div>
                            <button type="button" className="text-left" onClick={() => a.link && navigate(a.link)}>{a.message}</button>
                            <div className="flex items-center justify-between text-xs text-muted-foreground">
                              <span>{new Date(a.ts).toLocaleTimeString("uk-UA", zoneOpt())}</span>
                              {!a.acked && can("alerts:ack") && (
                                <Button size="xs" variant="outline" onClick={() => ackAlert(a.id)}>Підтвердити</Button>
                              )}
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </PopoverContent>
                </Popover>
              )}

              <DropdownMenu>
                <DropdownMenuTrigger render={<Button variant="ghost" className="rounded-xl px-2" />}>
                  <Avatar className="size-8">
                    {avatarSrc && <AvatarImage src={avatarSrc} alt="" />}
                    <AvatarFallback className="bg-primary text-xs text-primary-foreground">{initials}</AvatarFallback>
                  </Avatar>
                  <span className="hidden max-w-32 truncate md:inline">{session?.name}</span>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56">
                  <DropdownMenuGroup>
                    <DropdownMenuLabel className="flex flex-col gap-0.5">
                      <span className="truncate text-sm font-medium text-foreground">{session?.name}</span>
                      <span className="text-xs font-normal text-muted-foreground">{session ? `Роль: ${roleTitle(roleOfUser(session.userId))}` : ""}</span>
                    </DropdownMenuLabel>
                  </DropdownMenuGroup>
                  <DropdownMenuSeparator />
                  <DropdownMenuGroup>
                    <DropdownMenuItem onClick={() => setDialog("avatar")}>
                      <ImageIcon />
                      Аватар
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => setDialog("password")}>
                      <KeyRoundIcon />
                      Змінити пароль
                    </DropdownMenuItem>
                  </DropdownMenuGroup>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={() => logout("manual")}>
                    <LogOutIcon />
                    Вийти
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1600px] flex-1 px-4 pt-2 pb-8 md:px-6 lg:px-8">
          <div key={zone} className="contents">
            <Outlet />
          </div>
        </main>
        <AvatarDialog open={dialog === "avatar"} onOpenChange={(v) => setDialog(v ? "avatar" : null)} />
        <ChangePasswordDialog open={dialog === "password"} onOpenChange={(v) => setDialog(v ? "password" : null)} />
        <footer className="px-4 pb-4 text-center text-xs text-muted-foreground md:px-6">
          <FileSearchIcon className="mr-1 inline size-3.5 align-[-2px]" />
          Дані замасковані за замовчуванням; відкриття фіксується в аудиті. Тестове середовище.
        </footer>
      </SidebarInset>
    </SidebarProvider>
  );
}
