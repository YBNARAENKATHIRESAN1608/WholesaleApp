// Session storage for supabase-js (D-01, AUTH-06): everything lives in expo-secure-store, split into
// chunks because one value is limited to about 2 KB on some devices. The chunk count is written
// LAST, so a half-written session reads as "signed out" instead of as a corrupt token (T-03-68).
import * as SecureStore from "expo-secure-store";

const CHUNK_SIZE = 1500;
const OPTIONS = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

/** SecureStore keys may only hold letters, digits, ".", "-" and "_". */
function safe(key: string): string {
  return key.replace(/[^A-Za-z0-9._-]/g, "_");
}

async function readCount(base: string): Promise<number> {
  const raw = await SecureStore.getItemAsync(`${base}.n`, OPTIONS);
  const count = Number(raw ?? 0);
  return Number.isInteger(count) && count > 0 ? count : 0;
}

export const chunkedSecureStorage = {
  async getItem(key: string): Promise<string | null> {
    const base = safe(key);
    const count = await readCount(base);
    if (!count) return null;
    const parts = await Promise.all(
      Array.from({ length: count }, (_, i) => SecureStore.getItemAsync(`${base}.${i}`, OPTIONS)),
    );
    // Any missing chunk means the write was interrupted: treat the whole session as absent.
    return parts.some((part) => part === null) ? null : parts.join("");
  },

  async setItem(key: string, value: string): Promise<void> {
    const base = safe(key);
    const previous = await readCount(base);
    // The "u" flag keeps emoji (surrogate pairs) whole inside one chunk.
    const parts = value.match(new RegExp(`.{1,${CHUNK_SIZE}}`, "gsu")) ?? [""];
    for (let i = 0; i < parts.length; i++) {
      await SecureStore.setItemAsync(`${base}.${i}`, parts[i], OPTIONS);
    }
    await SecureStore.setItemAsync(`${base}.n`, String(parts.length), OPTIONS); // count last
    for (let i = parts.length; i < previous; i++) {
      await SecureStore.deleteItemAsync(`${base}.${i}`, OPTIONS);
    }
  },

  async removeItem(key: string): Promise<void> {
    const base = safe(key);
    const count = await readCount(base);
    // Count first: from here on the session reads as absent even if a chunk delete fails.
    await SecureStore.deleteItemAsync(`${base}.n`, OPTIONS);
    await Promise.all(
      Array.from({ length: count }, (_, i) => SecureStore.deleteItemAsync(`${base}.${i}`, OPTIONS)),
    );
  },
};
