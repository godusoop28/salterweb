import type { Metadata } from "next";
import { GuideForm, GuideFormForManifest } from "@/components/guias/guide-form";
import { FileSpreadsheet } from "lucide-react";
import { ButtonLink } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "Nueva guía" };

export default async function NuevaGuiaPage({ searchParams }: { searchParams: Promise<{ [key: string]: string | string[] | undefined }> }) {
  const raw = (await searchParams).manifiesto;
  const manifestId = Number(Array.isArray(raw) ? raw[0] : raw);
  if (Number.isInteger(manifestId) && manifestId > 0) {
    return (
      <>
        <PageHeader eyebrow="Manifiesto en preparación" title="Agregar guía manual"
          description="Pedido extemporáneo: se agrega al final del manifiesto y toma su folio al confirmar las guías o cerrarlo, en el mismo consecutivo." />
        <GuideFormForManifest manifestId={manifestId} />
      </>
    );
  }
  return (
    <>
      <PageHeader eyebrow="Elaboración" title="Nueva guía" description="Cliente, pedido, bultos y tipo de bulto. El folio lo asigna el sistema."
        actions={<ButtonLink href="/guias/importar" variant="outline" icon={<FileSpreadsheet className="size-4" />}>Desde archivo</ButtonLink>} />
      <GuideForm />
    </>
  );
}
