import { useRefreshEpoch } from "@/lib/refresh";
import { zoneOpt } from "@/lib/time";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { fetchCustomers, fetchOrders } from "../api/admin";
import type { Order } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { StatusTag } from "../components/StatusTag";
import { Pii } from "../components/Pii";
import { Money } from "../components/Money";

const ALL = "all";

// Список оновлюється кожні 5 с: статуси замовлень змінюються асинхронно (partner-mock, payment webhook).
export function OrdersPage() {
  const epoch = useRefreshEpoch();
  const navigate = useNavigate();
  const { can } = useAuth();
  const [orders, setOrders] = useState<Order[]>([]);
  const [q, setQ] = useState("");
  const [state, setState] = useState(ALL);
  const [updated, setUpdated] = useState("");
  const [customers, setCustomers] = useState<Record<string, string>>({});

  useEffect(() => {
    const load = () => {
      fetchOrders(q, state === ALL ? undefined : state).then((o) => {
        setOrders(o);
        setUpdated(new Date().toLocaleTimeString("uk-UA", zoneOpt()));
      });
    };
    load();
  }, [q, state, epoch]);

  useEffect(() => {
    fetchCustomers().then((cs) => setCustomers(Object.fromEntries(cs.map((c) => [c.id, c.name]))));
  }, []);

  const canPii = can("customers:pii_reveal");

  return (
    <Card>
      <CardHeader>
        <CardTitle>Замовлення</CardTitle>
        <CardDescription>Оновлено {updated}</CardDescription>
        <CardAction>
          <Badge variant="outline">Оновлення кожні 5 с</Badge>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="flex flex-wrap gap-3">
          <Input
            className="max-w-sm"
            placeholder="BK-ID, готель, місто або клієнт"
            aria-label="Пошук замовлень"
            onChange={(e) => setQ(e.target.value.trim())}
          />
          <Select
            value={state}
            onValueChange={(v) => setState(v ?? ALL)}
            items={[
              { value: ALL, label: "Усі стани" },
              { value: "confirmed", label: "Підтверджено" },
              { value: "pending", label: "Очікує" },
              { value: "failed", label: "Помилка" },
            ]}
          >
            <SelectTrigger className="w-56" aria-label="Стан бронювання">
              <SelectValue placeholder="Стан бронювання" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>Усі стани</SelectItem>
              <SelectItem value="confirmed">Підтверджено</SelectItem>
              <SelectItem value="pending">Очікує</SelectItem>
              <SelectItem value="failed">Помилка</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>ID</TableHead>
              <TableHead>Клієнт</TableHead>
              <TableHead>Готель</TableHead>
              <TableHead className="text-right">Сума</TableHead>
              <TableHead>Замовлення</TableHead>
              <TableHead>Оплата</TableHead>
              <TableHead>Кроки</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {orders.length === 0 && (
              <TableRow>
                <TableCell colSpan={7} className="py-8 text-center text-muted-foreground">Немає замовлень за цими умовами</TableCell>
              </TableRow>
            )}
            {orders.map((o) => (
              <TableRow key={o.id} className="cursor-pointer" onClick={() => navigate(`/orders/${o.id}`)}>
                <TableCell className="font-mono text-xs">{o.id}</TableCell>
                <TableCell>
                  <Pii value={canPii ? (customers[o.customerId] ?? (o.customerId || "—")) : "••••"} masked={!canPii} label="Ім'я клієнта" />
                </TableCell>
                <TableCell>{o.hotel ? `${o.hotel}, ` : ""}{o.city}</TableCell>
                <TableCell className="text-right"><Money eur={o.totalEur} currency={o.currency} /></TableCell>
                <TableCell><StatusTag kind="order" value={o.order} /></TableCell>
                <TableCell><StatusTag kind="payment" value={o.payment} /></TableCell>
                <TableCell><StatusTag kind="steps" value={o.steps} /></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
