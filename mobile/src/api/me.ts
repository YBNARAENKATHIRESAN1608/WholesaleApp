// The signed-in member's own record (GET /me). Checkout reads `credit_allowed` from here, fresh on every
// visit, to decide whether to show "Pay later on credit". The server stays the authority: a stale or
// modified app that asks for credit anyway gets 403 credit_not_allowed (T-04-120, T-04-122).
import { useQuery } from "@tanstack/react-query";

import { apiJson } from "../lib/api";

/** The fields of `GET /me` this part of the app reads. */
export interface MeOut {
  id: string;
  username: string;
  role: string;
  business_name: string | null;
  address: string | null;
  /** True when the owner lets this member place orders on credit. Missing is treated as false. */
  credit_allowed: boolean;
}

export const meKey = ["me"] as const;

export function useMe() {
  return useQuery({
    queryKey: meKey,
    queryFn: () => apiJson<MeOut>("/me"),
    // Asked again on each Checkout visit so a credit switch made by the owner shows up.
    staleTime: 0,
  });
}
