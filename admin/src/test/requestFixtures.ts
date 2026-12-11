import type { AccountRequestOut, AccountRequestRow } from "../pages/requests/api";

/** Shared account-request fixtures for the admin Requests tests. */
export function requestRow(overrides: Partial<AccountRequestRow> = {}): AccountRequestRow {
  return {
    id: "r1",
    business_name: "Sita Stores",
    contact_name: "Sita Devi",
    phone: "+91 98765 43210",
    email: "sita@example.com",
    username: "sita",
    status: "pending",
    requested_at: "2026-12-09T11:00:00Z",
    decided_at: null,
    ...overrides,
  };
}

export function requestOut(overrides: Partial<AccountRequestOut> = {}): AccountRequestOut {
  return {
    ...requestRow(),
    gstin: "33ABCDE1234F1Z7",
    address: "4 Temple Street\nMadurai 625001",
    state: "Tamil Nadu",
    state_code: "33",
    reject_reason: null,
    decided_by_username: null,
    possible_duplicates: [],
    privacy_accepted_at: "2026-12-09T11:00:00Z",
    privacy_notice_version: "2026-12-10",
    ...overrides,
  };
}
