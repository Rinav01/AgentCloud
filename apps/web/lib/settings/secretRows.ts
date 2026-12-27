import type { SecretRow } from "@/components/settings/SecretsTable";
import type { SecretItemMeta } from "@/lib/api/types";

type Environment = "Production" | "Preview" | "Development";

/** The part of a GET /deployments/{id}/secrets answer the secrets table shows. */
export interface SecretsResponse {
  keys?: string[];
  missing?: string[];
  items?: SecretItemMeta[];
  missing_details?: Array<{ key: string; description?: string; where_to_get?: string }>;
}

/** Table rows: keys the code needs but nobody set first, then the saved (masked) ones. */
export function buildSecretRows(secData: SecretsResponse | undefined): SecretRow[] {
  if (!secData) return [];
  const configuredKeys = secData.keys || [];
  const missingKeys = secData.missing || [];
  const itemsMap = new Map((secData.items || []).map((item) => [item.key, item]));
  const missingMap = new Map((secData.missing_details || []).map((item) => [item.key, item]));

  return [
    ...missingKeys
      .filter((m) => !configuredKeys.includes(m))
      .map((m) => {
        const detail = missingMap.get(m);
        return {
          key: m,
          value: "Not configured (your code needs this)",
          environments: ["Production"] as Environment[],
          revealed: true,
          description: detail?.description,
          where_to_get: detail?.where_to_get,
        };
      }),
    ...configuredKeys.map((k) => {
      const item = itemsMap.get(k);
      return {
        key: k,
        value: item?.masked_value || "••••••",
        environments: ["Production", "Preview"] as Environment[],
        revealed: false,
        unreadable: item?.unreadable ?? false,
        description: item?.description,
        where_to_get: item?.where_to_get,
      };
    }),
  ];
}

/** Whether a row is a key the code needs that has no value yet. */
export const isMissingRow = (row: SecretRow) => row.value.startsWith("Not configured");
