import crypto from "crypto";
import {
  AppSettings,
  AuditLogEntry,
  DailySaleRecord,
  DateFilterPreset,
  SalesBoardSnapshot,
  Seller,
} from "@/types/salesboard";
import {
  applyDirectCumulativeDailySalesUpdate,
  buildSalesBoardSnapshot,
} from "@/lib/calculations";
import {
  CYCLE_START_MARKER_GOAL_DATE,
  decodeGoalIntAsDate,
  encodeDateAsGoalInt,
  formatShortDateEs,
  getFirstDayOfMonth,
  getSantoDomingoToday,
  resolveDateRangeFilter,
} from "@/lib/date-utils";
import {
  createSeedDemoDatabase,
  readDemoDatabase,
  writeDemoDatabase,
} from "@/lib/demo-store";
import { buildPointsReport } from "@/lib/points-report";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import {
  BatchSaveDailySalesInput,
  CloseMonthSalesInput,
  CreateSellerInput,
  UpdateManagerSettingsInput,
  UpdateSellerInput,
} from "@/lib/validations";

export interface AdminActor {
  userId: string | null;
  email: string;
}

const PRIZE_TZ_DELIMITER = "||";

function normalizeAppSettingsRow(raw: AppSettings | null | undefined): AppSettings {
  const base: AppSettings = raw ?? {
    id: 1,
    store_name: "YACELLTECH",
    board_title: "Ranking de puntos",
    manager_name: "Roberto Méndez",
    manager_label: "MANAGER GENERAL",
    manager_avatar_url: null,
    default_general_goal: 50,
    default_monthly_seller_goal: 400,
    default_monthly_manager_goal: 1000,
    monthly_seller_prize_name: "",
    monthly_seller_prize_value: 0,
    timezone: "America/Santo_Domingo",
    is_demo_environment: false,
    version: 1,
    updated_at: new Date().toISOString(),
  };

  let tz = base.timezone || "America/Santo_Domingo";
  let fallbackName = "";
  let fallbackValue = 0;
  let fallbackStreaksEnabled = false;

  if (tz.includes(PRIZE_TZ_DELIMITER)) {
    const [cleanTz, encodedJson] = tz.split(PRIZE_TZ_DELIMITER, 2);
    tz = cleanTz || "America/Santo_Domingo";
    if (encodedJson) {
      try {
        const parsed = JSON.parse(encodedJson) as { name?: unknown; value?: unknown; streaks_enabled?: unknown };
        fallbackStreaksEnabled = parsed.streaks_enabled === true;
        if (typeof parsed.name === "string") fallbackName = parsed.name.trim();
        if (typeof parsed.value === "number" && Number.isFinite(parsed.value)) {
          fallbackValue = Math.max(0, Math.floor(parsed.value));
        }
      } catch {
        // Ignorar metadatos malformados
      }
    }
  }

  const explicitName = typeof base.monthly_seller_prize_name === "string" ? base.monthly_seller_prize_name.trim() : "";
  const explicitValue =
    typeof base.monthly_seller_prize_value === "number" && Number.isFinite(base.monthly_seller_prize_value)
      ? Math.max(0, Math.floor(base.monthly_seller_prize_value))
      : 0;

  return {
    ...base,
    timezone: tz,
    streaks_enabled: base.streaks_enabled ?? fallbackStreaksEnabled,
    monthly_seller_prize_name: explicitName || fallbackName,
    monthly_seller_prize_value: explicitValue > 0 ? explicitValue : fallbackValue,
  };
}

function encodeTimezoneWithPrize(baseTimezone: string, prizeName: string, prizeValue: number, streaksEnabled: boolean): string {
  const cleanTz = (baseTimezone || "America/Santo_Domingo").split(PRIZE_TZ_DELIMITER)[0] || "America/Santo_Domingo";
  const cleanName = prizeName.trim();
  const cleanValue = Math.max(0, Math.floor(prizeValue));
  if (!cleanName && cleanValue === 0 && !streaksEnabled) {
    return cleanTz;
  }
  return `${cleanTz}${PRIZE_TZ_DELIMITER}${JSON.stringify({ name: cleanName, value: cleanValue, streaks_enabled: streaksEnabled })}`;
}
/**
 * Obtiene el estado completo del tablero para una fecha o rango de fechas.
 * Público: solo expone los campos destinados al tablero; nunca expone audit_logs ni perfiles privados.
 */
export async function fetchSalesBoardSnapshot(params?: {
  preset?: DateFilterPreset;
  customStart?: string;
  customEnd?: string;
}): Promise<SalesBoardSnapshot> {
  const today = getSantoDomingoToday();
  const preset = params?.preset ?? "today";
  let dateFilter = resolveDateRangeFilter(
    preset,
    today,
    params?.customStart,
    params?.customEnd
  );

  const supabase = await getSupabaseServerClient();

  if (supabase) {
    let queryStartDate = dateFilter.startDate;
    if (preset === "thisMonth") {
      const markerRes = await supabase
        .from("daily_goals")
        .select("general_goal")
        .eq("goal_date", CYCLE_START_MARKER_GOAL_DATE)
        .maybeSingle();
      const cycleStart = decodeGoalIntAsDate(markerRes.data?.general_goal);
      if (cycleStart && cycleStart <= today) {
        queryStartDate = cycleStart;
        dateFilter = {
          ...dateFilter,
          startDate: cycleStart,
          label:
            cycleStart !== getFirstDayOfMonth(today)
              ? `Este mes (desde ${formatShortDateEs(cycleStart)})`
              : dateFilter.label,
        };
      }
    }

    const [settingsRes, sellersRes, salesRes, logsRes] = await Promise.all([
      supabase.from("app_settings").select("*").eq("id", 1).single(),
      supabase
        .from("sellers")
        .select("*")
        .order("display_order", { ascending: true })
        .order("full_name", { ascending: true }),
      supabase
        .from("daily_sales")
        .select("*")
        .gte("sale_date", queryStartDate)
        .lte("sale_date", dateFilter.endDate),
      supabase
        .from("audit_logs")
        .select("*")
        .in("action_type", ["BATCH_DAILY_SALES_UPDATE", "POINTS_RETURN", "MONTH_CLOSED"])
        .gte("sale_date", queryStartDate)
        .lte("sale_date", dateFilter.endDate)
        .order("created_at", { ascending: true }),
    ]);

    for (const result of [settingsRes, sellersRes, salesRes]) {
      if (result.error) throw new Error(`No se pudo cargar el tablero: ${result.error.message}`);
    }

    const settings: AppSettings = normalizeAppSettingsRow(settingsRes.data as AppSettings | null);

    const sellers = (sellersRes.data as Seller[] | null) ?? [];
    const dailySales = (salesRes.data as DailySaleRecord[] | null) ?? [];
    const rawLogs = (logsRes.data as AuditLogEntry[] | null) ?? [];

    let movements: SalesBoardSnapshot["movements"] = [];
    try {
      const rep = buildPointsReport({
        startDate: queryStartDate,
        endDate: dateFilter.endDate,
        storeName: settings.store_name,
        sellers,
        sales: dailySales,
        logs: rawLogs,
      });
      movements = rep.movements;
    } catch {
      // Ignorar fallback si falla el reporte
    }

    const selectedDate = dateFilter.endDate;
    const [daysOffRes, firstClosures] = await Promise.all([
      supabase.rpc("board_days_off_for_date", { p_date: selectedDate }),
      supabase.from("leadership_daily_closures").select("closure_date,leader_ids").lt("closure_date", today).order("closure_date", { ascending: false }).range(0, 999),
    ]);
    if (daysOffRes.error || firstClosures.error) throw new Error("No se pudieron cargar los días libres o cierres de liderazgo.");
    const closures: { closure_date: string; leader_ids: string[] }[] = firstClosures.data ?? [];
    for (let offset = 1000; closures.length === offset; offset += 1000) {
      const page = await supabase.from("leadership_daily_closures").select("closure_date,leader_ids").lt("closure_date", today).order("closure_date", { ascending: false }).range(offset, offset + 999);
      if (page.error) throw new Error("No se pudieron cargar los cierres de liderazgo.");
      closures.push(...(page.data ?? []));
    }
    return buildSalesBoardSnapshot({
      dayOffSellerIds: (daysOffRes.data ?? []).map((row: { seller_id: string }) => row.seller_id),
      leadershipClosures: closures, streakToday: today,
      settings,
      sellers,
      dailySales,
      dailyGoals: [],
      dateFilter,
      dataSource: "supabase",
      movements,
    });
  }

  // Modo de demostración local (aislado de producción)
  const demoDb = readDemoDatabase();
  if (preset === "thisMonth") {
    const marker = demoDb.dailyGoals.find((g) => g.goal_date === CYCLE_START_MARKER_GOAL_DATE);
    const cycleStart = decodeGoalIntAsDate(marker?.general_goal);
    if (cycleStart && cycleStart <= today) {
      dateFilter = {
        ...dateFilter,
        startDate: cycleStart,
        label:
          cycleStart !== getFirstDayOfMonth(today)
            ? `Este mes (desde ${formatShortDateEs(cycleStart)})`
            : dateFilter.label,
      };
    }
  }

  const demoLogs = demoDb.auditLogs.filter(
    (l) => l.sale_date && l.sale_date >= dateFilter.startDate && l.sale_date <= dateFilter.endDate
  );
  let demoMovements: SalesBoardSnapshot["movements"] = [];
  try {
    const rep = buildPointsReport({
      startDate: dateFilter.startDate,
      endDate: dateFilter.endDate,
      storeName: demoDb.settings.store_name,
      sellers: demoDb.sellers,
      sales: demoDb.dailySales,
      logs: demoLogs,
    });
    demoMovements = rep.movements;
  } catch {}

  const selectedDate = dateFilter.endDate;
  const selectedWeekday = new Date(`${selectedDate}T12:00:00Z`).getUTCDay() || 7;
  return buildSalesBoardSnapshot({
    dayOffSellerIds: demoDb.sellers.filter((seller) => {
      const explicit = demoDb.dayOffOverrides?.[`${seller.id}:${selectedDate}`];
      const history = (demoDb.weeklyDaysOffHistory ?? [])
        .filter((item) => item.seller_id === seller.id && item.effective_date <= selectedDate)
        .sort((a, b) => b.effective_date.localeCompare(a.effective_date))[0];
      const weekday = history ? history.weekday : selectedDate === today ? demoDb.weeklyDaysOff?.[seller.id] : null;
      return explicit ?? weekday === selectedWeekday;
    }).map((seller) => seller.id),
    leadershipClosures: demoDb.leadershipClosures ?? [], streakToday: today,
    settings: demoDb.settings,
    sellers: demoDb.sellers,
    dailySales: demoDb.dailySales,
    dailyGoals: [],
    dateFilter,
    dataSource: "demo-local",
    movements: demoMovements,
  });
}

/**
 * Suma puntos o corrige totales diarios. El request_id evita duplicar reintentos.
 */
export async function saveBatchDailySales(
  input: BatchSaveDailySalesInput,
  actor: AdminActor
): Promise<{ snapshot: SalesBoardSnapshot; updatedCount: number }> {
  const nowIso = new Date().toISOString();
  const requestId = input.request_id ?? crypto.randomUUID();
  const operation = {
    sale_date: input.sale_date,
    general_goal: input.general_goal ?? 0,
    mode: input.mode,
    entries: input.entries,
    invoices: input.invoices,
  };
  const supabase = await getSupabaseServerClient();

  if (supabase) {
    if (input.mode === "return") {
      let executedViaRpc = false;
      let rpcCount = 0;
      try {
        const { data, error } = await supabase.rpc("apply_daily_points", {
          p_request_id: requestId,
          p_sale_date: input.sale_date,
          p_general_goal: input.general_goal ?? 0,
          p_entries: input.entries,
          p_mode: input.mode,
        });
        if (!error) {
          executedViaRpc = true;
          rpcCount = Number(data?.updatedCount ?? 0);
        }
      } catch {
        executedViaRpc = false;
      }

      if (executedViaRpc) {
        if (input.invoices && input.invoices.length > 0) {
          await supabase.from("audit_logs").update({
            new_values: {
              request: operation,
              invoices: input.invoices,
              sellers: input.entries,
            },
          }).eq("id", requestId);
        }
        const snapshot = await fetchSalesBoardSnapshot({
          preset: "custom", customStart: input.sale_date, customEnd: input.sale_date,
        });
        return { snapshot, updatedCount: rpcCount };
      }

      // Fallback directo para devolución en Supabase
      const auditBefore: { seller_id: string; seller_name: string; units_sold: number }[] = [];
      const auditAfter: { seller_id: string; seller_name: string; units_sold: number }[] = [];
      let count = 0;

      for (const entry of input.entries) {
        const { data: sellerRow } = await supabase.from("sellers").select("*").eq("id", entry.seller_id).single();
        if (!sellerRow) throw new Error("Vendedor no encontrado");

        const { data: saleRow } = await supabase
          .from("daily_sales")
          .select("*")
          .eq("seller_id", entry.seller_id)
          .eq("sale_date", input.sale_date)
          .maybeSingle();

        const prevUnits = (saleRow as DailySaleRecord | null)?.units_sold ?? 0;
        if (prevUnits < entry.units_sold) {
          throw new Error(`No se puede aplicar la devolución: el vendedor ${sellerRow.full_name} solo tiene ${prevUnits} punto(s) en esta fecha y se intentan descontar ${entry.units_sold}.`);
        }
        const nextUnits = prevUnits - entry.units_sold;

        auditBefore.push({ seller_id: sellerRow.id, seller_name: sellerRow.full_name, units_sold: prevUnits });
        auditAfter.push({ seller_id: sellerRow.id, seller_name: sellerRow.full_name, units_sold: nextUnits });

        const { error: upsertErr } = await supabase.from("daily_sales").upsert({
          seller_id: entry.seller_id,
          sale_date: input.sale_date,
          units_sold: nextUnits,
          individual_goal_snapshot: 0,
          version: ((saleRow as DailySaleRecord | null)?.version ?? 0) + 1,
          updated_by: actor.userId,
          updated_at: nowIso,
        }, { onConflict: "seller_id,sale_date" });
        if (upsertErr) throw new Error(upsertErr.message);
        count++;
      }

      await supabase.from("audit_logs").insert({
        id: requestId,
        actor_id: actor.userId,
        actor_email: actor.email,
        action_type: "POINTS_RETURN",
        entity_type: "daily_sales",
        entity_id: input.sale_date,
        sale_date: input.sale_date,
        previous_values: { sellers: auditBefore },
        new_values: { sellers: auditAfter, request: operation, invoices: input.invoices },
      });

      const snapshot = await fetchSalesBoardSnapshot({
        preset: "custom", customStart: input.sale_date, customEnd: input.sale_date,
      });
      return { snapshot, updatedCount: count };
    }

    const { data, error } = await supabase.rpc("apply_daily_points", {
      p_request_id: requestId, p_sale_date: input.sale_date,
      p_general_goal: input.general_goal ?? 0, p_entries: input.entries, p_mode: input.mode,
    });
    if (error) throw new Error(error.message);
    const snapshot = await fetchSalesBoardSnapshot({
      preset: "custom", customStart: input.sale_date, customEnd: input.sale_date,
    });
    return { snapshot, updatedCount: Number(data?.updatedCount ?? 0) };
  }
  // Modo demostración local
  const demoDb = readDemoDatabase();
  const previousRequest = demoDb.auditLogs.find((log) => log.id === requestId);
  if (previousRequest) {
    if (previousRequest.actor_id !== actor.userId || JSON.stringify(previousRequest.new_values?.request) !== JSON.stringify(operation)) {
      throw new Error("CONFLICT: Esta operación ya existe con otros datos.");
    }
    return { snapshot: await fetchSalesBoardSnapshot({ preset: "custom", customStart: input.sale_date, customEnd: input.sale_date }), updatedCount: 0 };
  }
  const { updatedSales, updatedSellers, auditDiffs } =
    applyDirectCumulativeDailySalesUpdate({
      saleDate: input.sale_date,
      existingSales: demoDb.dailySales,
      sellers: demoDb.sellers,
      updates: input.entries.map((entry) => {
        const previous = demoDb.dailySales.find((sale) => sale.seller_id === entry.seller_id && sale.sale_date === input.sale_date);
        let total = entry.units_sold;
        if (input.mode === "add") {
          total = (previous?.units_sold ?? 0) + entry.units_sold;
        } else if (input.mode === "return") {
          const prev = previous?.units_sold ?? 0;
          if (prev < entry.units_sold) {
            const seller = demoDb.sellers.find((s) => s.id === entry.seller_id);
            throw new Error(`No se puede aplicar la devolución: el vendedor ${seller?.full_name ?? entry.seller_id} solo tiene ${prev} punto(s) en esta fecha y se intentan descontar ${entry.units_sold}.`);
          }
          total = prev - entry.units_sold;
        }
        if (total > 100000) throw new Error("El total diario no puede exceder 100000 puntos");
        return { seller_id: entry.seller_id, units_sold: total, expected_version: input.mode === "set" ? entry.expected_version : undefined };
      }),
      actorId: actor.userId,
      nowIso,
    });

  demoDb.dailySales = updatedSales;
  demoDb.sellers = updatedSellers;

  demoDb.settings.updated_at = nowIso;

  demoDb.auditLogs.unshift({
    id: requestId,
    actor_id: actor.userId,
    actor_email: actor.email,
    action_type: input.mode === "return" ? "POINTS_RETURN" : "BATCH_DAILY_SALES_UPDATE",
    entity_type: "daily_sales",
    entity_id: input.sale_date,
    sale_date: input.sale_date,
    previous_values: {
      sellers: auditDiffs.map((d) => ({
        seller_id: d.seller_id, seller_name: d.seller_name,
        units_sold: d.previous_units,
      })),
    },
    new_values: {
      request: operation,
      invoices: input.invoices,
      sellers: auditDiffs.map((d) => ({
        seller_id: d.seller_id, seller_name: d.seller_name,
        units_sold: d.new_units,
      })),
    },
    created_at: nowIso,
  });

  writeDemoDatabase(demoDb);

  const snapshot = await fetchSalesBoardSnapshot({
    preset: "custom",
    customStart: input.sale_date,
    customEnd: input.sale_date,
  });

  return { snapshot, updatedCount: auditDiffs.length };
}

/**
 * Cierra el mes/ciclo actual y reinicia la pantalla pública y el contador activo a 0,
 * preservando intacto el historial diario de cada vendedor en reportes y Excel.
 */
async function fetchCycleStartMarker(): Promise<string | null> {
  const supabase = await getSupabaseServerClient();
  if (supabase) {
    const { data, error } = await supabase
      .from("daily_goals")
      .select("general_goal")
      .eq("goal_date", CYCLE_START_MARKER_GOAL_DATE)
      .maybeSingle();
    if (error) {
      throw new Error(`No se pudo leer el inicio del ciclo: ${error.message}`);
    }
    return decodeGoalIntAsDate(data?.general_goal);
  }
  const marker = readDemoDatabase().dailyGoals.find((g) => g.goal_date === CYCLE_START_MARKER_GOAL_DATE);
  return decodeGoalIntAsDate(marker?.general_goal);
}

export async function closeCurrentMonthAndResetBoard(
  input: CloseMonthSalesInput,
  actor: AdminActor
): Promise<{
  snapshot: SalesBoardSnapshot;
  monthSnapshot: SalesBoardSnapshot;
  closedTotal: number;
}> {
  const closeDate = input.sale_date ?? getSantoDomingoToday();
  const nowIso = new Date().toISOString();
  const requestId = input.request_id ?? crypto.randomUUID();
  const markerGoalInt = encodeDateAsGoalInt(closeDate);

  const today = getSantoDomingoToday();
  if (closeDate > today) {
    throw new Error("La fecha de cierre no puede ser futura.");
  }

  const [currentMonthSnap, beforeDaySnap] = await Promise.all([
    fetchSalesBoardSnapshot({ preset: "thisMonth" }),
    fetchSalesBoardSnapshot({ preset: "custom", customStart: closeDate, customEnd: closeDate }),
  ]);
  let beforeMonthSnap = currentMonthSnap;

  // Si se cierra en una fecha pasada, el ciclo cerrado llega solo hasta esa fecha;
  // lo cargado después queda en el ciclo nuevo.
  let cycleStartForClose = beforeMonthSnap.dateFilter.startDate;
  if (closeDate < cycleStartForClose) {
    // Sin marcador de ciclo, "este mes" arranca el día 1 del mes actual; si la fecha de cierre
    // cae en un mes anterior, el ciclo cerrado empieza el día 1 de ese mes.
    const marker = await fetchCycleStartMarker();
    if (marker && marker > closeDate) {
      throw new Error(
        `La fecha de cierre no puede ser anterior al inicio del ciclo actual (${marker}).`
      );
    }
    cycleStartForClose = getFirstDayOfMonth(closeDate);
  }
  if (closeDate < today || cycleStartForClose !== beforeMonthSnap.dateFilter.startDate) {
    beforeMonthSnap = await fetchSalesBoardSnapshot({
      preset: "custom",
      customStart: cycleStartForClose,
      customEnd: closeDate,
    });
  }

  const dayPointsBySeller = new Map<string, number>();
  for (const item of beforeDaySnap.allSellersAdminTable) {
    dayPointsBySeller.set(item.seller.id, item.unitsSold);
  }
  if (beforeDaySnap.managerContribution) {
    const { seller, unitsSold } = beforeDaySnap.managerContribution;
    dayPointsBySeller.set(seller.id, unitsSold);
  }
  for (const item of beforeDaySnap.otherSellers ?? []) {
    dayPointsBySeller.set(item.seller.id, item.unitsSold);
  }
  const monthlyParticipants = beforeMonthSnap.allSellersAdminTable;
  const manager = beforeMonthSnap.managerContribution;
  // Los "otros vendedores" no suman al total del tablero, pero se guardan en el cierre para no perder sus puntos del reporte.
  const monthlyTotals = [
    ...(manager ? [manager] : []),
    ...monthlyParticipants,
    ...(beforeMonthSnap.otherSellers ?? []),
  ];

  const previousValues = {
    period_start: beforeMonthSnap.dateFilter.startDate,
    period_end: closeDate,
    general_goal: beforeMonthSnap.manager.generalGoal,
    total_points: beforeMonthSnap.manager.totalUnitsSold,
    sellers: monthlyTotals.map((item) => ({
      seller_id: item.seller.id,
      seller_name: item.seller.full_name,
      units_sold: item.unitsSold,
      month_points: item.unitsSold,
      day_points_closed: dayPointsBySeller.get(item.seller.id) ?? 0,
      individual_goal: item.seller.individual_goal,
    })),
  };

  const newValues = {
    cycle_start_date: closeDate,
    closed_at: nowIso,
    general_goal: beforeDaySnap.manager.generalGoal,
    total_points: 0,
    request: { mode: "close_month", sale_date: closeDate },
    sellers: monthlyTotals.map((item) => ({
      seller_id: item.seller.id,
      seller_name: item.seller.full_name,
      units_sold: 0,
      month_points: 0,
      individual_goal: item.seller.individual_goal,
    })),
  };

  const supabase = await getSupabaseServerClient();
  if (supabase) {
    const existingAudit = await supabase.from("audit_logs").select("id").eq("id", requestId).maybeSingle();
    if (!existingAudit.data) {
      // Reiniciar a 0 únicamente la fecha de cierre para que el nuevo ciclo empiece en 0 sin borrar días anteriores
      const { data: todaySales, error: salesErr } = await supabase
        .from("daily_sales")
        .select("*")
        .eq("sale_date", closeDate);
      if (salesErr) throw new Error(salesErr.message);

      for (const sale of (todaySales as DailySaleRecord[] | null) ?? []) {
        if (sale.units_sold > 0) {
          const { error: updErr } = await supabase
            .from("daily_sales")
            .update({
              units_sold: 0,
              version: sale.version + 1,
              updated_by: actor.userId,
              updated_at: nowIso,
            })
            .eq("id", sale.id);
          if (updErr) throw new Error(updErr.message);
        }
      }

      const { error: markerErr } = await supabase.from("daily_goals").upsert(
        {
          goal_date: CYCLE_START_MARKER_GOAL_DATE,
          general_goal: markerGoalInt,
          updated_by: actor.userId,
          updated_at: nowIso,
        },
        { onConflict: "goal_date" }
      );
      if (markerErr) throw new Error(markerErr.message);

      const { error: auditErr } = await supabase.from("audit_logs").insert({
        id: requestId,
        actor_id: actor.userId,
        actor_email: actor.email,
        action_type: "MONTH_CLOSED",
        entity_type: "daily_sales",
        entity_id: closeDate,
        sale_date: closeDate,
        previous_values: previousValues,
        new_values: newValues,
      });
      if (auditErr) throw new Error(auditErr.message);
    }

    const [snapshot, monthSnapshot] = await Promise.all([
      fetchSalesBoardSnapshot({ preset: "custom", customStart: closeDate, customEnd: closeDate }),
      fetchSalesBoardSnapshot({ preset: "thisMonth" }),
    ]);

    return {
      snapshot,
      monthSnapshot,
      closedTotal: beforeMonthSnap.manager.totalUnitsSold,
    };
  }

  // Modo demostración local
  const demoDb = readDemoDatabase();
  const alreadyProcessed = demoDb.auditLogs.some((log) => log.id === requestId);
  if (!alreadyProcessed) {
    demoDb.dailySales = demoDb.dailySales.map((sale) =>
      sale.sale_date === closeDate && sale.units_sold > 0
        ? {
            ...sale,
            units_sold: 0,
            version: sale.version + 1,
            updated_by: actor.userId,
            updated_at: nowIso,
          }
        : sale
    );

    const markerIdx = demoDb.dailyGoals.findIndex((g) => g.goal_date === CYCLE_START_MARKER_GOAL_DATE);
    if (markerIdx >= 0 && demoDb.dailyGoals[markerIdx]) {
      demoDb.dailyGoals[markerIdx] = {
        ...demoDb.dailyGoals[markerIdx]!,
        general_goal: markerGoalInt,
        updated_by: actor.userId,
        updated_at: nowIso,
      };
    } else {
      demoDb.dailyGoals.push({
        id: `goal-${CYCLE_START_MARKER_GOAL_DATE}`,
        goal_date: CYCLE_START_MARKER_GOAL_DATE,
        general_goal: markerGoalInt,
        updated_by: actor.userId,
        created_at: nowIso,
        updated_at: nowIso,
      });
    }

    demoDb.settings.updated_at = nowIso;
    demoDb.auditLogs.unshift({
      id: requestId,
      actor_id: actor.userId,
      actor_email: actor.email,
      action_type: "MONTH_CLOSED",
      entity_type: "daily_sales",
      entity_id: closeDate,
      sale_date: closeDate,
      previous_values: previousValues,
      new_values: newValues,
      created_at: nowIso,
    });

    writeDemoDatabase(demoDb);
  }

  const [snapshot, monthSnapshot] = await Promise.all([
    fetchSalesBoardSnapshot({ preset: "custom", customStart: closeDate, customEnd: closeDate }),
    fetchSalesBoardSnapshot({ preset: "thisMonth" }),
  ]);

  return {
    snapshot,
    monthSnapshot,
    closedTotal: beforeMonthSnap.manager.totalUnitsSold,
  };
}

/**
 * Elimina registros de prueba anteriores a una fecha específica,
 * conservando el ciclo y las ventas a partir de dicha fecha.
 */
export async function purgeTestHistoryBeforeDate(
  keepFromDate: string = "2026-10-29",
  actor: AdminActor
): Promise<{ deletedSalesCount: number; deletedGoalsCount: number }> {
  const supabase = await getSupabaseServerClient();

  if (supabase) {
    const { data: deletedSales, error: salesErr } = await supabase
      .from("daily_sales")
      .delete()
      .lt("sale_date", keepFromDate)
      .select("id");
    if (salesErr) throw new Error(`Error al eliminar ventas de prueba: ${salesErr.message}`);

    const { data: deletedGoals, error: goalsErr } = await supabase
      .from("daily_goals")
      .delete()
      .lt("goal_date", keepFromDate)
      .neq("goal_date", CYCLE_START_MARKER_GOAL_DATE)
      .select("id");
    if (goalsErr) throw new Error(`Error al eliminar metas de prueba: ${goalsErr.message}`);

    await supabase.from("audit_logs").insert({
      id: crypto.randomUUID(),
      actor_id: actor.userId,
      actor_email: actor.email || "admin@yacelltech.com",
      action_type: "PURGE_TEST_HISTORY",
      entity_type: "daily_sales",
      entity_id: keepFromDate,
      sale_date: keepFromDate,
      previous_values: null,
      new_values: {
        keepFromDate,
        deletedSalesCount: deletedSales?.length ?? 0,
        deletedGoalsCount: deletedGoals?.length ?? 0,
      },
    });

    return {
      deletedSalesCount: deletedSales?.length ?? 0,
      deletedGoalsCount: deletedGoals?.length ?? 0,
    };
  }

  // Modo demostración local
  const demoDb = readDemoDatabase();
  const initialSalesCount = demoDb.dailySales.length;
  const initialGoalsCount = demoDb.dailyGoals.length;

  demoDb.dailySales = demoDb.dailySales.filter((s) => s.sale_date >= keepFromDate);
  demoDb.dailyGoals = demoDb.dailyGoals.filter(
    (g) => g.goal_date >= keepFromDate || g.goal_date === CYCLE_START_MARKER_GOAL_DATE
  );
  demoDb.auditLogs = demoDb.auditLogs.filter((a) => !a.sale_date || a.sale_date >= keepFromDate);

  writeDemoDatabase(demoDb);

  return {
    deletedSalesCount: initialSalesCount - demoDb.dailySales.length,
    deletedGoalsCount: initialGoalsCount - demoDb.dailyGoals.length,
  };
}

/**
 * Reinicia por completo los puntos del ciclo actual a partir de una fecha específica (por defecto 2026-10-29),
 * actualizando el marcador del ciclo oficial y eliminando las ventas acumuladas para volver a cargar
 * los puntos día por día desde cero.
 */
export async function resetCycleStartingFromDate(
  startDate: string = "2026-10-29",
  actor: AdminActor
): Promise<{ deletedSalesCount: number; message: string }> {
  const supabase = await getSupabaseServerClient();

  if (supabase) {
    // 1. Eliminar todas las ventas para arrancar desde cero
    const { data: deletedSales, error: salesErr } = await supabase
      .from("daily_sales")
      .delete()
      .gte("sale_date", "1970-01-01")
      .select("id");
    if (salesErr) throw new Error(`Error al limpiar ventas: ${salesErr.message}`);

    // 2. Eliminar logs de ventas acumuladas y devoluciones para que el historial quede limpio
    await supabase
      .from("audit_logs")
      .delete()
      .in("action_type", ["BATCH_DAILY_SALES_UPDATE", "POINTS_RETURN", "MONTH_CLOSED"]);

    // 3. Actualizar el marcador de inicio de ciclo en daily_goals
    const markerValue = encodeDateAsGoalInt(startDate);
    const { data: existingMarker } = await supabase
      .from("daily_goals")
      .select("id")
      .eq("goal_date", CYCLE_START_MARKER_GOAL_DATE)
      .maybeSingle();

    if (existingMarker) {
      await supabase
        .from("daily_goals")
        .update({
          general_goal: markerValue,
          updated_at: new Date().toISOString(),
        })
        .eq("id", existingMarker.id);
    } else {
      await supabase.from("daily_goals").insert({
        id: crypto.randomUUID(),
        goal_date: CYCLE_START_MARKER_GOAL_DATE,
        general_goal: markerValue,
      });
    }

    // 4. Registrar auditoría del reinicio
    await supabase.from("audit_logs").insert({
      id: crypto.randomUUID(),
      actor_id: actor.userId,
      actor_email: actor.email || "admin@yacelltech.com",
      action_type: "RESET_CYCLE",
      entity_type: "daily_sales",
      entity_id: startDate,
      sale_date: startDate,
      previous_values: null,
      new_values: {
        startDate,
        deletedSalesCount: deletedSales?.length ?? 0,
      },
    });

    return {
      deletedSalesCount: deletedSales?.length ?? 0,
      message: `Ciclo reiniciado con éxito desde el ${formatShortDateEs(startDate)}. Los puntos quedaron en 0 y listos para cargar día por día.`,
    };
  }

  // Modo demostración local
  const demoDb = readDemoDatabase();
  const deletedSalesCount = demoDb.dailySales.length;
  demoDb.dailySales = [];
  demoDb.auditLogs = demoDb.auditLogs.filter(
    (l) => !["BATCH_DAILY_SALES_UPDATE", "POINTS_RETURN", "MONTH_CLOSED"].includes(l.action_type)
  );

  const markerIdx = demoDb.dailyGoals.findIndex((g) => g.goal_date === CYCLE_START_MARKER_GOAL_DATE);
  const markerVal = encodeDateAsGoalInt(startDate);
  if (markerIdx >= 0 && demoDb.dailyGoals[markerIdx]) {
    demoDb.dailyGoals[markerIdx].general_goal = markerVal;
  } else {
    demoDb.dailyGoals.push({
      id: `goal-${CYCLE_START_MARKER_GOAL_DATE}`,
      goal_date: CYCLE_START_MARKER_GOAL_DATE,
      general_goal: markerVal,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
  }
  writeDemoDatabase(demoDb);

  return {
    deletedSalesCount,
    message: `Ciclo reiniciado con éxito desde el ${formatShortDateEs(startDate)}.`,
  };
}

/**
 * Crea un nuevo vendedor sin alterar historiales previos.
 */
export async function createSellerRecord(
  input: CreateSellerInput,
  actor: AdminActor
): Promise<Seller> {
  const nowIso = new Date().toISOString();
  const supabase = await getSupabaseServerClient();
  const isOtherKind = input.seller_kind === "monthly" || input.seller_kind === "intern";

  if (supabase) {
    const { data, error } = await supabase
      .from("sellers")
      .insert({
        full_name: input.full_name,
        avatar_url: input.avatar_url ?? null,
        ...(input.avatar_display ? { avatar_display: input.avatar_display } : {}),
        bar_color: input.bar_color,
        individual_goal: 0,
        is_active: input.is_active,
        show_on_board: isOtherKind ? false : input.show_on_board,
        // Solo se envía para mensuales/pasantes: así crear vendedores normales no depende de la migración.
        ...(isOtherKind ? { seller_kind: input.seller_kind } : {}),
        display_order: input.display_order,
        is_demo: false,
      })
      .select("*")
      .single();

    if (error || !data) {
      throw new Error(`No se pudo crear el vendedor: ${error?.message ?? "Error desconocido"}`);
    }

    await supabase.from("audit_logs").insert({
      actor_id: actor.userId,
      actor_email: actor.email,
      action_type: "SELLER_CREATED",
      entity_type: "sellers",
      entity_id: data.id,
      previous_values: null,
      new_values: data,
    });

    return data as Seller;
  }

  const demoDb = readDemoDatabase();
  const newSeller: Seller = {
    id: crypto.randomUUID(),
    full_name: input.full_name,
    avatar_url: input.avatar_url ?? null,
    avatar_display: input.avatar_display ?? null,
    bar_color: input.bar_color,
    individual_goal: 0,
    is_active: input.is_active,
    show_on_board: isOtherKind ? false : input.show_on_board,
    ...(isOtherKind ? { seller_kind: input.seller_kind } : {}),
    display_order:
      input.display_order > 0 ? input.display_order : demoDb.sellers.length + 1,
    is_demo: true,
    created_at: nowIso,
    updated_at: nowIso,
  };

  demoDb.sellers.push(newSeller);
  demoDb.settings.updated_at = nowIso;
  demoDb.auditLogs.unshift({
    id: crypto.randomUUID(),
    actor_id: actor.userId,
    actor_email: actor.email,
    action_type: "SELLER_CREATED",
    entity_type: "sellers",
    entity_id: newSeller.id,
    sale_date: null,
    previous_values: null,
    new_values: {
      full_name: newSeller.full_name,
      avatar_url: newSeller.avatar_url,
      avatar_display: newSeller.avatar_display,
      display_order: newSeller.display_order,
      individual_goal: newSeller.individual_goal,
      bar_color: newSeller.bar_color,
      is_active: newSeller.is_active,
      show_on_board: newSeller.show_on_board,
    },
    created_at: nowIso,
  });

  writeDemoDatabase(demoDb);
  return newSeller;
}

/**
 * Actualiza o desactiva un vendedor existente conservando su historial.
 */
export async function updateSellerRecord(
  input: UpdateSellerInput,
  actor: AdminActor
): Promise<Seller> {
  const nowIso = new Date().toISOString();
  const supabase = await getSupabaseServerClient();

  if (supabase) {
    const { data: prevSeller } = await supabase
      .from("sellers")
      .select("*")
      .eq("id", input.id)
      .single();
    if (prevSeller?.is_manager) throw new Error("Edita el perfil desde Manager General.");

    const updatePayload: Record<string, unknown> = { updated_at: nowIso };
    if (input.full_name !== undefined) updatePayload.full_name = input.full_name;
    if (input.avatar_url !== undefined) updatePayload.avatar_url = input.avatar_url;
    if (input.avatar_display !== undefined) updatePayload.avatar_display = input.avatar_display;
    if (input.bar_color !== undefined) updatePayload.bar_color = input.bar_color;
    if (input.is_active !== undefined) updatePayload.is_active = input.is_active;
    if (input.show_on_board !== undefined)
      updatePayload.show_on_board = input.show_on_board;
    if (input.seller_kind !== undefined) {
      updatePayload.seller_kind = input.seller_kind;
      if (input.seller_kind !== "regular") updatePayload.show_on_board = false;
    }
    if (input.display_order !== undefined)
      updatePayload.display_order = input.display_order;

    const { data, error } = await supabase
      .from("sellers")
      .update(updatePayload)
      .eq("id", input.id)
      .select("*")
      .single();

    if (error || !data) {
      throw new Error(
        `No se pudo actualizar el vendedor: ${error?.message ?? "Error desconocido"}`
      );
    }

    await supabase.from("audit_logs").insert({
      actor_id: actor.userId,
      actor_email: actor.email,
      action_type: "SELLER_UPDATED",
      entity_type: "sellers",
      entity_id: input.id,
      previous_values: prevSeller ?? null,
      new_values: data,
    });

    return data as Seller;
  }

  const demoDb = readDemoDatabase();
  const idx = demoDb.sellers.findIndex((s) => s.id === input.id && !s.is_manager);
  if (idx < 0) {
    throw new Error("Vendedor no encontrado");
  }

  const previous = { ...demoDb.sellers[idx]! };
  const updated: Seller = {
    ...previous,
    full_name: input.full_name ?? previous.full_name,
    avatar_url:
      input.avatar_url !== undefined ? input.avatar_url : previous.avatar_url,
    avatar_display:
      input.avatar_display !== undefined ? input.avatar_display : previous.avatar_display,
    bar_color: input.bar_color ?? previous.bar_color,
    is_active: input.is_active ?? previous.is_active,
    show_on_board:
      input.seller_kind && input.seller_kind !== "regular"
        ? false
        : input.show_on_board ?? previous.show_on_board,
    seller_kind: input.seller_kind ?? previous.seller_kind,
    display_order: input.display_order ?? previous.display_order,
    updated_at: nowIso,
  };

  demoDb.sellers[idx] = updated;
  demoDb.settings.updated_at = nowIso;
  demoDb.auditLogs.unshift({
    id: crypto.randomUUID(),
    actor_id: actor.userId,
    actor_email: actor.email,
    action_type: "SELLER_UPDATED",
    entity_type: "sellers",
    entity_id: updated.id,
    sale_date: null,
    previous_values: {
      full_name: previous.full_name,
      avatar_url: previous.avatar_url,
      avatar_display: previous.avatar_display ?? null,
      display_order: previous.display_order,
      individual_goal: previous.individual_goal,
      bar_color: previous.bar_color,
      is_active: previous.is_active,
      show_on_board: previous.show_on_board,
    },
    new_values: {
      full_name: updated.full_name,
      avatar_url: updated.avatar_url,
      avatar_display: updated.avatar_display ?? null,
      display_order: updated.display_order,
      individual_goal: updated.individual_goal,
      bar_color: updated.bar_color,
      is_active: updated.is_active,
      show_on_board: updated.show_on_board,
    },
    created_at: nowIso,
  });

  writeDemoDatabase(demoDb);
  return updated;
}

/**
 * Actualiza la configuración del Manager General y meta general predeterminada.
 * Nota: El total del Manager nunca se introduce manualmente; siempre se calcula desde las ventas.
 */
export async function updateManagerSettingsRecord(
  input: UpdateManagerSettingsInput,
  actor: AdminActor
): Promise<AppSettings> {
  const nowIso = new Date().toISOString();
  const supabase = await getSupabaseServerClient();

  if (supabase) {
    const { data: currentSettings } = await supabase
      .from("app_settings")
      .select("*")
      .eq("id", 1)
      .single();

    if (
      currentSettings &&
      input.expected_version &&
      currentSettings.version !== input.expected_version
    ) {
      throw new Error(
        "CONFLICT: La configuración del Manager fue modificada por otro administrador. Recarga la página."
      );
    }

    const nextVersion = ((currentSettings as AppSettings | null)?.version ?? 1) + 1;
    const normalizedCurrent = normalizeAppSettingsRow(currentSettings as AppSettings | null);
    const nextPrizeName =
      input.monthly_seller_prize_name !== undefined
        ? (input.monthly_seller_prize_name ?? "").trim()
        : normalizedCurrent.monthly_seller_prize_name ?? "";
    const nextPrizeValue =
      input.monthly_seller_prize_value !== undefined
        ? Math.max(0, Math.floor(input.monthly_seller_prize_value ?? 0))
        : normalizedCurrent.monthly_seller_prize_value ?? 0;
    const hasDedicatedPrizeColumns =
      Boolean(currentSettings) &&
      "monthly_seller_prize_name" in (currentSettings as Record<string, unknown>) &&
      "monthly_seller_prize_value" in (currentSettings as Record<string, unknown>);

    const { data, error } = await supabase
      .from("app_settings")
      .update({
        store_name: input.store_name,
        board_title: input.board_title,
        manager_name: input.manager_name,
        manager_label: input.manager_label,
        manager_avatar_url:
          input.manager_avatar_url !== undefined
            ? input.manager_avatar_url
            : (currentSettings as AppSettings | null)?.manager_avatar_url ?? null,
        default_monthly_seller_goal: input.default_monthly_seller_goal,
        ...(input.default_monthly_manager_goal !== undefined
          ? { default_monthly_manager_goal: input.default_monthly_manager_goal }
          : {}),
        ...(hasDedicatedPrizeColumns
          ? {
              monthly_seller_prize_name: nextPrizeName,
              monthly_seller_prize_value: nextPrizeValue,
              timezone: encodeTimezoneWithPrize(normalizedCurrent.timezone, "", 0, input.streaks_enabled ?? normalizedCurrent.streaks_enabled ?? false),
            }
          : {
              timezone: encodeTimezoneWithPrize(normalizedCurrent.timezone, nextPrizeName, nextPrizeValue, input.streaks_enabled ?? normalizedCurrent.streaks_enabled ?? false),
            }),
        version: nextVersion,
        updated_by: actor.userId,
        updated_at: nowIso,
      })
      .eq("id", 1)
      .select("*")
      .single();

    if (error || !data) {
      throw new Error(
        `Error al actualizar Manager General: ${error?.message ?? "Error desconocido"}`
      );
    }

    await supabase.from("audit_logs").insert({
      actor_id: actor.userId,
      actor_email: actor.email,
      action_type: "MANAGER_SETTINGS_UPDATED",
      entity_type: "app_settings",
      entity_id: "1",
      previous_values: currentSettings ?? null,
      new_values: data,
    });

    return normalizeAppSettingsRow(data as AppSettings);
  }

  const demoDb = readDemoDatabase();
  const previous = { ...demoDb.settings };
  const updated: AppSettings = {
    ...previous,
    store_name: input.store_name,
    board_title: input.board_title,
    manager_name: input.manager_name,
    manager_label: input.manager_label,
    manager_avatar_url:
      input.manager_avatar_url !== undefined
        ? input.manager_avatar_url
        : previous.manager_avatar_url,
    streaks_enabled: input.streaks_enabled ?? previous.streaks_enabled ?? false,
    default_monthly_seller_goal: input.default_monthly_seller_goal,
    default_monthly_manager_goal: input.default_monthly_manager_goal ?? previous.default_monthly_manager_goal ?? 1000,
    monthly_seller_prize_name:
      input.monthly_seller_prize_name !== undefined
        ? (input.monthly_seller_prize_name ?? "").trim()
        : previous.monthly_seller_prize_name ?? "",
    monthly_seller_prize_value:
      input.monthly_seller_prize_value !== undefined
        ? Math.max(0, Math.floor(input.monthly_seller_prize_value ?? 0))
        : previous.monthly_seller_prize_value ?? 0,
    version: previous.version + 1,
    updated_by: actor.userId,
    updated_at: nowIso,
  };

  demoDb.settings = updated;

  demoDb.auditLogs.unshift({
    id: crypto.randomUUID(),
    actor_id: actor.userId,
    actor_email: actor.email,
    action_type: "MANAGER_SETTINGS_UPDATED",
    entity_type: "app_settings",
    entity_id: "1",
    sale_date: null,
    previous_values: {
      manager_name: previous.manager_name,
      manager_label: previous.manager_label,
      default_general_goal: previous.default_general_goal,
      default_monthly_seller_goal: previous.default_monthly_seller_goal,
      default_monthly_manager_goal: previous.default_monthly_manager_goal,
      streaks_enabled: previous.streaks_enabled ?? false,
      monthly_seller_prize_name: previous.monthly_seller_prize_name ?? "",
      monthly_seller_prize_value: previous.monthly_seller_prize_value ?? 0,
    },
    new_values: {
      manager_name: updated.manager_name,
      manager_label: updated.manager_label,
      default_general_goal: updated.default_general_goal,
      default_monthly_seller_goal: updated.default_monthly_seller_goal,
      default_monthly_manager_goal: updated.default_monthly_manager_goal,
      streaks_enabled: updated.streaks_enabled ?? false,
      monthly_seller_prize_name: updated.monthly_seller_prize_name ?? "",
      monthly_seller_prize_value: updated.monthly_seller_prize_value ?? 0,
    },
    created_at: nowIso,
  });

  writeDemoDatabase(demoDb);
  return updated;
}

/**
 * Obtiene el historial de cambios (solo accesible para administradores autenticados).
 */
export async function fetchAuditLogs(limit = 40): Promise<AuditLogEntry[]> {
  const supabase = await getSupabaseServerClient();
  if (supabase) {
    const { data, error } = await supabase
      .from("audit_logs")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(limit);

    if (error) {
      throw new Error(`No se pudo cargar el historial: ${error.message}`);
    }
    return (data as AuditLogEntry[]) ?? [];
  }

  const demoDb = readDemoDatabase();
  return demoDb.auditLogs.slice(0, limit);
}

/**
 * Fecha (ISO) del último cierre de mes o reinicio de ciclo, o null si nunca hubo.
 */
export async function fetchLastResetAt(): Promise<string | null> {
  const types = ["MONTH_CLOSED", "RESET_CYCLE"];
  const supabase = await getSupabaseServerClient();
  if (supabase) {
    const { data, error } = await supabase
      .from("audit_logs")
      .select("created_at")
      .in("action_type", types)
      .order("created_at", { ascending: false })
      .limit(1);
    if (error) {
      throw new Error(`No se pudo consultar el último reinicio: ${error.message}`);
    }
    return (data?.[0]?.created_at as string | undefined) ?? null;
  }
  const demoDb = readDemoDatabase();
  const hit = demoDb.auditLogs.find((l) => types.includes(l.action_type));
  return hit?.created_at ?? null;
}

/**
 * Inicializa explícita y seguramente los datos de demostración (5 vendedores con cantidades y metas).
 * Verifica que no existan vendedores reales de producción (`is_demo = false`) antes de proceder.
 */
export async function initializeExplicitDemoData(
  preset: "daily_34_of_50" | "high_volume_350",
  actor: AdminActor
): Promise<SalesBoardSnapshot> {
  const today = getSantoDomingoToday();
  const supabase = await getSupabaseServerClient();

  if (supabase) {
    // Seguridad: Verificar que no existan vendedores reales de producción
    const { data: realSellers, error: countError } = await supabase
      .from("sellers")
      .select("*")
      .eq("is_demo", false)
      .limit(2);

    if (countError) {
      throw new Error(countError.message);
    }

    if (realSellers.some((seller) => !seller.is_manager)) {
      throw new Error(
        "Operación bloqueada por seguridad: Existen vendedores reales de producción. No se permite mezclar datos de demostración con producción."
      );
    }

    const { error: rpcError } = await supabase.rpc("initialize_demo_salesboard", {
      target_date: today,
    });

    if (rpcError) {
      throw new Error(`Error al inicializar demo en Supabase: ${rpcError.message}`);
    }

    return fetchSalesBoardSnapshot({ preset: "today" });
  }

  const freshDemo = createSeedDemoDatabase(preset, today);
  freshDemo.auditLogs[0]!.actor_email = actor.email;
  writeDemoDatabase(freshDemo);

  return fetchSalesBoardSnapshot({ preset: "today" });
}

