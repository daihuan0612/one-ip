import { t } from "@/i18n";
import { endpoint } from "@/lib/network";

export interface Registration {
  source: string;
  query: string;
  data: {
    ldhName?: string;
    name?: string;
    handle?: string;
    objectClassName?: string;
    country?: string;
    startAddress?: string;
    endAddress?: string;
    status?: string[];
    events?: { eventAction: string; eventDate: string }[];
    nameservers?: { ldhName?: string }[];
    entities?: {
      handle?: string;
      roles?: string[];
      vcardArray?: [string, unknown[][]];
    }[];
    notices?: { title?: string; description?: string[] }[];
  };
}
/** ipbot answers RDAP for domains only; IP and AS queries come back 502, so they never reach the network. */
function isIpOrAsNumber(query: string) {
  const raw = query.trim();
  return (
    /^AS\d+$/i.test(raw) ||
    /^\d{1,3}(\.\d{1,3}){3}$/.test(raw) ||
    raw.includes(":")
  );
}
export const lookupWhois = (query: string, signal: AbortSignal) => {
  if (isIpOrAsNumber(query))
    throw new Error(t("whois.ipAndAsnLookupsAreNotSupported"));
  return endpoint<Registration>(`/whois/lookup/${encodeURIComponent(query)}`, {
    signal,
  });
};
