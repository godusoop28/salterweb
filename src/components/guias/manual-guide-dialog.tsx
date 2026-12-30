"use client";

import { useRef, useState } from "react";
import { MapPin, Pencil, Plus, Search, UserPlus, UserRound, X } from "lucide-react";
import { InlineError } from "@/components/app/common";
import { PostalFields } from "@/components/shared/postal-fields";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/form";
import { Modal } from "@/components/ui/overlay";
import { useDebounced } from "@/hooks/use-debounced";
import { api, errorMessage } from "@/lib/api/client";
import { useConcepts, useRecipients } from "@/lib/api/hooks";
import type { Address, DuplicateMatch, Preparation, PreparationRow, Recipient } from "@/lib/api/types";
import { joinAddress, uuid } from "@/lib/format";
import { type CartLine, PACK_TYPES, PackageCart, RecipientLine, RecipientSearch, qtyOf, sameName } from "./guide-form";
import { type RowDraft, draftOf } from "./preparation-session";

const plain = (v: string) => v.normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Mientras se captura un cliente nuevo: los que ya están en el catálogo con ese nombre, para no registrarlo otra vez. */
function ExistingClients({ senderId, name, parent, onSelect }: { senderId: number; name: string; parent: boolean; onSelect: (r: Recipient) => void }) {
  const q = useDebounced(name.trim());
  const { data } = useRecipients({ senderId, q, size: 5 }, q.length >= 3);
  if (q.length < 3 || name.trim().length < 3 || !data?.content.length) return null;
  return (
    <div className="overflow-hidden rounded-2xl border border-accent-100 bg-accent-50/60 sm:col-span-2" data-testid="existentes">
      <p className="px-4 pt-3 text-sm font-semibold text-accent-700">{parent ? "Sucursales que ya están en el catálogo" : "Ya están en el catálogo. Si es alguno de éstos, elígelo:"}</p>
      <ul className="max-h-64 divide-y divide-line-soft overflow-y-auto">
        {data.content.map((r) => (
          <li key={r.id}><button type="button" onClick={() => onSelect(r)} className="flex w-full items-start gap-3 px-4 py-2.5 text-left hover:bg-white">
            <UserRound className="mt-0.5 size-4 shrink-0 text-brand-500" aria-hidden /><RecipientLine r={r} /><span className="shrink-0 text-[13px] font-semibold text-brand-700">Usar</span>
          </button></li>
        ))}
      </ul>
    </div>
  );
}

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
  /** Cliente del catálogo del que se registra sólo una sucursal nueva. */
  const [parent, setParent] = useState<{ id: number; name: string } | null>(row?.branchOfId && !row.recipientId ? { id: row.branchOfId, name: row.clientName } : null);
  const [matches, setMatches] = useState<DuplicateMatch[] | null>(null);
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
  const setA = (k: keyof Address) => (e: React.ChangeEvent<HTMLInputElement>) => { setAddress({ ...address, [k]: e.target.value }); setMatches(null); };

  const pick = (r: Recipient) => {
    setClient(r);
    setIsNew(false);
    setParent(null);
    setMatches(null);
    setError(null);
    setName(r.fullName);
    setRoute(r.route ?? "");
    setSubRoute(r.subRoute ?? "");
    setDest(r.destinationCode ?? "");
  };
  /** Alta decidida por el usuario. Con {@code from} es otra sucursal de un cliente que ya existe. */
  const register = (text: string, from?: Recipient) => {
    setClient(null);
    setIsNew(true);
    setParent(from ? { id: from.id, name: from.fullName } : null);
    setMatches(null);
    setName(text.trim());
    setAddress({});
    // La subruta y la plaza dependen del domicilio: no se heredan de otra sucursal.
    setSubRoute("");
    setDest("");
  };
  const backToSearch = () => {
    setClient(null);
    setIsNew(false);
    setParent(null);
    setMatches(null);
    setName("");
  };
  /** Cliente del archivo que todavía no está en el catálogo: se copian sus datos y al generar se da de alta una sola vez. */
  const copyFrom = (x: PreparationRow) => {
    register(x.clientName);
    if (x.branchOfId) setParent({ id: x.branchOfId, name: x.clientName });
    setAddress(x.address ?? {});
    setRoute(x.route ?? "");
    setSubRoute(x.subRoute ?? "");
    setDest(x.destinationCode ?? "");
  };
  const inFile = (q: string) => {
    const words = plain(q).split(" ").filter(Boolean);
    const found = prep.rows.filter((x) => !x.recipientId && x.id !== row?.id && words.length > 0 && words.every((w) => plain(x.clientName).includes(w)))
      .filter((x, i, all) => all.findIndex((y) => plain(y.clientName) === plain(x.clientName) && joinAddress(y.address) === joinAddress(x.address)) === i);
    return found.length > 0 && (
      <div className="mt-2 overflow-hidden rounded-2xl border border-line">
        <p className="px-4 pt-3 text-sm font-semibold text-ink">En este manifiesto, todavía sin alta en el catálogo</p>
        <ul className="max-h-64 divide-y divide-line-soft overflow-y-auto">
          {found.map((x) => (
            <li key={x.id}><button type="button" onClick={() => copyFrom(x)} className="w-full px-4 py-2.5 text-left hover:bg-canvas">
              <span className="block font-semibold text-ink">{x.clientName}</span>
              <span className="block break-words text-[13px] text-muted">Entrega en: {joinAddress(x.address) || "sin dirección"}</span>
            </button></li>
          ))}
        </ul>
      </div>
    );
  };

  /** {@code branch}: ya se revisaron las coincidencias y es otra sucursal de ese cliente. */
  async function save(branch?: { id: number; name: string }) {
    setTried(true);
    if (busy || Object.values(errors).some(Boolean)) return;
    setBusy(true);
    setError(null);
    try {
      if (!client && !branch) {
        const check = await api.post<{ exactDuplicate: boolean; matches: DuplicateMatch[] }>("/recipients/check-duplicates",
          { senderId: prep.sender.id, firstName: name.trim(), street: address.street, zip: address.zip || undefined });
        // Si ya eligió «Otra sucursal», sólo se detiene cuando el domicilio es el mismo o se parece mucho.
        const found = check.matches.filter((m) => m.recipientId && (check.exactDuplicate ? m.level === "EXACT" : m.similarAddress || !parent));
        if (found.length > 0) {
          setMatches(found);
          setBusy(false);
          return;
        }
      }
      const from = branch ?? parent;
      await onSave({ included: row?.included ?? true, recipientId: client?.id ?? null, clientName: from && !client ? from.name.slice(0, 120) : name.trim(), address: client ? client.address : address,
        orders: orders.trim(), route: route.trim(), subRoute: subRoute.trim(), destinationCode: dest, items: cart.map((l) => ({ type: l.type, qty: l.qty })), notes: notes.trim(),
        allowDuplicateOrder: allowDuplicate, branchOfId: client ? null : from?.id ?? null }, requestId);
      onClose();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }
  async function applyMatch(id: number) {
    try {
      pick(await api.get<Recipient>(`/recipients/${id}`));
    } catch (e) {
      setError(errorMessage(e));
    }
  }
  const exact = matches?.some((m) => m.level === "EXACT") ?? false;
  const sameClient = matches?.find((m) => m.sameName && m.recipientId);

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
              <Button size="sm" variant="outline" icon={<UserPlus className="size-4" />} onClick={() => register(client.fullName, client)}>Otra sucursal</Button>
              <Button size="sm" variant="ghost" icon={<X className="size-4" />} onClick={backToSearch}>Cambiar</Button>
            </div>
          </div>
        ) : isNew ? (
          <div className="space-y-4 rounded-2xl border border-line p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-semibold text-ink">{parent ? `Sucursal nueva de ${parent.name}` : "Cliente o sucursal nueva"} <span className="font-normal text-muted">· se da de alta en el catálogo al generar la guía</span></p>
              <Button size="sm" variant="outline" icon={<Search className="size-4" />} onClick={backToSearch}>Buscar en el catálogo</Button>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Nombre del cliente" required error={show(errors.name)} className="sm:col-span-2"><Input value={name} maxLength={120} disabled={!!parent} onChange={(e) => { setName(e.target.value); setMatches(null); }} /></Field>
              <ExistingClients senderId={prep.sender.id} name={name} parent={!!parent} onSelect={pick} />
              <Field label="Calle y número" required error={show(errors.street)} className="sm:col-span-2"><Input value={address.street ?? ""} maxLength={200} onChange={setA("street")} /></Field>
              <PostalFields value={address} cityRequired cityError={show(errors.city)} onChange={(p) => { setAddress((a) => ({ ...a, ...p })); setMatches(null); }} />
              <Field label="Referencias" className="sm:col-span-2"><Input value={address.references ?? ""} maxLength={300} onChange={setA("references")} /></Field>
            </div>
          </div>
        ) : (
          <RecipientSearch senderId={prep.sender.id} canAdd onSelect={pick} onAdd={(text) => register(text)} error={show(errors.client)} inputRef={searchRef} extra={inFile} />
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
        {matches && (
          <div className="rounded-2xl border border-accent-100 bg-accent-50 p-4 text-sm" role="alert" ref={(el) => el?.scrollIntoView({ block: "nearest" })}>
            <p className="font-bold text-accent-700">{exact ? "Este cliente ya está registrado con esa dirección" : "Este cliente ya está en el catálogo con otra dirección"}</p>
            <ul className="mt-2 space-y-2">
              {matches.map((m) => (
                <li key={m.recipientId} className="flex flex-wrap items-center justify-between gap-2">
                  <span className="min-w-0 text-ink-soft"><b className="text-ink">{m.name}</b><span className="block break-words">Entrega en: {m.address || "sin dirección"}{m.similarAddress && <b className="text-accent-700"> · muy parecida a la que escribiste</b>}</span></span>
                  <Button size="sm" variant="outline" onClick={() => void applyMatch(m.recipientId!)}>Usar este</Button>
                </li>
              ))}
            </ul>
            {!exact && sameClient && (
              <Button size="sm" className="mt-3" disabled={busy} onClick={() => void save({ id: parent?.id ?? sameClient.recipientId!, name: parent?.name ?? sameClient.name })}>Es otra sucursal: registrarla y agregar la guía</Button>
            )}
          </div>
        )}
        <InlineError message={error} />
      </div>
    </Modal>
  );
}
