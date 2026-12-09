"use client";

import { useActionQuery } from "@zapaction/query";
import { holdingsKeys } from "@/lib/zapaction/keys";
import { getPortfolioSnapshot } from "../_actions/holdings-actions";

export function usePortfolioSnapshot() {
  return useActionQuery(getPortfolioSnapshot, {
    input: undefined,
    queryKey: holdingsKeys.snapshot(),
    readPolicy: "read-only",
    staleTime: 30_000,
  });
}
