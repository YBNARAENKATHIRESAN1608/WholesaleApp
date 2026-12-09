import "@testing-library/jest-dom/vitest";
import { cleanup, configure } from "@testing-library/react";
import { afterEach } from "vitest";
import { setMatchMedia } from "./matchMedia";

/*
 * Shared Vitest setup (vite.config.ts test.setupFiles).
 * jsdom has no <dialog>.showModal/close and no matchMedia, so they are filled in here, and the
 * dialog polyfill also reproduces the browser's Esc behaviour (a cancelable "cancel" event, then close).
 */

type DialogProto = HTMLDialogElement & { __modal?: boolean; __opener?: Element | null };

if (typeof HTMLDialogElement !== "undefined" && !HTMLDialogElement.prototype.showModal) {
  HTMLDialogElement.prototype.showModal = function showModal(this: DialogProto) {
    this.__opener = document.activeElement;
    this.setAttribute("open", "");
    this.__modal = true;
  };
  HTMLDialogElement.prototype.show = function show(this: DialogProto) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close(this: DialogProto, returnValue?: string) {
    if (!this.hasAttribute("open")) return;
    this.removeAttribute("open");
    this.__modal = false;
    if (returnValue !== undefined) this.returnValue = returnValue;
    // Like a browser: focus goes back to whatever had it before showModal().
    if (this.__opener instanceof HTMLElement && this.__opener.isConnected) this.__opener.focus();
    this.__opener = null;
    this.dispatchEvent(new Event("close"));
  };
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    const modals = Array.from(document.querySelectorAll<DialogProto>("dialog[open]")).filter(
      (dialog) => dialog.__modal,
    );
    const top = modals[modals.length - 1];
    if (!top) return;
    const cancel = new Event("cancel", { cancelable: true });
    top.dispatchEvent(cancel);
    if (!cancel.defaultPrevented) top.close();
  });
}

// findBy* and waitFor wait for an exact state. Their default 1 s is shorter than the first render
// of a lazily transformed page takes when the whole suite runs in parallel, which made the first
// test of a file fail now and then (WR-10). Waiting longer for the same state keeps every test as
// strict, and stays under the test timeout in vite.config.ts.
configure({ asyncUtilTimeout: 3000 });

// Default viewport: wide (permanent sidebar).
setMatchMedia(false);

afterEach(() => {
  cleanup();
  setMatchMedia(false);
});
