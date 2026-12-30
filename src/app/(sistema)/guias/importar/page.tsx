import type { Metadata } from "next";
import { Suspense } from "react";
import { GuideImport } from "@/components/guias/guide-import";
import { PageHeader } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "Guías desde archivo" };

export default function ImportarGuiasPage() {
  return (
    <>
      <PageHeader eyebrow="Elaboración" title="Guías desde archivo" description="Sube el reporte de carga en Excel: se propone una guía por cliente y sucursal y el manifiesto queda guardado mientras lo revisas." />
      <Suspense>
        <GuideImport />
      </Suspense>
    </>
  );
}
