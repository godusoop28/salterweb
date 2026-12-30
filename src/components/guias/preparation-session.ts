import { ApiError, api, errorMessage } from "@/lib/api/client";
import type { Address, Preparation, PreparationRow } from "@/lib/api/types";

/** Copia editable de una guía propuesta. Las cantidades son texto: vacía significa «sin capturar», nunca 1. */
export interface RowDraft {
  included: boolean; recipientId: number | null; clientName: string; address: Address; orders: string; route: string; subRoute: string;
  destinationCode: string; items: { type: string; qty: string }[]; notes: string; allowDuplicateOrder: boolean;
  /** Cliente del catálogo del que se registra una sucursal nueva (sólo sin recipientId). */
  branchOfId?: number | null;
}
export interface SettingsDraft { notes: string; defaultDestination: string; serviceType: string; keepLpn: boolean; notesFromFile: boolean }
export type SaveState = "saved" | "pending" | "saving" | "error";
export interface SessionState {
  prep: Preparation; rows: Record<number, RowDraft>; settings: SettingsDraft | null; save: SaveState; error?: string;
  /** Aviso de que otra persona cambió la preparación. */
  notice?: string;
}

const qtyNumber = (q: string) => (/^\d+$/.test(q) && Number(q) > 0 ? Number(q) : null);

export function draftOf(r: PreparationRow): RowDraft {
  return {
    included: r.included, recipientId: r.recipientId ?? null, clientName: r.clientName, address: r.address ?? {}, orders: r.orders ?? "",
    route: r.route ?? "", subRoute: r.subRoute ?? "", destinationCode: r.destinationCode ?? "",
    items: r.items.map((i) => ({ type: i.type, qty: i.quantity == null ? "" : String(i.quantity) })), notes: r.notes ?? "",
    allowDuplicateOrder: r.allowDuplicateOrder, branchOfId: r.branchOfId ?? null,
  };
}

export function settingsOf(p: Preparation): SettingsDraft {
  return { notes: p.notes ?? "", defaultDestination: p.defaultDestination ?? "", serviceType: p.serviceType ?? "", keepLpn: p.keepLpn, notesFromFile: p.notesFromFile };
}

export function rowBody(d: RowDraft) {
  return {
    included: d.included, recipientId: d.recipientId ?? undefined, clientName: d.clientName, address: d.address, orders: d.orders || undefined,
    route: d.route || undefined, subRoute: d.subRoute || undefined, destinationCode: d.destinationCode || undefined,
    items: d.items.filter((i) => i.type.trim()).map((i) => ({ type: i.type.trim(), quantity: qtyNumber(i.qty) })),
    notes: d.notes || undefined, allowDuplicateOrder: d.allowDuplicateOrder, branchOfId: d.recipientId ? undefined : d.branchOfId ?? undefined,
  };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Edición de una preparación con guardado automático en el servidor. Las escrituras van de una en una y llevan la versión que se
 * leyó: si otra persona guardó antes, se recarga lo suyo y sólo se reenvía lo propio cuando no se editó la misma guía.
 */
export class PreparationSession {
  private state: SessionState;
  private listeners = new Set<() => void>();
  private tail: Promise<unknown> = Promise.resolve();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private dirtyRows = new Set<number>();
  private dirtySettings = false;
  /** Fila tal como estaba en el servidor cuando se empezó a editar. */
  private base = new Map<number, RowDraft>();
  private baseSettings: SettingsDraft | null = null;

  constructor(prep: Preparation) {
    this.state = { prep, rows: {}, settings: null, save: "saved" };
  }

  getState = () => this.state;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  };
  private set(patch: Partial<SessionState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((f) => f());
  }

  get dirty() {
    return this.dirtyRows.size > 0 || this.dirtySettings;
  }
  get unsaved() {
    return this.dirty || this.state.save === "saving";
  }

  editRow(id: number, patch: Partial<RowDraft>) {
    const row = this.state.prep.rows.find((r) => r.id === id);
    if (!row) return;
    if (!this.dirtyRows.has(id)) this.base.set(id, draftOf(row));
    this.dirtyRows.add(id);
    this.set({ rows: { ...this.state.rows, [id]: { ...(this.state.rows[id] ?? draftOf(row)), ...patch } }, save: "pending", error: undefined });
    this.schedule();
  }

  /** Al salir de la fila se muestra lo que quedó en el servidor (texto normalizado). */
  releaseRow(id: number) {
    if (this.dirtyRows.has(id) || !this.state.rows[id]) return;
    const rows = { ...this.state.rows };
    delete rows[id];
    this.set({ rows });
  }

  editSettings(patch: Partial<SettingsDraft>) {
    if (!this.dirtySettings) this.baseSettings = settingsOf(this.state.prep);
    this.dirtySettings = true;
    this.set({ settings: { ...(this.state.settings ?? settingsOf(this.state.prep)), ...patch }, save: "pending", error: undefined });
    this.schedule();
  }

  dismissNotice() {
    this.set({ notice: undefined });
  }

  private schedule() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { void this.flush().catch(() => { /* el error queda en el estado */ }); }, 700);
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const p = this.tail.then(task, task);
    this.tail = p.catch(() => undefined);
    return p;
  }

  /** Guarda ya lo pendiente. */
  flush(): Promise<void> {
    clearTimeout(this.timer);
    return this.enqueue(() => this.saveDirty());
  }

  /** Operación que no es edición de campos (agregar, quitar, ordenar, ruta, confirmar…): primero se guarda lo pendiente. */
  action(call: (id: number, version: number) => Promise<Preparation>, retryOnConflict = false): Promise<Preparation> {
    clearTimeout(this.timer);
    return this.enqueue(async () => {
      await this.saveDirty();
      this.set({ save: "saving" });
      for (let attempt = 0; ; attempt++) {
        try {
          const dto = await call(this.state.prep.id, this.state.prep.version);
          if (dto.id === this.state.prep.id) this.set({ prep: dto });
          this.set({ save: "saved" });
          return dto;
        } catch (e) {
          const conflict = await this.recover(e);
          this.set({ save: this.dirty ? "pending" : "saved" });
          if (!conflict || !retryOnConflict || attempt > 0) throw e;
        }
      }
    });
  }

  /** Trae los cambios de otras personas si aquí no hay nada pendiente. */
  refresh() {
    if (this.unsaved) return;
    void this.enqueue(async () => {
      if (this.dirty) return;
      const dto = await api.get<Preparation>(`/preparations/${this.state.prep.id}`);
      if (dto.version !== this.state.prep.version && !this.dirty) this.set({ prep: dto, rows: {}, settings: null });
    }).catch(() => undefined);
  }

  private async saveDirty() {
    let conflicts = 0;
    while (this.dirty) {
      this.set({ save: "saving", error: undefined });
      const { prep } = this.state;
      try {
        if (this.dirtySettings) {
          const sent = this.state.settings!;
          const dto = await api.put<Preparation>(`/preparations/${prep.id}`, { version: prep.version, ...sent });
          if (this.state.settings === sent) {
            this.dirtySettings = false;
            this.set({ prep: dto, settings: null });
          } else {
            this.baseSettings = settingsOf(dto);
            this.set({ prep: dto });
          }
        } else {
          const id = [...this.dirtyRows][0];
          const sent = this.state.rows[id];
          const dto = await api.put<Preparation>(`/preparations/${prep.id}/rows/${id}`, { version: prep.version, ...rowBody(sent) });
          // Si se siguió escribiendo mientras se guardaba, esa parte se envía en la siguiente vuelta.
          if (this.state.rows[id] === sent) this.dirtyRows.delete(id);
          else this.base.set(id, draftOf(dto.rows.find((r) => r.id === id)!));
          this.set({ prep: dto });
        }
      } catch (e) {
        if ((await this.recover(e)) && ++conflicts < 5) continue;
        this.set({ save: this.dirty ? "error" : "saved", error: this.dirty ? errorMessage(e) : undefined });
        if (this.dirty) throw e;
        return;
      }
    }
    this.set({ save: "saved", error: undefined });
  }

  /** Tras un conflicto recarga y conserva sólo las ediciones propias que no pisan las de otra persona. */
  private async recover(e: unknown): Promise<boolean> {
    if (!(e instanceof ApiError) || !["CONCURRENT_MODIFICATION", "NOT_OPEN"].includes(e.code)) return false;
    let dto: Preparation;
    try {
      dto = await api.get<Preparation>(`/preparations/${this.state.prep.id}`);
    } catch {
      return false;
    }
    const open = dto.status === "EN_PREPARACION";
    const rows: Record<number, RowDraft> = {};
    const lost: string[] = [];
    for (const id of [...this.dirtyRows]) {
      const now = dto.rows.find((r) => r.id === id);
      const mine = this.state.rows[id];
      if (open && now && same(draftOf(now), this.base.get(id))) rows[id] = mine;
      else {
        this.dirtyRows.delete(id);
        if (!now || !same(rowBody(draftOf(now)), rowBody(mine))) lost.push(mine.clientName);
      }
    }
    let settings = this.dirtySettings ? this.state.settings : null;
    if (settings && (!open || !same(settingsOf(dto), this.baseSettings))) {
      this.dirtySettings = false;
      settings = null;
      lost.push("datos generales");
    }
    const who = dto.updatedBy?.name ?? "Otra persona";
    this.set({ prep: dto, rows, settings,
      notice: `${who} modificó esta preparación y se cargó su versión.${lost.length ? ` Tu último cambio en ${lost.join(", ")} no se guardó para no borrar el suyo: revísalo y captúralo de nuevo.` : " Tus cambios se conservaron."}` });
    return true;
  }
}
