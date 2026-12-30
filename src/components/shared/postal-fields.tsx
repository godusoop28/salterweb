"use client";

import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Field, Input, Select } from "@/components/ui/form";
import { postalCodeQuery, usePostalCode } from "@/lib/api/hooks";
import type { Address } from "@/lib/api/types";

type Part = Pick<Address, "zip" | "neighborhood" | "city" | "state">;
const OTHER = "__otra__";

/**
 * C.P., colonia, municipio y estado. Al completar el C.P. se llenan los que estén vacíos (o los que llenó un C.P. anterior);
 * lo que escribió la persona nunca se reemplaza y todo se puede corregir.
 */
export function PostalFields({ value, onChange, cityError, cityRequired }: {
  value: Part; onChange: (patch: Part) => void; cityError?: string; cityRequired?: boolean;
}) {
  const qc = useQueryClient();
  const zip = value.zip ?? "";
  const { data, isFetching, isError } = usePostalCode(zip);
  const options = data?.found ? data.neighborhoods : [];
  const [writing, setWriting] = useState(false);
  const latest = useRef({ value, onChange });
  useEffect(() => { latest.current = { value, onChange }; });
  const filled = useRef<Part>({});

  async function typeZip(raw: string) {
    const next = raw.replace(/\D/g, "").slice(0, 5);
    onChange({ zip: next });
    if (next.length !== 5 || next === zip) return;
    const found = await qc.fetchQuery(postalCodeQuery(next)).catch(() => null);
    const now = latest.current;
    if (!found || now.value.zip !== next) return;
    // Sin datos para este C.P. se quita lo que llenó el anterior.
    const auto: Part = { city: found.city ?? "", state: found.state ?? "", neighborhood: found.neighborhoods.length === 1 ? found.neighborhoods[0] : "" };
    const patch: Part = {};
    for (const k of ["city", "state", "neighborhood"] as const) {
      const current = now.value[k]?.trim() ?? "";
      if (!current || current === filled.current[k]) patch[k] = auto[k];
    }
    filled.current = auto;
    setWriting(false);
    now.onChange(patch);
  }

  const colonia = value.neighborhood ?? "";
  const listed = options.length > 0 && !writing && (!colonia || options.includes(colonia));
  const hint = zip.length !== 5 ? "Llena municipio, estado y colonia" : isFetching ? "Buscando…"
    : isError ? "No se pudo consultar: escribe los datos" : data?.found ? `${data.city}, ${data.state} · datos: geonames.org` : data ? "No está en la lista: escribe los datos" : undefined;
  return (
    <>
      <Field label="C.P." hint={hint}><Input value={zip} inputMode="numeric" autoComplete="off" maxLength={5} onChange={(e) => void typeZip(e.target.value)} /></Field>
      <Field label="Colonia" hint={listed ? (options.length > 1 && !colonia ? `${options.length} colonias con este C.P.` : undefined) : undefined}>
        {listed ? (
          <Select value={colonia} onChange={(e) => { if (e.target.value === OTHER) { setWriting(true); onChange({ neighborhood: "" }); } else { filled.current = { ...filled.current, neighborhood: e.target.value }; onChange({ neighborhood: e.target.value }); } }}>
            <option value="">Elige la colonia…</option>
            {options.map((o) => <option key={o} value={o}>{o}</option>)}
            <option value={OTHER}>Otra (escribirla)</option>
          </Select>
        ) : <Input value={colonia} maxLength={120} onChange={(e) => onChange({ neighborhood: e.target.value })} />}
      </Field>
      <Field label="Ciudad / municipio" required={cityRequired} error={cityError}><Input value={value.city ?? ""} maxLength={120} onChange={(e) => onChange({ city: e.target.value })} /></Field>
      <Field label="Estado"><Input value={value.state ?? ""} maxLength={120} onChange={(e) => onChange({ state: e.target.value })} /></Field>
    </>
  );
}
