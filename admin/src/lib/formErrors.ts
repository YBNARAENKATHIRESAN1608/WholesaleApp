import type { FieldValues, Path, UseFormRegisterReturn, UseFormSetError } from "react-hook-form";
import { ApiError } from "./api";
import { MESSAGES } from "../auth/AuthProvider";

interface ServerFieldError {
  loc: unknown[];
  msg: string;
}

function readDetail(error: ApiError): ServerFieldError[] {
  const body = error.body as { detail?: unknown } | null | undefined;
  const detail = body?.detail;
  if (!Array.isArray(detail)) return [];
  return detail.filter(
    (item): item is ServerFieldError =>
      typeof item === "object" &&
      item !== null &&
      Array.isArray((item as ServerFieldError).loc) &&
      typeof (item as ServerFieldError).msg === "string",
  );
}

/** Pydantic prefixes messages from our own validators with "Value error, ". */
function plain(message: string): string {
  return message.replace(/^Value error, /, "");
}

/**
 * Put a 422 `detail[].loc` / `msg` from the API onto the matching form field.
 * Returns true when at least one error landed on a field, false when nothing matched
 * (the caller then shows a general message). The first matched field gets focus.
 */
export function applyServerErrors<T extends FieldValues>(
  error: unknown,
  setError: UseFormSetError<T>,
  fieldNames: readonly Path<T>[],
): boolean {
  if (!(error instanceof ApiError) || error.status !== 422) return false;
  let matched = false;
  for (const item of readDetail(error)) {
    const last = item.loc[item.loc.length - 1];
    const name = fieldNames.find((candidate) => candidate === last);
    if (name === undefined) continue;
    setError(name, { type: "server", message: plain(item.msg) }, { shouldFocus: !matched });
    matched = true;
  }
  return matched;
}

export const AUTH_DOWN =
  "The sign-in service is not responding. Nothing was changed. Try again in a minute.";
export const SAVE_FAILED = "We could not save your changes. Nothing was changed. Try again in a moment.";

/** The UI-SPEC wording for a failed save that has no field of its own. */
export function genericMessage(error: unknown): string {
  if (!(error instanceof ApiError)) return SAVE_FAILED;
  if (error.code === "network_error") return MESSAGES.network;
  if (error.status === 401) return MESSAGES.sessionEnded;
  if (error.status === 429) return "You are doing that too fast. Wait a minute and try again.";
  if (error.status === 502) return AUTH_DOWN;
  if (error.status >= 500) return MESSAGES.server;
  return SAVE_FAILED;
}

/** Wrap a field registration so what the admin types is upper-cased as they type (GSTIN, prefixes). */
export function uppercased(registration: UseFormRegisterReturn): UseFormRegisterReturn {
  return {
    ...registration,
    onChange: (event) => {
      const input = event.target as HTMLInputElement;
      const { selectionStart, selectionEnd } = input;
      input.value = input.value.toUpperCase();
      // Setting the value moves the caret to the end; put it back so mid-text edits work.
      if (selectionStart !== null && selectionEnd !== null) {
        input.setSelectionRange(selectionStart, selectionEnd);
      }
      return registration.onChange(event);
    },
  };
}
