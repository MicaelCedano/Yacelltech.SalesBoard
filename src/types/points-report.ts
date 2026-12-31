export interface MonthClosureSellerItem {
  sellerId: string;
  sellerName: string;
  monthPoints: number;
  dayPointsClosed: number;
}

export interface MonthClosureSummary {
  id: string;
  closedDate: string;
  periodStart: string;
  periodEnd: string;
  totalPoints: number;
  closedAt: string;
  closedBy: string;
  sellers: MonthClosureSellerItem[];
}

export interface PointsReport {
  startDate: string;
  endDate: string;
  storeName: string;
  generatedAt: string;
  total: number;
  sellers: {
    id: string;
    name: string;
    kind?: "regular" | "monthly" | "intern";
    active: boolean;
    total: number;
    avatar_url?: string | null;
    bar_color?: string | null;
  }[];
  days: { date: string; points: Record<string, number | null>; total: number }[];
  movements: {
    date: string; sellerId: string; sellerName: string; type: string;
    points: number; previous: number; total: number; appliedAt: string; appliedBy: string;
    invoices?: string[];
  }[];
  closures?: MonthClosureSummary[];
}
