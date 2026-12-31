"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Fragment, useEffect, useState, useSyncExternalStore } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  ArrowDown, ArrowUp, ChevronDown, CircleCheck, CircleX, CloudUpload, FileSpreadsheet, FileText, FolderOpen, LoaderCircle, Pencil, Plus, RefreshCw,
  Route, Save, Trash2, TriangleAlert, Upload,
} from "lucide-react";
import { InlineError, QueryState } from "@/components/app/common";
import { PostalFields } from "@/components/shared/postal-fields";
import { Badge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { ConfirmDialog, Modal } from "@/components/ui/overlay";
import { Card } from "@/components/ui/primitives";
import { useToast } from "@/components/ui/toast";
import { ApiError, api, errorMessage, saveBlob } from "@/lib/api/client";
import { qk, useGuideServices, useInvalidateOperation, useSenders, useShippingRoutes } from "@/lib/api/hooks";
import type { Address, Count, Preparation, PreparationImport, PreparationRow, Recipient } from "@/lib/api/types";
import { fmtDateTime, joinAddress, printedFolio } from "@/lib/format";
import { useSession } from "@/lib/session";
import { cn } from "@/lib/utils";
import { PACK_TYPES } from "./guide-form";
import { ManualGuideDialog } from "./manual-guide-dialog";
import { PREPARATION_STATUS, PreparationList } from "./preparation-list";
import { PreparationSession, type RowDraft, type SessionState, draftOf, rowBody, settingsOf } from "./preparation-session";

const plaza = (v: string) => v.replace(/[^a-zA-Z]/g, "").slice(0, 5).toUpperCase();
const piecesOf = (d: RowDraft) => d.items.reduce((s, i) => s + (/^\d+$/.test(i.qty) ? Number(i.qty) : 0), 0);
const orderCount = (orders: string) => orders.split(/[^A-Za-z0-9-]+/).filter((o) => o.length >= 3).length;

/**
 * Guías desde el reporte de carga (Excel). Al subir el archivo se guarda en el servidor un manifiesto en preparación por ruta;
 * cada cambio se guarda solo. Las guías se generan únicamente al revisar y confirmar.
 */
export function GuideImport() {
  const { me, can } = useSession();
  const router = useRouter();
  const params = useSearchParams();
  const toast = useToast();
  const invalidate = useInvalidateOperation();
  const raw = Number(params.get("preparacion"));
  const id = Number.isInteger(raw) && raw > 0 ? raw : null;
  const pickSender = can("SENDERS_VIEW") && !me?.sender;
  const senders = useSenders({ active: true });
  const [senderId, setSenderId] = useState<number | undefined>(undefined);
  const effectiveSender = me?.sender?.id ?? senderId ?? senders.data?.content[0]?.id;
  const [messages, setMessages] = useState<string[]>([]);
  const open = (next: number) => router.push(`/guias/importar?preparacion=${next}`);

  const upload = useMutation({
    mutationFn: (file: File) => {
      const fd = new FormData();
      fd.append("file", file);
      return api.post<PreparationImport>("/preparations/import", fd, pickSender && effectiveSender ? { senderId: effectiveSender } : undefined);
    },
    onSuccess: async (r) => {
      setMessages(r.messages);
      await invalidate();
      toast.success(`${r.current.number} ${r.resumed ? "ya estaba guardado" : "guardado"}`, r.resumed ? "Continúas donde se quedó." : "Puedes salir y seguir después: nada se pierde.");
      open(r.current.id);
    },
  });

  return (
    <div className="space-y-5">
      <Card className="p-5 sm:p-6">
        {pickSender && (
          <Field label="Remitente del archivo" className="mb-3 max-w-md">
            <Select value={effectiveSender ?? ""} onChange={(e) => setSenderId(Number(e.target.value))}>
              {senders.data?.content.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </Select>
          </Field>
        )}
        <label className={cn("flex cursor-pointer flex-col items-center gap-2 rounded-2xl border-2 border-dashed border-line text-center transition focus-within:border-brand-400 hover:border-brand-400 hover:bg-brand-50/40",
          id ? "p-4" : "p-8", upload.isPending && "pointer-events-none opacity-60")}>
          {upload.isPending ? <LoaderCircle className="size-8 animate-spin text-brand-600" /> : <Upload className={cn("text-brand-600", id ? "size-5" : "size-8")} />}
          <span className="font-bold text-ink">{upload.isPending ? "Leyendo y guardando…" : id ? "Subir otro archivo" : "Selecciona el reporte de carga (Excel)"}</span>
          {!id && <span className="text-sm text-muted">Se propone una guía por cliente y sucursal, y el manifiesto queda guardado automáticamente. Firmas, totales y encabezados repetidos no se cuentan como guías.</span>}
          <input type="file" className="sr-only" accept=".xlsx,.xls" disabled={upload.isPending || (pickSender && !effectiveSender)}
            onChange={(e) => { const f = e.target.files?.[0]; if (f) upload.mutate(f); e.target.value = ""; }} />
        </label>
        {upload.error && <div className="mt-3"><InlineError message={errorMessage(upload.error)} /></div>}
        {id && messages.length > 0 && <ul className="mt-3 space-y-1 text-sm text-accent-700">{messages.map((m) => <li key={m} className="flex gap-1.5"><TriangleAlert className="mt-0.5 size-4 shrink-0" />{m}</li>)}</ul>}
      </Card>
      {id ? <PreparationLoader key={id} id={id} onOpen={(n) => { setMessages([]); open(n); }} /> : (
        <Card className="p-5 sm:p-6">
          <h2 className="mb-1 text-base font-bold text-ink">Guardar / cargar manifiesto</h2>
          <p className="mb-4 text-sm text-muted">Manifiestos guardados. Continúa donde te quedaste, desde cualquier equipo.</p>
          <PreparationList onOpen={open} />
        </Card>
      )}
    </div>
  );
}

function PreparationLoader({ id, onOpen }: { id: number; onOpen: (id: number) => void }) {
  // gcTime 0: al volver se lee siempre lo que está en el servidor, no una copia del navegador.
  const q = useQuery({ queryKey: [...qk.preparations, "detail", id], queryFn: () => api.get<Preparation>(`/preparations/${id}`),
    gcTime: 0, staleTime: Infinity, refetchOnWindowFocus: false, refetchOnReconnect: false });
  return (
    <QueryState loading={q.isLoading} error={q.error} onRetry={() => q.refetch()}>
      {q.data && <PreparationEditor initial={q.data} onOpen={onOpen} />}
    </QueryState>
  );
}

type Dialog = { kind: "add" } | { kind: "edit"; row: PreparationRow } | { kind: "remove"; row: PreparationRow } | { kind: "route"; row?: PreparationRow }
  | { kind: "load" } | { kind: "review" } | { kind: "cancel" } | { kind: "discard" };

function PreparationEditor({ initial, onOpen }: { initial: Preparation; onOpen: (id: number) => void }) {
  const { can } = useSession();
  const toast = useToast();
  const invalidate = useInvalidateOperation();
  const services = useGuideServices();
  const [session] = useState(() => new PreparationSession(initial));
  const s = useSyncExternalStore(session.subscribe, session.getState, session.getState);
  const { prep } = s;
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [expanded, setExpanded] = useState<number | null>(null);
  const [summaryBusy, setSummaryBusy] = useState<"PDF" | "XLSX" | null>(null);
  const close = () => setDialog(null);
  const editable = prep.canEdit;
  const canRoute = editable && (!prep.shippingRoute || can("ROUTES_REASSIGN"));

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (session.unsaved) { void session.flush().catch(() => undefined); e.preventDefault(); } };
    const visible = () => { if (document.visibilityState === "visible") session.refresh(); else if (session.dirty) void session.flush().catch(() => undefined); };
    const online = () => { if (session.dirty) void session.flush().catch(() => undefined); };
    window.addEventListener("beforeunload", warn);
    window.addEventListener("online", online);
    document.addEventListener("visibilitychange", visible);
    return () => {
      window.removeEventListener("beforeunload", warn);
      window.removeEventListener("online", online);
      document.removeEventListener("visibilitychange", visible);
      // Al cambiar de pantalla se termina de guardar lo que faltaba.
      if (session.dirty) void session.flush().catch(() => undefined);
    };
  }, [session]);

  const draft = (r: PreparationRow) => s.rows[r.id] ?? draftOf(r);
  const settings = s.settings ?? settingsOf(prep);
  const included = prep.rows.filter((r) => draft(r).included);
  const withIssues = included.filter((r) => r.issues.length > 0);
  const run = async (call: (id: number, version: number) => Promise<Preparation>, retry = false) => {
    try {
      return await session.action(call, retry);
    } catch (e) {
      toast.error("No se guardó el cambio", errorMessage(e));
      return null;
    }
  };
  const move = (r: PreparationRow, by: -1 | 1) => {
    const ids = prep.rows.map((x) => x.id);
    const i = ids.indexOf(r.id);
    [ids[i], ids[i + by]] = [ids[i + by], ids[i]];
    void run((id, version) => api.put<Preparation>(`/preparations/${id}/order`, { version, rowIds: ids }));
  };

  const looseLpns = prep.ignoredRows.flatMap((x) => (x.reupload ? x.lpns ?? [] : []));

  /** Resumen (PDF o Excel) de lo que está guardado, antes o después de generar las guías. */
  async function downloadSummary(format: "PDF" | "XLSX") {
    setSummaryBusy(format);
    try {
      if (editable) await session.flush();
      const p = session.getState().prep;
      const rows = p.rows.filter((r) => r.included);
      const blob = await api.blobPost("/guides/import/summary", {
        senderId: p.sender.id, fileName: p.fileName, load: p.load, declaredPackages: p.declaredPackages, shippingRoute: p.shippingRoute?.name,
        excludedPieces: p.rows.filter((r) => !r.included).reduce((n, r) => n + piecesOf(draftOf(r)), 0),
        rows: rows.map((r) => {
          const a = r.recipient?.address ?? r.address;
          return {
            clientCode: r.recipient?.clientCode, route: r.route, clientName: r.clientName, orders: r.orders, city: a?.city, state: a?.state,
            destinationCode: r.destinationCode ?? p.defaultDestination, subRoute: r.subRoute, newClient: !r.recipientId,
            items: r.items.filter((i) => i.quantity).map((i) => ({ type: i.type, quantity: i.quantity })),
          };
        }),
      }, { format });
      saveBlob(blob, `resumen-${p.number}.${format === "PDF" ? "pdf" : "xlsx"}`);
    } catch (e) {
      toast.error("No se pudo generar el resumen", errorMessage(e));
    } finally {
      setSummaryBusy(null);
    }
  }

  const toolbar = (
    <div className="flex flex-wrap gap-2">
      {editable && <Button variant="secondary" icon={<Plus className="size-4" />} onClick={() => setDialog({ kind: "add" })}>Agregar guía</Button>}
      <Button variant="outline" icon={<Save className="size-4" />} onClick={() => { if (editable) void session.flush().catch(() => undefined); setDialog({ kind: "load" }); }}>Guardar / Cargar manifiesto</Button>
      <Button variant="outline" icon={<FileText className="size-4" />} loading={summaryBusy === "PDF"} disabled={!!summaryBusy || included.length === 0} onClick={() => void downloadSummary("PDF")}>Resumen PDF</Button>
      <Button variant="outline" icon={<FileSpreadsheet className="size-4" />} loading={summaryBusy === "XLSX"} disabled={!!summaryBusy || included.length === 0} onClick={() => void downloadSummary("XLSX")}>Resumen Excel</Button>
      {editable && (
        <Button icon={<CircleCheck className="size-5" />} disabled={included.length === 0}
          onClick={() => session.flush().then(() => setDialog({ kind: "review" })).catch((e) => toast.error("Falta guardar un cambio", errorMessage(e)))}>
          Revisar y generar guías
        </Button>
      )}
    </div>
  );
  const provisional = prep.status === "CONFIRMADA" && prep.rows.some((r) => r.guideId && !r.folio);

  return (
    <>
      <Card className="space-y-4 p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.14em] text-accent-600">Manifiesto en preparación</p>
            <h2 className="font-mono text-2xl font-bold text-ink">{prep.number}</h2>
            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              <Badge tone={PREPARATION_STATUS[prep.status].tone}>{PREPARATION_STATUS[prep.status].label}</Badge>
              {editable && <SaveBadge s={s} onRetry={() => void session.flush().catch(() => undefined)} />}
            </div>
          </div>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm sm:grid-cols-3">
            <Info label="Remitente">{prep.sender.name}</Info>
            <Info label="Archivo">{prep.fileName ?? "—"}</Info>
            {prep.load && <Info label="Carga">{prep.load}</Info>}
            <Info label="Creó">{prep.createdBy?.name} · {fmtDateTime(prep.createdAt)}</Info>
            <Info label="Último cambio">{prep.updatedBy?.name} · {fmtDateTime(prep.updatedAt)}</Info>
          </dl>
        </div>
        {s.save === "error" && <InlineError message={`No se guardó tu último cambio: ${s.error}`} />}
        {s.notice && (
          <div role="status" className="flex items-start justify-between gap-3 rounded-xl border border-accent-100 bg-accent-50 px-3 py-2.5 text-sm text-accent-700">
            <span>{s.notice}</span><button type="button" className="shrink-0 font-semibold" onClick={() => session.dismissNotice()}>Entendido</button>
          </div>
        )}
        {prep.status === "CONFIRMADA" && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
            <span>Generadas por <b>{prep.confirmedBy?.name}</b> el {fmtDateTime(prep.confirmedAt)}.{provisional ? " Siguen provisionales: el folio se asigna al confirmar las guías o al cerrar el manifiesto." : ""}</span>
            <span className="flex flex-wrap gap-2">
              {prep.manifest && <ButtonLink size="sm" href={`/manifiestos/${prep.manifest.id}`}>Ir al manifiesto {prep.manifest.name}</ButtonLink>}
              <ButtonLink size="sm" variant="outline" href="/guias">Ver guías</ButtonLink>
              {provisional && <Button size="sm" variant="ghost" className="text-red-600" onClick={() => setDialog({ kind: "discard" })}>Cancelar importación</Button>}
            </span>
          </div>
        )}
        {prep.status === "CANCELADA" && <p className="rounded-xl bg-canvas px-4 py-3 text-sm text-ink-soft">Cancelada: {prep.cancelReason}</p>}
        {prep.siblings.length > 1 && (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-semibold text-ink">Este archivo tiene {prep.siblings.length} rutas:</span>
            {prep.siblings.map((x) => (
              <button key={x.id} type="button" disabled={x.id === prep.id} onClick={() => onOpen(x.id)}
                className={cn("rounded-xl border px-3 py-1.5 text-left font-semibold", x.id === prep.id ? "border-brand-600 bg-brand-50 text-brand-700" : "border-line hover:border-brand-400")}>
                {x.shippingRoute?.name ?? "Sin ruta"} <span className="font-normal text-muted">· {x.guides} guías{x.status !== "EN_PREPARACION" ? ` · ${PREPARATION_STATUS[x.status].label.toLowerCase()}` : ""}</span>
              </button>
            ))}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-3 border-t border-line-soft pt-4 text-sm">
          <Route className="size-5 text-brand-600" />
          <div>
            <p className="font-semibold text-ink">Ruta de embarque: {prep.shippingRoute?.name ?? <span className="text-red-700">falta seleccionarla</span>}</p>
            {prep.shippingRoute && prep.shippingRoute.id === prep.defaultShippingRouteId && <p className="text-[13px] text-muted">Predeterminada del remitente</p>}
            {prep.routeChangeReason && <p className="text-[13px] text-muted">Motivo del cambio: {prep.routeChangeReason}</p>}
          </div>
          {canRoute && <Button size="sm" variant="outline" onClick={() => setDialog({ kind: "route" })}>{prep.shippingRoute ? "Cambiar ruta" : "Elegir ruta"}</Button>}
        </div>
        {editable && (
          <div className="grid gap-4 border-t border-line-soft pt-4 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Plaza destino por defecto" hint="Para clientes sin plaza"><Input value={settings.defaultDestination} maxLength={5} placeholder="CVA" className="font-mono uppercase" onChange={(e) => session.editSettings({ defaultDestination: plaza(e.target.value) })} /></Field>
            <Field label="Servicio"><Select value={settings.serviceType} onChange={(e) => session.editSettings({ serviceType: e.target.value })}>
              <option value="">El predeterminado</option>{services.data?.map((x) => <option key={x.code} value={x.code}>{x.code.charAt(0) + x.code.slice(1).toLowerCase()}</option>)}
            </Select></Field>
            <div className="space-y-2 self-end pb-1 text-sm sm:col-span-2">
              <label className="flex items-center gap-2"><input type="checkbox" checked={settings.keepLpn} onChange={(e) => session.editSettings({ keepLpn: e.target.checked })} /> Guardar los LPN de cada bulto</label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={settings.notesFromFile} onChange={(e) => session.editSettings({ notesFromFile: e.target.checked })} /> Agregar carga y LPN en las observaciones de cada guía</label>
            </div>
            <Field label="Observaciones del manifiesto" className="sm:col-span-2 lg:col-span-4"><Textarea rows={2} className="min-h-16" maxLength={1000} value={settings.notes} onChange={(e) => session.editSettings({ notes: e.target.value })} /></Field>
          </div>
        )}
      </Card>

      <TotalsCard prep={prep}>{toolbar}</TotalsCard>

      <Card className="overflow-hidden p-0">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1180px] text-sm">
            <thead className="bg-canvas text-left text-[12px] font-bold uppercase tracking-wide text-muted">
              <tr><th className="w-20 px-4 py-3">Incluir</th><th className="px-3 py-3">Cliente y sucursal</th><th className="px-3 py-3">Pedido(s)</th><th className="px-3 py-3">Bultos</th>
                <th className="px-3 py-3 text-right">Piezas</th><th className="px-3 py-3">Ruta / subruta</th><th className="px-3 py-3">Destino</th><th className="px-4 py-3">Estado</th></tr>
            </thead>
            <tbody className="divide-y divide-line-soft">
              {prep.rows.map((r, i) => (
                <GuideRow key={r.id} r={r} d={draft(r)} prep={prep} editable={editable} first={i === 0} last={i === prep.rows.length - 1} open={expanded === r.id}
                  canRoute={canRoute} onToggle={() => setExpanded(expanded === r.id ? null : r.id)} onChange={(p) => session.editRow(r.id, p)} onRelease={() => session.releaseRow(r.id)}
                  onMove={(by) => move(r, by)} onEdit={() => setDialog({ kind: "edit", row: r })} onRemove={() => setDialog({ kind: "remove", row: r })} onRoute={() => setDialog({ kind: "route", row: r })} />
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {editable && looseLpns.length > 0 && (
        <div role="alert" className="flex gap-2 rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" />
          <p><b>Vuelve a subir «{prep.fileName}» antes de generar.</b> Una lectura anterior tomó la firma del reporte como cliente. Ya se quitó, pero {looseLpns.length} bulto(s) deben regresar a su cliente: {looseLpns.join(", ")}. Lo que ya editaste se conserva.</p>
        </div>
      )}
      {prep.ignoredRows.length > 0 && (
        <Card className="p-5 text-sm">
          <details>
            <summary className="cursor-pointer font-semibold text-brand-700">{prep.ignoredRows.length} renglón(es) del archivo que no son guías</summary>
            <ul className="mt-2 space-y-1 text-ink-soft">{prep.ignoredRows.map((x, i) => <li key={i}>{x.row > 0 ? `Renglón ${x.row}: ` : ""}«{x.text}» — {x.reason}</li>)}</ul>
          </details>
        </Card>
      )}
      <Card className="flex flex-wrap items-center justify-between gap-3 p-5">
        <p className="text-sm">{withIssues.length > 0 ? <span className="font-semibold text-red-700">{withIssues.length} guía(s) con datos por corregir.</span> : <span className="text-muted">{included.length} guías seleccionadas.</span>}</p>
        {toolbar}
      </Card>
      {editable && <Button variant="ghost" className="text-red-600" icon={<CircleX className="size-4" />} onClick={() => setDialog({ kind: "cancel" })}>Cancelar esta preparación</Button>}
      <datalist id="tipos-bulto">{PACK_TYPES.map((t) => <option key={t} value={t} />)}</datalist>

      {(dialog?.kind === "add" || dialog?.kind === "edit") && (
        <ManualGuideDialog prep={prep} row={dialog.kind === "edit" ? dialog.row : undefined} onClose={close}
          onSave={(d, requestId) => dialog.kind === "edit"
            ? session.action((id, version) => api.put<Preparation>(`/preparations/${id}/rows/${dialog.row.id}`, { version, ...rowBody(d) }))
            : session.action((id, version) => api.post<Preparation>(`/preparations/${id}/rows`, { version, requestId, ...rowBody(d) }), true)} />
      )}
      <ConfirmDialog open={dialog?.kind === "remove"} onClose={close} title="¿Quitar esta guía?" confirmLabel="Quitar"
        description={dialog?.kind === "remove" ? `${dialog.row.clientName} se quita de ${prep.number}. Aún no tenía folio.` : ""}
        onConfirm={() => { if (dialog?.kind === "remove") { const rowId = dialog.row.id; void run((id, version) => api.del<Preparation>(`/preparations/${id}/rows/${rowId}`, { version })); } }} />
      {dialog?.kind === "route" && <RouteDialog prep={prep} row={dialog.row} session={session} onClose={close} onMoved={(p) => { void invalidate(); if (p.id !== prep.id) onOpen(p.id); }} />}
      {dialog?.kind === "review" && <ReviewDialog prep={prep} session={session} onClose={close} onDone={() => { void invalidate(); close(); }} />}
      {dialog?.kind === "cancel" && <CancelDialog prep={prep} session={session} onClose={close} />}
      {dialog?.kind === "discard" && <DiscardDialog prep={prep} onClose={close} onDone={() => { void invalidate(); close(); session.refresh(); }} />}
      <Modal open={dialog?.kind === "load"} onClose={close} size="xl" icon={<FolderOpen className="size-5" />} title="Guardar / cargar manifiesto"
        description="Todo se guarda solo en el servidor. Abre otro manifiesto para continuar exactamente donde se quedó.">
        {editable && (
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line p-4">
            <div className="text-sm"><p className="font-mono text-lg font-bold text-ink">{prep.number}</p><p className="text-muted">{prep.totals.total.guides} guías · {prep.totals.total.pieces} piezas · último cambio {fmtDateTime(prep.updatedAt)}</p></div>
            <div className="flex items-center gap-3"><SaveBadge s={s} /><Button icon={<Save className="size-4" />} loading={s.save === "saving"}
              onClick={() => session.flush().then(() => toast.success(`${prep.number} guardado`)).catch((e) => toast.error("No se pudo guardar", errorMessage(e)))}>Guardar ahora</Button></div>
          </div>
        )}
        <PreparationList currentId={prep.id} onOpen={(n) => session.flush().catch(() => undefined).then(() => { close(); onOpen(n); })} />
      </Modal>
    </>
  );
}

function Info({ label, children }: { label: string; children: React.ReactNode }) {
  return <div><dt className="text-[11px] font-bold uppercase tracking-wider text-subtle">{label}</dt><dd className="text-ink-soft">{children}</dd></div>;
}

function SaveBadge({ s, onRetry }: { s: SessionState; onRetry?: () => void }) {
  return (
    <span role="status" className="inline-flex items-center gap-2 text-sm font-semibold">
      {s.save === "saved" ? <span className="inline-flex items-center gap-1 text-emerald-700"><CircleCheck className="size-4" /> Guardado</span>
        : s.save === "error" ? <span className="inline-flex items-center gap-1 text-red-700"><CircleX className="size-4" /> Sin guardar</span>
          : <span className="inline-flex items-center gap-1 text-muted"><CloudUpload className="size-4" /> Guardando…</span>}
      {s.save === "error" && onRetry && <Button size="sm" variant="outline" icon={<RefreshCw className="size-4" />} onClick={onRetry}>Reintentar</Button>}
    </span>
  );
}

function TotalsCard({ prep, children }: { prep: Preparation; children: React.ReactNode }) {
  const t = prep.totals;
  const rows: [string, Count, string?][] = [["Archivo original", t.original, "text-muted"], ["Del Excel (incluidas)", t.excel], ["Agregadas a mano", t.manual], ["Total del manifiesto", t.total, "font-bold text-ink"]];
  const match = prep.declaredPackages == null ? null : prep.declaredPackages === t.batchOriginalPieces;
  return (
    <Card className="space-y-4 p-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <table className="text-sm" data-testid="totales">
          <thead><tr className="text-[11px] font-bold uppercase tracking-wider text-subtle"><th /><th className="px-4 text-right">Guías</th><th className="px-4 text-right">Pedidos</th><th className="px-4 text-right">Piezas</th></tr></thead>
          <tbody>{rows.map(([label, c, cls]) => <tr key={label} className={cls}><th scope="row" className="py-1 pr-4 text-left font-[inherit]">{label}</th><td className="px-4 text-right">{c.guides}</td><td className="px-4 text-right">{c.orders}</td><td className="px-4 text-right">{c.pieces}</td></tr>)}</tbody>
        </table>
        <div className="space-y-2 text-sm text-ink-soft">
          <p><b>{t.clients}</b> clientes{t.excluded > 0 && <> · <b>{t.excluded}</b> guía(s) sin incluir</>}</p>
          <p>{t.byType.map((x) => `${x.quantity} ${x.name}`).join(" · ") || "Sin bultos"}</p>
          {match === true && <Badge tone="green" icon={CircleCheck}>El archivo coincide con lo que declara ({prep.declaredPackages})</Badge>}
          {match === false && <Badge tone="red" icon={CircleX}>El archivo declara {prep.declaredPackages} bultos y se leyeron {t.batchOriginalPieces}</Badge>}
        </div>
      </div>
      {children}
    </Card>
  );
}

function GuideRow({ r, d, prep, editable, first, last, open, canRoute, onToggle, onChange, onRelease, onMove, onEdit, onRemove, onRoute }: {
  r: PreparationRow; d: RowDraft; prep: Preparation; editable: boolean; first: boolean; last: boolean; open: boolean; canRoute: boolean;
  onToggle: () => void; onChange: (p: Partial<RowDraft>) => void; onRelease: () => void; onMove: (by: -1 | 1) => void; onEdit: () => void; onRemove: () => void; onRoute: () => void;
}) {
  const manual = r.source === "MANUAL";
  // Las agregadas a mano se corrigen en su ventana (se validan completas); las del Excel, en el renglón.
  const inline = editable && !manual;
  const options = [r.recipient, ...r.suggestions].filter((x, i, all): x is Recipient => !!x && all.findIndex((y) => y?.id === x.id) === i);
  const catalog = options.find((o) => o.id === d.recipientId);
  const address = catalog ? catalog.address : d.address;
  const pieces = piecesOf(d);
  const setA = (k: keyof Address) => (e: React.ChangeEvent<HTMLInputElement>) => onChange({ address: { ...d.address, [k]: e.target.value } });
  const setItem = (i: number, p: Partial<RowDraft["items"][number]>) => onChange({ items: d.items.map((x, j) => (j === i ? { ...x, ...p } : x)) });
  const blur = (e: React.FocusEvent<HTMLTableRowElement>) => { if (!e.currentTarget.contains(e.relatedTarget)) onRelease(); };
  return (
    <Fragment>
      <tr onBlur={blur} className={cn(!d.included && "opacity-60", d.included && r.issues.length > 0 && "bg-red-50/50")}>
        <td className="px-4 py-3 align-top">
          <div className="flex items-start gap-2">
            <input type="checkbox" className="mt-2" aria-label={`Incluir guía de ${d.clientName}`} checked={d.included} disabled={!editable} onChange={(e) => onChange({ included: e.target.checked })} />
            <div className="text-center"><span className="text-[13px] font-bold text-muted">{r.position}</span>
              {editable && <span className="flex flex-col">
                <button type="button" className="p-0.5 text-muted hover:text-brand-700 disabled:opacity-30" disabled={first} aria-label={`Subir ${d.clientName}`} onClick={() => onMove(-1)}><ArrowUp className="size-3.5" /></button>
                <button type="button" className="p-0.5 text-muted hover:text-brand-700 disabled:opacity-30" disabled={last} aria-label={`Bajar ${d.clientName}`} onClick={() => onMove(1)}><ArrowDown className="size-3.5" /></button>
              </span>}
            </div>
          </div>
        </td>
        <td className="max-w-80 px-3 py-3 align-top">
          {inline ? <Input className="h-8 min-w-48 text-[13px] font-semibold" value={d.clientName} maxLength={120} aria-label="Cliente" onChange={(e) => onChange({ clientName: e.target.value })} />
            : <p className="font-semibold text-ink">{d.clientName}</p>}
          <p className="mt-1 text-[12px] text-muted">
            {r.origin?.branch != null && <Badge tone="blue" size="sm">Sucursal {r.origin.branch} de {r.origin.branchCount}</Badge>} {joinAddress(address) || r.origin?.addressText || <span className="text-red-700">Sin dirección de entrega</span>}
          </p>
          {inline && options.length > 0 && (
            <Select className="mt-1 h-8 text-[12px]" aria-label="Sucursal en el catálogo" value={String(d.recipientId ?? "new")}
              onChange={(e) => {
                const rec = options.find((o) => String(o.id) === e.target.value);
                onChange(rec ? { recipientId: rec.id, subRoute: rec.subRoute ?? d.subRoute, destinationCode: rec.destinationCode ?? d.destinationCode } : { recipientId: null });
              }}>
              <option value="new">Cliente o sucursal nueva (dirección del archivo)</option>
              {options.map((o) => <option key={o.id} value={o.id}>{o.fullName} — {joinAddress(o.address) || "sin dirección"}{o.subRoute ? ` · ${o.subRoute}` : ""}</option>)}
            </Select>
          )}
          {!d.recipientId && <p className="mt-1 text-[12px] text-accent-700">{d.branchOfId ? "Sucursal nueva: se dará de alta en el catálogo" : "Se dará de alta en el catálogo"}</p>}
          <span className="mt-1 flex flex-wrap gap-3 text-[12px] font-semibold text-brand-700">
            <button type="button" className="inline-flex items-center gap-1" aria-expanded={open} onClick={onToggle}><ChevronDown className={cn("size-3.5 transition", open && "rotate-180")} /> Dirección y notas</button>
            {editable && manual && <button type="button" className="inline-flex items-center gap-1" onClick={onEdit}><Pencil className="size-3.5" /> Editar</button>}
            {editable && manual && <button type="button" className="inline-flex items-center gap-1 text-red-600" onClick={onRemove}><Trash2 className="size-3.5" /> Quitar</button>}
          </span>
        </td>
        <td className="px-3 py-3 align-top">{inline ? <Input className="h-8 w-36 min-w-36 font-mono text-[13px]" value={d.orders} maxLength={500} title={d.orders} aria-label="Pedidos" onChange={(e) => onChange({ orders: e.target.value })} /> : <span className="font-mono text-[13px]">{d.orders || "—"}</span>}
          <p className="mt-1 text-[11px] text-subtle">{orderCount(d.orders)} pedido(s)</p></td>
        <td className="px-3 py-3 align-top">
          <div className="space-y-1">
            {d.items.map((it, i) => inline ? (
              <div key={i} className="flex items-center gap-1">
                <Input className="h-8 w-14 min-w-14 px-1 text-center text-[13px] font-bold" inputMode="numeric" value={it.qty} placeholder="—" aria-label={`Cantidad de ${it.type}`} onChange={(e) => setItem(i, { qty: e.target.value.replace(/\D/g, "").slice(0, 4) })} />
                <Input className="h-8 w-28 min-w-28 text-[13px]" list="tipos-bulto" value={it.type} maxLength={60} aria-label="Tipo de bulto" onChange={(e) => setItem(i, { type: e.target.value })} />
                <button type="button" aria-label={`Quitar ${it.type}`} className="shrink-0 p-1.5 text-red-600" onClick={() => onChange({ items: d.items.filter((_, j) => j !== i) })}><Trash2 className="size-4 shrink-0" /></button>
              </div>
            ) : <p key={i}>{it.qty || "—"} {it.type}</p>)}
            {inline && <button type="button" className="inline-flex items-center gap-1 text-[12px] font-semibold text-brand-700" onClick={() => onChange({ items: [...d.items, { type: PACK_TYPES.find((t) => !d.items.some((x) => x.type.toLowerCase() === t.toLowerCase())) ?? "Caja", qty: "" }] })}><Plus className="size-3.5" /> Tipo de bulto</button>}
          </div>
        </td>
        <td className="px-3 py-3 text-right align-top"><span className="text-base font-bold text-ink">{pieces}</span>{r.origin && pieces !== r.origin.pieces && <p className="text-[11px] font-semibold text-accent-700">Archivo: {r.origin.pieces}</p>}</td>
        <td className="px-3 py-3 align-top">{inline ? <div className="space-y-1">
          <Input className="h-8 w-24 text-[13px]" value={d.route} maxLength={20} placeholder="Ruta" aria-label="Ruta del cliente" onChange={(e) => onChange({ route: e.target.value })} />
          <Input className="h-8 w-24 font-mono text-[13px] uppercase" value={d.subRoute} maxLength={20} placeholder="Subruta" aria-label="Subruta" onChange={(e) => onChange({ subRoute: e.target.value.toUpperCase() })} />
        </div> : <span>{d.route || "—"}<span className="block font-mono">{d.subRoute || "—"}</span></span>}</td>
        <td className="px-3 py-3 align-top">{inline ? <Input className="h-8 w-20 font-mono uppercase" value={d.destinationCode} placeholder={prep.defaultDestination ?? ""} maxLength={5} aria-label="Plaza destino" onChange={(e) => onChange({ destinationCode: plaza(e.target.value) })} /> : <span className="font-mono">{d.destinationCode || prep.defaultDestination || "—"}</span>}</td>
        <td className="max-w-64 px-4 py-3 align-top text-[13px]">
          <Badge size="sm" tone={manual ? "orange" : "slate"}>{manual ? "Agregada a mano" : "Excel"}</Badge>
          {r.guideId ? <Link href={`/guias/${r.guideId}`} className="mt-1 block font-semibold text-brand-700">{r.folio ? printedFolio(r.folio) : "Provisional (sin folio)"}</Link>
            : !d.included ? <p className="mt-1 text-muted">No se generará</p>
              : r.issues.length > 0 ? <ul className="mt-1 space-y-0.5 text-red-700">{r.issues.map((p) => <li key={p} className="flex gap-1"><TriangleAlert className="mt-0.5 size-3.5 shrink-0" />{p}</li>)}</ul>
                : prep.status === "EN_PREPARACION" && <p className="mt-1 text-emerald-700">Lista</p>}
          {inline && (d.allowDuplicateOrder || r.issues.some((p) => p.startsWith("El pedido"))) && (
            <label className="mt-1 flex items-center gap-1"><input type="checkbox" checked={d.allowDuplicateOrder} onChange={(e) => onChange({ allowDuplicateOrder: e.target.checked })} /> Es otro envío</label>
          )}
          {r.warnings.length > 0 && <ul className="mt-1 space-y-0.5 text-accent-700">{r.warnings.map((w) => <li key={w}>Revisar: {w}</li>)}</ul>}
        </td>
      </tr>
      {open && (
        <tr onBlur={blur} className="bg-canvas/50">
          <td />
          <td colSpan={7} className="px-3 pb-4">
            <div className="grid gap-3 pt-2 sm:grid-cols-3">
              {inline && !d.recipientId ? <>
                <Field label="Calle y número"><Input value={d.address.street ?? ""} maxLength={200} onChange={setA("street")} /></Field>
                <PostalFields value={d.address} onChange={(p) => onChange({ address: { ...d.address, ...p } })} />
              </> : <p className="text-sm sm:col-span-3"><b>Entrega:</b> {joinAddress(address) || "Sin dirección"}{catalog && inline && <span className="block text-[12px] text-muted">Es la dirección del catálogo. Si este envío va a otro lugar, elige «Cliente o sucursal nueva» en el renglón.</span>}</p>}
              {inline ? <Field label="Notas" className="sm:col-span-3"><Textarea rows={2} className="min-h-16" maxLength={1000} value={d.notes} onChange={(e) => onChange({ notes: e.target.value })} /></Field>
                : d.notes && <p className="text-sm sm:col-span-3"><b>Notas:</b> {d.notes}</p>}
              {r.origin && <p className="text-[12px] text-muted sm:col-span-3">En el archivo: {r.origin.addressText || "sin dirección"} · {r.origin.pieces} piezas{r.packages.length > 0 && <> · LPN: {r.packages.map((l) => `${l.lpn ?? "—"} (${l.type}${l.order ? ` / ${l.order}` : ""})`).join(", ")}</>}</p>}
              {canRoute && prep.shippingRoute && <div className="sm:col-span-3"><Button size="sm" variant="outline" icon={<Route className="size-4" />} onClick={onRoute}>Pasar sólo esta guía a otra ruta de embarque</Button></div>}
            </div>
          </td>
        </tr>
      )}
    </Fragment>
  );
}

function RouteDialog({ prep, row, session, onClose, onMoved }: { prep: Preparation; row?: PreparationRow; session: PreparationSession; onClose: () => void; onMoved: (p: Preparation) => void }) {
  const routes = useShippingRoutes(true);
  const [routeId, setRouteId] = useState("");
  const [reason, setReason] = useState("");
  const needsReason = !!prep.shippingRoute;
  const m = useMutation({
    mutationFn: () => session.action((id, version) => api.post<Preparation>(`/preparations/${id}${row ? `/rows/${row.id}` : ""}/route`, { version, shippingRouteId: Number(routeId), reason: reason.trim() || undefined })),
    onSuccess: (p) => { onClose(); onMoved(p); },
  });
  return (
    <Modal open onClose={() => !m.isPending && onClose()} size="sm" icon={<Route className="size-5" />} title={row ? "Pasar la guía a otra ruta" : "Ruta de embarque"}
      description={row ? `${row.clientName} pasa a la preparación de la otra ruta.` : "Si el archivo ya tiene otra preparación en esa ruta, se juntan."}
      footer={<><Button variant="outline" onClick={onClose} disabled={m.isPending}>Cancelar</Button><Button loading={m.isPending} disabled={!routeId || m.isPending || (needsReason && !reason.trim())} onClick={() => m.mutate()}>Guardar ruta</Button></>}>
      <div className="space-y-4">
        <Field label="Ruta" required><Select value={routeId} onChange={(e) => setRouteId(e.target.value)}>
          <option value="">Selecciona…</option>{routes.data?.filter((r) => r.id !== prep.shippingRoute?.id).map((r) => <option key={r.id} value={r.id}>{r.code} · {r.name}</option>)}
        </Select></Field>
        {needsReason && <Field label="Motivo del cambio" required><Textarea rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>}
        <InlineError message={m.error ? errorMessage(m.error) : null} />
      </div>
    </Modal>
  );
}

function ReviewDialog({ prep, session, onClose, onDone }: { prep: Preparation; session: PreparationSession; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const rows = prep.rows.filter((r) => r.included);
  const t = prep.totals;
  const branches = new Set(rows.map((r) => r.recipientId ?? `${r.clientName}|${joinAddress(r.address)}`.toLowerCase())).size;
  const issues = rows.filter((r) => r.issues.length > 0);
  const warnings = rows.filter((r) => r.warnings.length > 0);
  const m = useMutation({
    mutationFn: (assignFolios: boolean) => session.action((id, version) => api.post<Preparation>(`/preparations/${id}/confirm`, { version, assignFolios })),
    onSuccess: (p, folios) => {
      toast.success(`${p.rows.filter((r) => r.guideId).length} guías generadas en ${p.manifest?.name ?? "su manifiesto"}`, folios ? "Ya tienen folio." : "Quedaron provisionales, sin folio.");
      onDone();
    },
  });
  const blocked = issues.length > 0 || !prep.shippingRoute || m.isPending;
  const problems = m.error instanceof ApiError ? (m.error.data.problems as string[] | undefined) : undefined;
  const stats: [string, number][] = [["Guías", t.total.guides], ["Clientes", t.clients], ["Sucursales", branches], ["Pedidos", t.total.orders], ["Piezas", t.total.pieces], ["Del Excel", t.excel.guides], ["A mano", t.manual.guides]];
  return (
    <Modal open onClose={() => !m.isPending && onClose()} size="xl" icon={<CircleCheck className="size-5" />} title="Revisar y generar guías"
      description={`${prep.number} · ${prep.sender.name}. Se generan todas o ninguna; todavía no se cierra ni se despacha el manifiesto.`}
      footer={<>
        <Button variant="outline" onClick={onClose} disabled={m.isPending}>Volver a editar</Button>
        <Button variant={prep.canAssignFolios ? "outline" : "primary"} disabled={blocked} loading={m.isPending && m.variables === false} onClick={() => m.mutate(false)}>Enviar como provisionales (sin folio)</Button>
        {prep.canAssignFolios && <Button disabled={blocked} loading={m.isPending && m.variables === true} icon={<CircleCheck className="size-4" />} onClick={() => m.mutate(true)}>Confirmar {t.total.guides} guías con folio</Button>}
      </>}>
      <div className="space-y-4 text-sm">
        <p>Ruta de embarque: <b className={prep.shippingRoute ? "text-ink" : "text-red-700"}>{prep.shippingRoute?.name ?? "falta elegirla"}</b></p>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">{stats.map(([l, v]) => <div key={l} className="rounded-xl bg-canvas px-3 py-2"><p className="text-[11px] font-bold uppercase tracking-wider text-subtle">{l}</p><p className="text-xl font-bold text-ink">{v}</p></div>)}</div>
        <p><b>Tipos de bulto:</b> {t.byType.map((x) => `${x.quantity} ${x.name}`).join(" · ")}</p>
        <p className="text-muted">Excel: {t.excel.guides} guías, {t.excel.orders} pedidos, {t.excel.pieces} piezas. A mano: {t.manual.guides} guías, {t.manual.orders} pedidos, {t.manual.pieces} piezas.{t.excluded > 0 && ` ${t.excluded} guía(s) no se incluyen.`}</p>
        {prep.notes && <p><b>Observaciones:</b> {prep.notes}</p>}
        {issues.length > 0 && <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-red-700"><p className="font-bold">Corrige antes de generar</p><ul className="mt-1 list-disc pl-5">{issues.map((r) => <li key={r.id}>{r.clientName}: {r.issues.join(" ")}</li>)}</ul></div>}
        {warnings.length > 0 && <div className="rounded-xl border border-accent-100 bg-accent-50 p-3 text-accent-700"><p className="font-bold">Advertencias por revisar</p><ul className="mt-1 list-disc pl-5">{warnings.map((r) => <li key={r.id}>{r.clientName}: {r.warnings.join(" ")}</li>)}</ul></div>}
        <div className="max-h-72 overflow-auto rounded-xl border border-line">
          <table className="w-full min-w-[640px] text-left text-[13px]">
            <thead className="sticky top-0 bg-canvas text-[11px] uppercase tracking-wider text-subtle"><tr><th className="px-3 py-2">#</th><th>Cliente y sucursal</th><th>Pedido(s)</th><th>Subruta</th><th>Bultos</th><th className="pr-3 text-right">Piezas</th></tr></thead>
            <tbody className="divide-y divide-line-soft">{rows.map((r) => (
              <tr key={r.id}><td className="px-3 py-2">{r.position}</td><td className="py-2"><b className="text-ink">{r.clientName}</b>{r.source === "MANUAL" && <span className="ml-1.5 text-accent-700">(a mano)</span>}<span className="block text-muted">{joinAddress(r.recipient?.address ?? r.address)}</span></td>
                <td className="py-2 font-mono">{r.orders ?? "—"}</td><td className="py-2 font-mono">{r.subRoute ?? "—"}</td><td className="py-2">{r.items.map((i) => `${i.quantity ?? "—"} ${i.type}`).join(", ")}</td><td className="py-2 pr-3 text-right font-bold">{piecesOf(draftOf(r))}</td></tr>
            ))}</tbody>
          </table>
        </div>
        <InlineError message={m.error ? errorMessage(m.error) : null} />
        {problems && problems.length > 3 && <ul className="list-disc pl-5 text-red-700">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
      </div>
    </Modal>
  );
}

function CancelDialog({ prep, session, onClose }: { prep: Preparation; session: PreparationSession; onClose: () => void }) {
  const invalidate = useInvalidateOperation();
  const [reason, setReason] = useState("");
  const m = useMutation({
    mutationFn: () => session.action((id, version) => api.post<Preparation>(`/preparations/${id}/cancel`, { version, reason: reason.trim() })),
    onSuccess: () => { void invalidate(); onClose(); },
  });
  return (
    <Modal open onClose={() => !m.isPending && onClose()} size="sm" title={`Cancelar ${prep.number}`} description="No se genera ninguna guía ni se gasta folio. Queda en el historial y podrás volver a subir el archivo."
      footer={<><Button variant="outline" onClick={onClose} disabled={m.isPending}>Volver</Button><Button variant="danger" loading={m.isPending} disabled={!reason.trim() || m.isPending} onClick={() => m.mutate()}>Cancelar preparación</Button></>}>
      <Field label="Motivo" required><Textarea rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      <div className="mt-3"><InlineError message={m.error ? errorMessage(m.error) : null} /></div>
    </Modal>
  );
}

/** Las guías provisionales salen del manifiesto y se cancelan; no se pierde ningún folio. */
function DiscardDialog({ prep, onClose, onDone }: { prep: Preparation; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const m = useMutation({
    mutationFn: () => api.post<{ discarded: number }>(`/guides/import/batches/${prep.batchId}/discard`),
    onSuccess: (r) => { toast.success(`${r.discarded} guías provisionales canceladas`, "No se usó ningún folio."); onDone(); },
  });
  return (
    <Modal open onClose={() => !m.isPending && onClose()} size="sm" title="Cancelar importación"
      description="Las guías provisionales de este archivo (en todas sus rutas) salen del manifiesto y se cancelan. Las que ya tienen folio no cambian. Podrás volver a subir el archivo."
      footer={<><Button variant="outline" onClick={onClose} disabled={m.isPending}>Volver</Button><Button variant="danger" loading={m.isPending} disabled={m.isPending} onClick={() => m.mutate()}>Cancelar importación</Button></>}>
      <InlineError message={m.error ? errorMessage(m.error) : null} />
    </Modal>
  );
}
