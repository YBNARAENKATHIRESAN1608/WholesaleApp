import { QueryClient } from "@tanstack/react-query";

const MAX_RETRIES = 3;

/**
 * By default React Query pauses every request while the browser is offline: buttons stay on
 * "Saving…" and lists keep their old rows, with no message. "always" lets the request fail, so the
 * usual "Cannot reach the server" message shows.
 */
export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        networkMode: "always",
        // "always" would switch this off; lists must still reload when the internet is back.
        refetchOnReconnect: true,
        // Retrying is pointless while offline and would only delay the message.
        retry: (failures) => navigator.onLine && failures < MAX_RETRIES,
      },
      mutations: { networkMode: "always" },
    },
  });
}
