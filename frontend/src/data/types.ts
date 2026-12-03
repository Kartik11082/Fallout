// The shape of the files the export task writes to s3://<site bucket>/data/.
// Column names are the dbt mart names, unchanged (slice-4-plan.md, decision S5).
// Rates are fractions from 0 to 1. Money is in thousands of dollars (HMDA's unit).

/** The funnel columns that dbt's macros/funnel.sql puts on every mart. */
export interface FunnelColumns {
  lar_records: number;
  applications: number; // action_taken 1-5 (D1)
  decided_applications: number; // 1-3
  originations: number; // 1
  approvals: number; // 1, 2
  denials: number; // 3
  approved_not_accepted: number;
  withdrawn: number;
  incomplete: number;
  purchased_loans: number; // 6: kept, but never counted as demand
  preapproval_requests_denied: number;
  preapproval_requests_approved_not_accepted: number;
  preapproval_applications: number;
  preapproval_decided_applications: number;
  preapproval_denials: number;
  originated_amount_000s: number | null;
  denial_rate: number | null; // denials / decided (D2)
  approval_rate: number | null; // approvals / decided (D3)
  origination_rate: number | null; // originations / applications (D3). Never "approval rate"
  preapproval_application_denial_rate: number | null;
}

export interface YearlyRow extends FunnelColumns {
  year: number;
}

export interface StateYearRow extends FunnelColumns {
  year: number;
  state_key: string; // 2-digit Census FIPS code, or "NA" for "no state reported"
  state_abbr: string | null;
  state_name: string;
}

export interface LoanMixRow extends FunnelColumns {
  year: number;
  loan_type_code: number;
  loan_type_label: string;
  is_government_backed: boolean;
  loan_purpose_code: number; // 1 home purchase, 2 home improvement, 3 refinancing
  loan_purpose_label: string;
}

export interface ErasRow {
  floor_year: number | null;
  floor_origination_rate: number | null;
  recovery_year: number | null;
  crisis_window_years_loaded: number;
}

/** Every mart file has this envelope. */
export interface MartFile<Row> {
  schema_version: number;
  table: string;
  years_loaded: number[];
  rows: Row[];
}

export type ProvenanceStatus = "verified" | "mismatch" | "pending" | "counted";

export interface ProvenanceRow {
  activity_year: number;
  source_url: string;
  file_variant: string | null;
  subset: string | null;
  sha256: string;
  bytes: number;
  last_modified: string | null;
  downloaded_at: string | null;
  published_record_count: number | null;
  published_count_source: string | null;
  loaded_record_count: number | null;
  verified: boolean;
  verified_at: string | null;
  counted_at: string | null;
  status: ProvenanceStatus;
}

export interface ProvenanceFile {
  schema_version: number;
  lar: ProvenanceRow[];
  panel: ProvenanceRow[];
}

export interface Meta {
  schema_version: number;
  generated_at: string;
  years_loaded: number[];
  files: Record<string, { bytes: number; sha256: string }>;
}

/** Everything the pages read, loaded once. */
export interface Dashboard {
  meta: Meta;
  yearly: YearlyRow[];
  stateYear: StateYearRow[];
  loanMix: LoanMixRow[];
  eras: ErasRow;
  provenance: ProvenanceFile;
}
