// A small, made-up dashboard for the view model's tests: three years, the country and
// a few states. The numbers are chosen so that every expected text can be worked out by hand.
import type { Dashboard, FunnelColumns, StateYearRow, YearlyRow } from "../data/types";

export const florida = "12";
export const northDakota = "38";
export const ohio = "39";
export const dc = "11";
export const puertoRico = "72";

interface Funnel {
  applications: number;
  decided: number;
  denials: number;
  originations: number;
  dollars: number; // Real Dollars, in thousands
}

// The view model reads only these columns of a mart row
const funnel = ({ applications, decided, denials, originations, dollars }: Funnel) =>
  ({
    applications,
    decided_applications: decided,
    denials,
    denial_rate: denials / decided,
    originations,
    originated_amount_real_000s: dollars,
  }) as FunnelColumns;

const country = (year: number, values: Funnel): YearlyRow => ({ year, ...funnel(values) });

const state = (year: number, key: string, name: string, values: Funnel): StateYearRow => ({
  year,
  state_key: key,
  state_abbr: null,
  state_name: name,
  ...funnel(values),
});

export const testData = (): Dashboard =>
  ({
    meta: { schema_version: 1, generated_at: "2026-12-09T00:00:00Z", years_loaded: [2007, 2008, 2009], files: {} },
    yearly: [
      country(2007, { applications: 21_400_000, decided: 1000, denials: 324, originations: 10_400_000, dollars: 2_440_000_000 }),
      country(2008, { applications: 10_100_000, decided: 1000, denials: 300, originations: 6_000_000, dollars: 1_440_000_000 }),
      country(2009, { applications: 12_056_034, decided: 1000, denials: 206, originations: 7_300_000, dollars: 1_924_816_887 }),
    ],
    stateYear: [
      state(2007, florida, "Florida", { applications: 1_677_000, decided: 100, denials: 36, originations: 736_000, dollars: 185_000_000 }),
      state(2008, florida, "Florida", { applications: 600_000, decided: 100, denials: 40, originations: 300_000, dollars: 50_000_000 }),
      state(2009, florida, "Florida", { applications: 872_000, decided: 100, denials: 25, originations: 493_000, dollars: 120_300_000 }),
      state(2007, northDakota, "North Dakota", { applications: 10_000, decided: 1000, denials: 200, originations: 5000, dollars: 1_000_000 }),
      state(2008, northDakota, "North Dakota", { applications: 9000, decided: 1000, denials: 250, originations: 4000, dollars: 1_100_000 }),
      state(2009, northDakota, "North Dakota", { applications: 10_040, decided: 1000, denials: 204, originations: 6000, dollars: 1_550_000 }),
      // Ohio's lending falls 3%, D.C.'s barely changes
      state(2007, ohio, "Ohio", { applications: 100_000, decided: 100, denials: 20, originations: 50_000, dollars: 100_000_000 }),
      state(2008, ohio, "Ohio", { applications: 80_000, decided: 100, denials: 25, originations: 40_000, dollars: 90_000_000 }),
      state(2009, ohio, "Ohio", { applications: 90_000, decided: 100, denials: 22, originations: 45_000, dollars: 97_000_000 }),
      state(2007, dc, "District of Columbia", { applications: 20_000, decided: 100, denials: 20, originations: 10_000, dollars: 10_000_000 }),
      state(2008, dc, "District of Columbia", { applications: 15_000, decided: 100, denials: 20, originations: 8000, dollars: 9_000_000 }),
      state(2009, dc, "District of Columbia", { applications: 18_000, decided: 100, denials: 15, originations: 9000, dollars: 10_020_000 }),
      // Neither a state nor D.C.: never on the map or in the ranking
      state(2007, puertoRico, "Puerto Rico", { applications: 1000, decided: 100, denials: 90, originations: 100, dollars: 1_000_000 }),
      state(2008, puertoRico, "Puerto Rico", { applications: 1000, decided: 100, denials: 50, originations: 100, dollars: 500_000 }),
      state(2009, puertoRico, "Puerto Rico", { applications: 100, decided: 100, denials: 10, originations: 10, dollars: 100_000 }),
      state(2007, "NA", "Unknown", { applications: 1000, decided: 100, denials: 90, originations: 100, dollars: 100_000 }),
      state(2009, "NA", "Unknown", { applications: 9000, decided: 100, denials: 10, originations: 900, dollars: 9_000_000 }),
    ],
    loanMix: [],
    applicantProfile: [],
  }) as unknown as Dashboard;
