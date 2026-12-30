"use client";

import { useRef, useState } from "react";
import { MapPin, Pencil, Plus, UserPlus, X } from "lucide-react";
import { InlineError } from "@/components/app/common";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/form";
import { Modal } from "@/components/ui/overlay";
import { errorMessage } from "@/lib/api/client";
import { useConcepts } from "@/lib/api/hooks";
import type { Address, Preparation, PreparationRow, Recipient } from "@/lib/api/types";
import { joinAddress, uuid } from "@/lib/format";
import { type CartLine, PACK_TYPES, PackageCart, RecipientSearch, qtyOf, sameName } from "./guide-form";
import { type RowDraft, draftOf } from "./preparation-session";

/**
 * Guía que no venía en el Excel: se agrega a la MISMA preparación (y manifiesto). El original del archivo no cambia.
 * Enter no guarda: sólo el botón. La cantidad de cada bulto inicia vacía.
 */
export function ManualGuideDialog({ prep, row, onClose, onSave }: {
  prep: Preparation; row?: PreparationRow; onClose: () => void; onSave: (d: RowDraft, requestId: string) => Promise<unknown>;
}) {
  const concepts = useConcepts();
  const initial = row ? draftOf(row) : null;
  const [requestId] = useState(() => row?.requestId ?? uuid());
  const [client, setClient] = useState<Recipient | null>(row?.recipient ?? null);
  const [isNew, setIsNew] = useState(!!row && !row.recipientId);
  const [name, setName] = useState(initial?.clientName ?? "");
  const [address, setAddress] = useState<Address>(initial?.address ?? {});
  const [orders, setOrders] = useState(initial?.orders ?? "");
  const [route, setRoute] = useState(initial?.route ?? "");
  const [subRoute, setSubRoute] = useState(initial?.subRoute ?? "");
  const [dest, setDest] = useState(initial?.destinationCode ?? "");
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [allowDuplicate, setAllowDuplicate] = useState(initial?.allowDuplicateOrder ?? false);
  const [cart, setCart] = useState<CartLine[]>(() => (initial?.items ?? []).map((i) => ({ key: uuid(), type: i.type, qty: i.qty, detail: "", weight: "" })));
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const qtyRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const types = [...PACK_TYPES, ...(concepts.data ?? []).filter((c) => c.active).map((c) => c.name), ...cart.map((l) => l.type)]
    .filter((t, i, all) => all.findIndex((x) => sameName(x, t)) === i);
  const pieces = cart.reduce((s, l) => s + qtyOf(l), 0);

  const errors = {
    client: !client && !isNew ? "Elige un cliente de la lista o regístralo como nuevo" : undefined,
    name: isNew && !name.trim() ? "Escribe el nombre del cliente" : undefined,
    street: isNew && !address.street?.trim() ? "Indica la calle y número" : undefined,
    city: isNew && !address.city?.trim() ? "Indica la ciudad o municipio" : undefined,
    cart: cart.length === 0 ? "Agrega al menos un tipo de bulto" : cart.some((l) => qtyOf(l) < 1) ? "Escribe la cantidad de cada tipo de bulto" : undefined,
  };
  const show = (e?: string) => (tried ? e : undefined);
  const setA = (k: keyof Address) => (e: React.ChangeEvent<HTMLInputElement>) => setAddress({ ...address, [k]: e.target.value });

  const pick = (r: Recipient) => {
    setClient(r);
    setIsNew(false);
    setName(r.fullName);
    setRoute(r.route ?? "");
    setSubRoute(r.subRoute ?? "");
    setDest(r.destinationCode ?? "");
  };
  const register = (text: string) => {
    setClient(null);
    setIsNew(true);
    setName(text.trim());
    setAddress({});
  };

  async function save() {
    setTried(true);
    if (busy || Object.values(errors).some(Boolean)) return;
    setBusy(true);
    setError(null);
    try {
      await onSave({ included: row?.included ?? true, recipientId: client?.id ?? null, clientName: name.trim(), address: client ? client.address : address, orders: orders.trim(), route: route.trim(),
        subRoute: subRoute.trim(), destinationCode: dest, items: cart.map((l) => ({ type: l.type, qty: l.qty })), notes: notes.trim(), allowDuplicateOrder: allowDuplicate }, requestId);
      onClose();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={() => !busy && onClose()} size="xl" icon={row ? <Pencil className="size-5" /> : <Plus className="size-5" />}
      title={row ? "Editar guía agregada a mano" : "Agregar guía"}
      description={`Se guarda en ${prep.number}, junto con las del archivo. Todavía no tiene folio.`}
      footer={<><Button variant="outline" onClick={onClose} disabled={busy}>Cancelar</Button>
        <Button loading={busy} disabled={busy} onClick={() => void save()}>{row ? "Guardar cambios" : "Agregar guía"}</Button></>}>
      <div className="space-y-5" onKeyDown={(e) => { if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") e.preventDefault(); }}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Remitente"><Input value={prep.sender.name} disabled /></Field>
          <Field label="Ruta de embarque" hint="La de esta preparación"><Input value={prep.shippingRoute?.name ?? "Sin ruta todavía"} disabled /></Field>
        </div>

        {client ? (
          <div className="flex flex-wrap items-start justify-between gap-3 rounded-2xl border border-brand-200 bg-brand-50/50 p-4">
            <div className="min-w-0">
              <p className="font-bold text-ink">{client.clientCode && <span className="mr-1.5 font-mono text-sm font-normal text-muted">#{client.clientCode}</span>}{client.fullName}</p>
              <p className="flex items-start gap-1 text-sm text-muted"><MapPin className="mt-0.5 size-4 shrink-0" />Entrega en: {joinAddress(client.address) || "sin dirección en el catálogo"}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" icon={<UserPlus className="size-4" />} onClick={() => register(client.fullName)}>Otra sucursal</Button>
              <Button size="sm" variant="ghost" icon={<X className="size-4" />} onClick={() => { setClient(null); setName(""); }}>Cambiar</Button>
            </div>
          </div>
        ) : isNew ? (
          <div className="space-y-4 rounded-2xl border border-line p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-semibold text-ink">Cliente o sucursal nueva <span className="font-normal text-muted">· se da de alta en el catálogo al generar la guía</span></p>
              <Button size="sm" variant="ghost" onClick={() => { setIsNew(false); setName(""); }}>Buscar en el catálogo</Button>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Nombre del cliente" required error={show(errors.name)} className="sm:col-span-2"><Input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} /></Field>
              <Field label="Calle y número" required error={show(errors.street)} className="sm:col-span-2"><Input value={address.street ?? ""} maxLength={200} onChange={setA("street")} /></Field>
              <Field label="Colonia"><Input value={address.neighborhood ?? ""} maxLength={120} onChange={setA("neighborhood")} /></Field>
              <Field label="Ciudad / municipio" required error={show(errors.city)}><Input value={address.city ?? ""} maxLength={120} onChange={setA("city")} /></Field>
              <Field label="Estado"><Input value={address.state ?? ""} maxLength={120} onChange={setA("state")} /></Field>
              <Field label="C.P."><Input value={address.zip ?? ""} inputMode="numeric" maxLength={5} onChange={(e) => setAddress({ ...address, zip: e.target.value.replace(/\D/g, "") })} /></Field>
              <Field label="Referencias" className="sm:col-span-2"><Input value={address.references ?? ""} maxLength={300} onChange={setA("references")} /></Field>
            </div>
          </div>
        ) : (
          <RecipientSearch senderId={prep.sender.id} canAdd onSelect={pick} onAdd={register} error={show(errors.client)} inputRef={searchRef} />
        )}

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Pedido(s)" hint="Separados por coma"><Input value={orders} maxLength={500} className="font-mono" onChange={(e) => setOrders(e.target.value)} /></Field>
          <Field label="Ruta del cliente"><Input value={route} maxLength={20} onChange={(e) => setRoute(e.target.value)} /></Field>
          <Field label="Subruta"><Input value={subRoute} maxLength={20} placeholder="CVA-01" className="font-mono uppercase" onChange={(e) => {
            const v = e.target.value.toUpperCase();
            setSubRoute(v);
            const plaza = /^[A-Z]{2,5}(?=-|\d)/.exec(v)?.[0];
            if (plaza) setDest(plaza);
          }} /></Field>
          <Field label="Plaza destino" hint={!dest && prep.defaultDestination ? `Se usará ${prep.defaultDestination}` : undefined}><Input value={dest} maxLength={5} className="font-mono uppercase" onChange={(e) => setDest(e.target.value.replace(/[^a-zA-Z]/g, "").toUpperCase())} /></Field>
        </div>

        <PackageCart cart={cart} packTypes={types} weightNA noDetail qtyRefs={qtyRefs} pieces={pieces} error={show(errors.cart)}
          onAdd={(t) => {
            const existing = cart.find((l) => sameName(l.type, t));
            const key = existing?.key ?? uuid();
            if (!existing) setCart((c) => [...c, { key, type: t, qty: "", detail: "", weight: "" }]);
            setTimeout(() => qtyRefs.current[key]?.focus(), 0);
          }}
          onUpdate={(k, p) => setCart((c) => c.map((l) => (l.key === k ? { ...l, ...p } : l)))}
          onRemove={(k) => setCart((c) => c.filter((l) => l.key !== k))} />

        <Field label="Observaciones"><Textarea rows={2} value={notes} maxLength={1000} onChange={(e) => setNotes(e.target.value)} /></Field>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={allowDuplicate} onChange={(e) => setAllowDuplicate(e.target.checked)} /> El pedido ya está en otra guía, pero éste es otro envío</label>
        <InlineError message={error} />
      </div>
    </Modal>
  );
}
