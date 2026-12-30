"use client";

import { useState } from "react";
import { ClipboardList, FolderOpen } from "lucide-react";
import { QueryState, Table } from "@/components/app/common";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/form";
import { EmptyState, Pagination } from "@/components/ui/primitives";
import { usePreparationCreators, usePreparations, useSenders, useShippingRoutes } from "@/lib/api/hooks";
import type { PreparationStatus } from "@/lib/api/types";
import { fmtDateTime } from "@/lib/format";
import { useSession } from "@/lib/session";

export const PREPARATION_STATUS: Record<PreparationStatus, { label: string; tone: "blue" | "green" | "slate" }> = {
  EN_PREPARACION: { label: "En preparación", tone: "blue" }, CONFIRMADA: { label: "Guías generadas", tone: "green" }, CANCELADA: { label: "Cancelada", tone: "slate" },
};

/** Manifiestos en preparación guardados en el servidor: buscar por fecha, ruta, remitente, usuario y estado, y continuar. */
export function PreparationList({ currentId, onOpen }: { currentId?: number; onOpen: (id: number) => void }) {
  const { me, can } = useSession();
  const pickSender = can("SENDERS_VIEW") && !me?.sender;
  const senders = useSenders({ active: true });
  const routes = useShippingRoutes();
  const creators = usePreparationCreators();
  const [f, setF] = useState({ status: "EN_PREPARACION", senderId: "", shippingRouteId: "", userId: "", from: "", to: "" });
  const [page, setPage] = useState(1);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => { setF({ ...f, [k]: e.target.value }); setPage(1); };
  const n = (v: string) => (v ? Number(v) : undefined);
  const q = usePreparations({ status: f.status || undefined, senderId: n(f.senderId), shippingRouteId: n(f.shippingRouteId), userId: n(f.userId),
    from: f.from || undefined, to: f.to || undefined, page: page - 1, size: 10 });
  return (
    <div>
      <div className="mb-3 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Field label="Estado"><Select value={f.status} onChange={set("status")}>
          <option value="">Todos</option>{Object.entries(PREPARATION_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
        </Select></Field>
        <Field label="Ruta"><Select value={f.shippingRouteId} onChange={set("shippingRouteId")}>
          <option value="">Todas</option>{routes.data?.map((r) => <option key={r.id} value={r.id}>{r.code} · {r.name}</option>)}
        </Select></Field>
        {pickSender && <Field label="Remitente"><Select value={f.senderId} onChange={set("senderId")}>
          <option value="">Todos</option>{senders.data?.content.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </Select></Field>}
        <Field label="Usuario"><Select value={f.userId} onChange={set("userId")}>
          <option value="">Todos</option>{creators.data?.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
        </Select></Field>
        <Field label="Desde"><Input type="date" value={f.from} max={f.to || undefined} onChange={set("from")} /></Field>
        <Field label="Hasta"><Input type="date" value={f.to} min={f.from || undefined} onChange={set("to")} /></Field>
      </div>
      <QueryState loading={q.isLoading} error={q.error} onRetry={() => q.refetch()}>
        {q.data?.content.length === 0 ? (
          <EmptyState icon={ClipboardList} title="No hay manifiestos guardados con estos filtros" description="Al subir un reporte de carga se guarda solo y aparece aquí." />
        ) : (
          <>
            <Table head={["Número", "Ruta", "Remitente", "Archivo", "Guías", "Piezas", "Último cambio", ""]}>
              {q.data?.content.map((p) => (
                <tr key={p.id} className={p.id === currentId ? "bg-brand-50/60" : "hover:bg-canvas"}>
                  <td className="px-4 py-3"><span className="font-mono font-semibold text-ink">{p.number}</span><span className="mt-1 block"><Badge tone={PREPARATION_STATUS[p.status].tone} size="sm">{PREPARATION_STATUS[p.status].label}</Badge></span></td>
                  <td className="px-4 py-3">{p.shippingRoute?.name ?? <span className="text-accent-700">Sin ruta</span>}</td>
                  <td className="px-4 py-3">{p.sender.name}</td>
                  <td className="px-4 py-3 text-[13px]">{p.load ? `Carga ${p.load}` : p.fileName}{p.load && <span className="block text-muted">{p.fileName}</span>}</td>
                  <td className="px-4 py-3">{p.total.guides}{p.manualGuides > 0 && <span className="block text-[12px] text-muted">{p.manualGuides} a mano</span>}</td>
                  <td className="px-4 py-3 font-bold">{p.total.pieces}</td>
                  <td className="px-4 py-3 text-[13px] text-muted">{fmtDateTime(p.updatedAt)}<span className="block">{p.updatedBy?.name ?? p.createdBy?.name}</span></td>
                  <td className="px-4 py-3 text-right">
                    {p.id === currentId ? <span className="text-[13px] font-semibold text-brand-700">Abierto</span>
                      : <Button size="sm" variant="soft" icon={<FolderOpen className="size-4" />} onClick={() => onOpen(p.id)} aria-label={`${p.status === "EN_PREPARACION" ? "Continuar" : "Ver"} ${p.number}`}>{p.status === "EN_PREPARACION" ? "Continuar" : "Ver"}</Button>}
                  </td>
                </tr>
              ))}
            </Table>
            {q.data && q.data.totalPages > 1 && <div className="border-t border-line-soft p-4"><Pagination page={page} pageCount={q.data.totalPages} total={q.data.totalElements} pageSize={q.data.size} onChange={setPage} /></div>}
          </>
        )}
      </QueryState>
    </div>
  );
}
