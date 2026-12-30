"use client";

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Camera, MapPin } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { ApiError, api, errorMessage } from "@/lib/api/client";
import type { Guide } from "@/lib/api/types";
import { joinAddress } from "@/lib/format";

/** Google Maps: coordenadas del local si están capturadas; si no, la dirección escrita. No es rastreo GPS. */
export function placeLink(g: Pick<Guide, "location" | "recipient">): string | null {
  const target = g.location ? `${g.location.latitude},${g.location.longitude}` : joinAddress(g.recipient.address);
  return target ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(target)}` : null;
}

interface AttachmentMeta { id: number; category: string }

/** Mapa y foto del comercio donde se entrega. El backend decide quién puede ver la foto. */
export function DeliveryPlace({ guide }: { guide: Guide }) {
  const toast = useToast();
  const rid = guide.recipientId;
  const list = useQuery({
    queryKey: ["attachments", "RECIPIENT", rid],
    queryFn: () => api.get<AttachmentMeta[]>(`/attachments/RECIPIENT/${rid}`).catch((e) => {
      if (e instanceof ApiError && (e.status === 403 || e.status === 404)) return [];
      throw e;
    }),
    enabled: rid != null, retry: false,
  });
  const photo = (list.data ?? []).filter((a) => a.category === "FACHADA").at(-1);
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  const maps = placeLink(guide);
  return (
    <div className="mt-3 space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {maps && <a href={maps} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-9 items-center gap-1 text-sm font-semibold text-brand-700"><MapPin className="size-4" /> Abrir en Google Maps</a>}
        {guide.location && <Badge size="sm" tone={guide.location.verified ? "green" : "slate"}>{guide.location.verified ? "Ubicación verificada" : "Ubicación sin verificar"}</Badge>}
        {photo && !url && (
          <Button size="sm" variant="outline" loading={busy} icon={<Camera className="size-4" />} onClick={() => {
            setBusy(true);
            api.blob(`/attachments/file/${photo.id}`).then((b) => setUrl(URL.createObjectURL(b))).catch((e) => toast.error("No se pudo abrir la foto", errorMessage(e))).finally(() => setBusy(false));
          }}>Ver foto del local</Button>
        )}
      </div>
      {/* eslint-disable-next-line @next/next/no-img-element -- imagen privada servida como blob */}
      {url && <img src={url} alt="Foto del local de entrega" className="max-h-64 rounded-xl border border-line" />}
    </div>
  );
}
