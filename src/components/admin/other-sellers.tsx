"use client";

import { useCallback, useEffect, useState } from "react";
import { EyeOff, Plus, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getSantoDomingoToday } from "@/lib/date-utils";
import { cn } from "@/lib/utils";
import type { Seller, SellerKind } from "@/types/salesboard";

interface OtherRow {
  seller: Seller;
  dayPoints: number;
  dayVersion: number;
  monthPoints: number;
}

const KIND_LABEL: Record<Exclude<SellerKind, "regular">, string> = {
  monthly: "Mensual",
  intern: "Pasante",
};

/**
 * "Otros vendedores": mensuales y pasantes. Sus puntos no salen en la TV ni suman a la meta del Manager;
 * solo aparecen en el reporte para poder cuadrar las cuentas.
 */
export function OtherSellers() {
  const [date, setDate] = useState(() => getSantoDomingoToday());
  const [rows, setRows] = useState<OtherRow[]>([]);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [monthLabel, setMonthLabel] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [newName, setNewName] = useState("");
  const [newKind, setNewKind] = useState<Exclude<SellerKind, "regular">>("intern");
  const [creating, setCreating] = useState(false);

  const load = useCallback(async (targetDate: string) => {
    setLoading(true);
    try {
      const res = await fetch(`/api/admin/others?date=${targetDate}`, { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "No se pudo cargar");
      const next = data.others as OtherRow[];
      setRows(next);
      setMonthLabel(data.monthLabel ?? "");
      setDrafts(Object.fromEntries(next.map((row) => [row.seller.id, String(row.dayPoints)])));
    } catch (error) {
      setMessage({ type: "error", text: error instanceof Error ? error.message : "No se pudo cargar" });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(date);
  }, [date, load]);

  const createSeller = async (event: React.FormEvent) => {
    event.preventDefault();
    if (creating || newName.trim().length < 2) return;
    setCreating(true);
    try {
      const res = await fetch("/api/admin/sellers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ full_name: newName.trim(), bar_color: "#8E8E93", seller_kind: newKind, show_on_board: false }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "No se pudo crear");
      setNewName("");
      setMessage({ type: "success", text: `${data.seller.full_name} añadido (${KIND_LABEL[newKind]}).` });
      await load(date);
    } catch (error) {
      setMessage({ type: "error", text: error instanceof Error ? error.message : "No se pudo crear" });
    } finally {
      setCreating(false);
    }
  };

  const toggleActive = async (seller: Seller) => {
    try {
      const res = await fetch("/api/admin/sellers", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: seller.id, is_active: !seller.is_active }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "No se pudo actualizar");
      await load(date);
    } catch (error) {
      setMessage({ type: "error", text: error instanceof Error ? error.message : "No se pudo actualizar" });
    }
  };

  const activeRows = rows.filter((row) => row.seller.is_active);

  const save = async () => {
    if (saving || activeRows.length === 0) return;
    const entries = activeRows.map((row) => ({ seller_id: row.seller.id, units_sold: Number(drafts[row.seller.id] ?? row.dayPoints), expected_version: row.dayVersion }));
    if (!entries.every((entry) => Number.isInteger(entry.units_sold) && entry.units_sold >= 0 && entry.units_sold <= 100000)) {
      setMessage({ type: "error", text: "Introduce puntos enteros entre 0 y 100000." });
      return;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/admin/sales", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ request_id: crypto.randomUUID(), mode: "set", sale_date: date, entries }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "No se pudo guardar");
      setMessage({ type: "success", text: "Puntos guardados. No se muestran en la TV; saldrán en el reporte." });
      await load(date);
    } catch (error) {
      setMessage({ type: "error", text: error instanceof Error ? error.message : "No se pudo guardar" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="mx-auto max-w-4xl space-y-5" aria-label="Otros vendedores">
      <div className="rounded-2xl border border-separator bg-surface p-6 space-y-2">
        <h1 className="font-display text-xl font-semibold">Otros vendedores</h1>
        <p className="text-sm text-secondary">
          Vendedores que solo vienen mensual y pasantes. Aquí registras sus puntos para cuadrar cuentas: <strong className="text-foreground">no salen en la pantalla (TV)</strong>,
          no cuentan en la meta del Manager y <strong className="text-foreground">sí aparecen en el reporte</strong> (al final, con su tipo).
        </p>
      </div>

      <form onSubmit={createSeller} className="rounded-2xl border border-separator bg-surface p-5 flex flex-wrap items-end gap-3">
        <label className="flex-1 min-w-[12rem] space-y-1 text-sm font-medium text-foreground">
          Nombre
          <Input value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={60} placeholder="Nombre del vendedor" />
        </label>
        <label className="space-y-1 text-sm font-medium text-foreground">
          Tipo
          <select
            value={newKind}
            onChange={(e) => setNewKind(e.target.value as Exclude<SellerKind, "regular">)}
            className="flex h-12 rounded-[10px] border border-separator bg-muted px-3.5 text-base text-foreground"
          >
            <option value="intern">Pasante</option>
            <option value="monthly">Solo mensual</option>
          </select>
        </label>
        <Button type="submit" disabled={creating || newName.trim().length < 2}>
          <Plus className="h-4 w-4" />
          {creating ? "Añadiendo..." : "Añadir"}
        </Button>
      </form>

      <div className="rounded-2xl border border-separator bg-surface p-5 space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <label className="space-y-1 text-sm font-medium text-foreground">
            Fecha del registro
            <Input type="date" value={date} max={getSantoDomingoToday()} onChange={(e) => e.target.value && setDate(e.target.value)} className="w-48" />
          </label>
          <span className="inline-flex items-center gap-1 text-xs text-secondary"><EyeOff className="h-3.5 w-3.5" /> Ocultos en la TV{monthLabel ? ` · ${monthLabel}` : ""}</span>
        </div>

        {loading ? (
          <p className="text-sm text-secondary">Cargando...</p>
        ) : rows.length === 0 ? (
          <p className="text-sm text-secondary">Todavía no hay otros vendedores. Añade el primero arriba.</p>
        ) : (
          <div className="space-y-3">
            {rows.map(({ seller, monthPoints }) => (
              <div key={seller.id} className={cn("flex flex-wrap items-center justify-between gap-3 rounded-xl border border-separator bg-muted p-3.5", !seller.is_active && "opacity-60")}>
                <div>
                  <h3 className="font-display font-medium text-foreground">{seller.full_name}</h3>
                  <p className="text-xs text-secondary">
                    {KIND_LABEL[(seller.seller_kind === "monthly" ? "monthly" : "intern")]} · Mes: <strong className="text-foreground">{monthPoints.toLocaleString("es-DO")} pts</strong>
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {seller.is_active && (
                    <Input
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={100000}
                      aria-label={`Puntos de ${seller.full_name} en la fecha elegida`}
                      value={drafts[seller.id] ?? ""}
                      onChange={(e) => setDrafts((current) => ({ ...current, [seller.id]: e.target.value }))}
                      className="w-28 text-right tabular-nums"
                    />
                  )}
                  <Button type="button" variant="outline" size="sm" onClick={() => toggleActive(seller)}>
                    {seller.is_active ? "Activo" : "Inactivo"}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}

        {activeRows.length > 0 && (
          <div className="flex justify-end">
            <Button type="button" onClick={save} disabled={saving || loading}>
              <Save className="h-4 w-4" />
              {saving ? "Guardando..." : "Guardar puntos del día"}
            </Button>
          </div>
        )}
        {message && (
          <p role="status" className={cn("text-sm", message.type === "error" ? "text-danger-text" : "text-success-text")}>{message.text}</p>
        )}
      </div>
    </section>
  );
}
