"""The member's payment page: one small self-contained HTML page (D-01, UI-SPEC Surface C).

It is opened by the app in an in-app browser, loads Razorpay Standard Checkout and nothing else from
outside, and carries public values only: the public key id, the amount, the ids and the paths. It
never holds the key secret, the webhook secret, a Supabase token or the token hash. Every server
value is escaped for HTML text or travels in the JSON data block with ``<``, ``>`` and ``&``
escaped. Scripts run only with the per-response nonce (plus Razorpay's own host), so injected
markup cannot execute.
"""

from __future__ import annotations

import html
import json

from app.services.payments import PageContext

RAZORPAY_CHECKOUT_JS = "https://checkout.razorpay.com/v1/checkout.js"
RAZORPAY_CSP_HOSTS = ("https://checkout.razorpay.com", "https://api.razorpay.com")

STATE_HTTP_STATUS = {"ready": 200, "expired": 410, "not_payable": 409, "not_configured": 503}

DEFAULT_RETURN_URL = "wholesale://payment-result"
FOOTER_TEXT = "Payments are handled by Razorpay. The shop never sees your card details."
BACK_TEXT = "Return to the app"
NOSCRIPT_TEXT = "Payment needs JavaScript. Turn it on in your browser, or call the shop."

# (heading, body) of each page that is decided on the server.
_STATIC_COPY = {
    "expired": (
        "This payment link has expired",
        "Go back to the app and tap Pay again.",
    ),
    "not_payable": (
        "This order cannot be paid",
        "It may have been cancelled or already paid. Check My orders in the app.",
    ),
    "not_configured": (
        "Online payment is not set up yet",
        "Please call the shop to pay.",
    ),
}


def content_security_policy(nonce: str) -> str:
    """Scripts: this page's nonce and Razorpay only. Inline styles are allowed because checkout.js
    styles its own overlay."""
    checkout, api = RAZORPAY_CSP_HOSTS
    return "; ".join(
        (
            "default-src 'none'",
            f"script-src 'nonce-{nonce}' {checkout}",
            "style-src 'unsafe-inline'",
            "img-src 'self' data:",
            f"connect-src 'self' {api} {checkout}",
            f"frame-src {api} {checkout}",
            "base-uri 'none'",
            "form-action 'none'",
            "frame-ancestors 'none'",
        )
    )


def deep_link(return_url: str, order_id: str, result: str) -> str:
    """The app link the page returns to: ``wholesale://payment-result?order=...&result=...``."""
    base = return_url or DEFAULT_RETURN_URL
    separator = "&" if "?" in base else "?"
    query = f"result={result}" if not order_id else f"order={order_id}&result={result}"
    return f"{base}{separator}{query}"


def _json_block(data: dict) -> str:
    """JSON for a ``<script type="application/json">`` block that cannot close its own tag."""
    text = json.dumps(data, ensure_ascii=True, separators=(",", ":"))
    return text.replace("<", "\\u003c").replace(">", "\\u003e").replace("&", "\\u0026")


_LOCK_SVG = (
    '<svg class="icon" aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" '
    'stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">'
    '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>'
)
_CHECK_SVG = (
    '<svg class="check" aria-hidden="true" width="48" height="48" viewBox="0 0 24 24" fill="none" '
    'stroke="#15803d" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">'
    '<circle cx="12" cy="12" r="10"/><path d="m8 12 3 3 5-6"/></svg>'
)

_CSS = """
*{box-sizing:border-box}
[hidden]{display:none!important}
html{color-scheme:light}
body{margin:0;background:#fbf5ef;color:#1f1b16;font:400 16px/1.5 system-ui,-apple-system,\
"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;-webkit-text-size-adjust:100%}
main{max-width:480px;margin:0 auto;padding:24px 16px 32px}
.biz{font-size:20px;font-weight:700;line-height:1.3;margin:0 0 16px;overflow-wrap:anywhere}
.card{background:#fff;border-radius:24px;padding:24px;box-shadow:0 1px 3px rgba(31,27,22,.12)}
.small{font-size:14px;line-height:1.4;color:#5f544a;margin:0}
.total{font-size:28px;font-weight:700;line-height:1.2;margin:4px 0 8px}
.body{margin:0 0 16px}
h2{font-size:20px;font-weight:700;line-height:1.3;margin:0 0 8px}
h2:focus,.body:focus{outline:none}
.state{margin-top:16px}
.btn{display:flex;align-items:center;justify-content:center;width:100%;min-height:52px;border:0;\
border-radius:16px;background:#c2410c;color:#fff;font-family:inherit;font-size:16px;font-weight:700;\
line-height:1.2;padding:12px 16px;cursor:pointer}
.btn[disabled]{opacity:.55;cursor:not-allowed}
.btn:focus-visible,a:focus-visible{outline:3px solid #c2410c;outline-offset:3px}
.foot{display:flex;gap:8px;align-items:flex-start;margin:16px 0 0}
.icon{flex:none;margin-top:3px}
.back{display:flex;align-items:center;justify-content:center;min-height:48px;margin-top:8px;\
color:#9a3412;font-weight:700;text-decoration:underline}
.spinner{display:inline-block;width:24px;height:24px;margin-bottom:8px;border:3px solid #e7d9cc;\
border-top-color:#c2410c;border-radius:50%;animation:spin 1s linear infinite}
.check{display:block;margin-bottom:8px}
@keyframes spin{to{transform:rotate(360deg)}}
@media (prefers-reduced-motion:reduce){.spinner{animation:none;border:0;width:auto;height:auto}\
.spinner::after{content:"\\2026";font-size:24px;font-weight:700;color:#c2410c}}
noscript p{background:#fff;border-radius:16px;padding:16px;margin:16px 0 0;font-weight:700}
"""

# The page's own script. It reads its data from the JSON block, opens Razorpay once, and moves
# through the states of the Surface C table. The copy of each state is in the HTML, not here.
_SCRIPT = """
(function () {
  var data = JSON.parse(document.getElementById("pay-data").textContent);
  var states = document.querySelectorAll("[data-state]");
  var back = document.getElementById("back");
  var rzp = null;
  var finished = false;

  function link(result) {
    var base = data.return_url || "wholesale://payment-result";
    var sep = base.indexOf("?") === -1 ? "?" : "&";
    return base + sep + "order=" + encodeURIComponent(data.order_id) + "&result=" + result;
  }
  function show(name, result) {
    for (var i = 0; i < states.length; i++) {
      var on = states[i].getAttribute("data-state") === name;
      states[i].hidden = !on;
      if (on) {
        var target = states[i].querySelector("[data-focus]");
        if (target) { target.focus(); }
      }
    }
    back.setAttribute("href", link(result || "dismissed"));
  }
  function open() {
    if (finished) { return; }
    try {
      rzp.open();
      show("ready", "dismissed");
    } catch (e) {
      show("scriptfail", "dismissed");
    }
  }
  function confirm(response) {
    finished = true;
    show("confirming", "failed");
    var body = JSON.stringify({
      razorpay_payment_id: response.razorpay_payment_id,
      razorpay_order_id: response.razorpay_order_id,
      razorpay_signature: response.razorpay_signature
    });
    fetch(data.confirm_path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: body
    }).then(function (res) {
      return res.json().then(function (json) { return { ok: res.ok, json: json }; });
    }).then(function (out) {
      var result = out.json && out.json.result;
      if (out.ok && (result === "paid" || result === "already_paid")) {
        show("done", "success");
        setTimeout(function () { window.location.href = link("success"); }, 1000);
      } else {
        show("unconfirmed", "failed");
      }
    }).catch(function () { show("unconfirmed", "failed"); });
  }

  var buttons = document.querySelectorAll("[data-action]");
  for (var i = 0; i < buttons.length; i++) {
    buttons[i].addEventListener("click", function (event) {
      if (event.currentTarget.getAttribute("data-action") === "reload") {
        window.location.reload();
      } else {
        open();
      }
    });
  }

  if (typeof window.Razorpay !== "function") {
    show("scriptfail", "dismissed");
    return;
  }
  show("opening", "dismissed");
  rzp = new window.Razorpay({
    key: data.key,
    amount: data.amount,
    currency: data.currency,
    name: data.name,
    description: "Order " + data.order_no,
    order_id: data.razorpay_order_id,
    timeout: data.timeout,
    retry: { enabled: true },
    theme: { color: "#c2410c" },
    modal: { ondismiss: function () { if (!finished) { show("dismissed", "dismissed"); } } },
    handler: confirm
  });
  rzp.on("payment.failed", function () { if (!finished) { show("failed", "failed"); } });
  open();
})();
"""


def _page(title: str, body: str, scripts: str) -> str:
    return (
        '<!doctype html>\n<html lang="en-IN">\n<head>\n<meta charset="utf-8">\n'
        '<meta name="viewport" content="width=device-width, initial-scale=1">\n'
        '<meta name="color-scheme" content="light">\n'
        '<meta name="referrer" content="no-referrer">\n'
        f"<title>{html.escape(title)}</title>\n<style>{_CSS}</style>\n</head>\n<body>\n"
        f"{body}\n{scripts}\n</body>\n</html>\n"
    )


def _static_page(ctx: PageContext, nonce: str) -> str:
    heading, text = _STATIC_COPY[ctx.state]
    href = html.escape(deep_link(ctx.return_url, ctx.order_id, "dismissed"), quote=True)
    body = (
        f'<main>\n<p class="biz">{html.escape(ctx.business_name)}</p>\n'
        '<div class="card" aria-live="polite">\n'
        f'<h2 id="state-heading" tabindex="-1">{html.escape(heading)}</h2>\n'
        f'<p class="body">{html.escape(text)}</p>\n'
        f'<a class="back" href="{href}">{BACK_TEXT}</a>\n</div>\n</main>'
    )
    scripts = (
        f'<script nonce="{nonce}">'
        'document.getElementById("state-heading").focus();</script>'
    )
    return _page(heading, body, scripts)


def _section(
    key: str,
    *,
    body: str,
    heading: str | None = None,
    button: tuple[str, str, bool] | None = None,
    visual: str = "",
) -> str:
    """One client state. The element that takes focus is the heading, or the body when there is
    no heading."""
    parts = [f'<section class="state" data-state="{key}" hidden>', visual]
    if heading:
        parts.append(f'<h2 tabindex="-1" data-focus>{html.escape(heading)}</h2>')
        parts.append(f'<p class="body">{html.escape(body)}</p>')
    else:
        parts.append(f'<p class="body" tabindex="-1" data-focus>{html.escape(body)}</p>')
    if button is not None:
        action, label, disabled = button
        attributes = " disabled" if disabled else ""
        parts.append(
            f'<button type="button" class="btn" data-action="{action}"{attributes}>'
            f"{html.escape(label)}</button>"
        )
    parts.append("</section>")
    return "\n".join(part for part in parts if part)


def _ready_page(ctx: PageContext, nonce: str) -> str:
    pay_label = f"Pay {ctx.total_display} now"
    spinner = '<span class="spinner" aria-hidden="true"></span>'
    sections = "\n".join(
        (
            _section(
                "opening",
                body="Opening secure payment…",
                button=("pay", pay_label, True),
                visual=spinner,
            ),
            _section(
                "ready",
                body="Finish the payment in the window. If it closed, tap the button.",
                button=("pay", pay_label, False),
            ),
            _section(
                "dismissed",
                heading="Payment not completed",
                body="No money was taken. Your order is still waiting.",
                button=("pay", pay_label, False),
            ),
            _section(
                "failed",
                heading="The payment did not go through",
                body=(
                    "If money left your account, your bank will return it, usually in 5 to 7 "
                    "working days."
                ),
                button=("pay", "Try payment again", False),
            ),
            _section("confirming", body="Confirming your payment…", visual=spinner),
            _section(
                "done",
                heading="Payment received",
                body="Taking you back to the app…",
                visual=_CHECK_SVG,
            ),
            _section(
                "unconfirmed",
                heading="We could not confirm your payment yet",
                body=(
                    "Do not pay again. Go back to the app. If the money was taken, your order "
                    "will update on its own."
                ),
            ),
            _section(
                "scriptfail",
                heading="We could not load the payment window",
                body="Check your internet connection.",
                button=("reload", "Reload payment page", False),
            ),
        )
    )
    data = {
        "key": ctx.key_id,
        "amount": ctx.amount_paise,
        "currency": ctx.currency,
        "name": ctx.business_name,
        "order_no": ctx.order_no,
        "order_id": ctx.order_id,
        "razorpay_order_id": ctx.razorpay_order_id,
        "timeout": ctx.timeout_seconds,
        "confirm_path": ctx.confirm_path,
        "return_url": ctx.return_url,
    }
    first_link = html.escape(deep_link(ctx.return_url, ctx.order_id, "dismissed"), quote=True)
    body = (
        f'<main>\n<p class="biz">{html.escape(ctx.business_name)}</p>\n'
        '<div class="card">\n'
        f'<p class="small">Order {html.escape(ctx.order_no)}</p>\n'
        f'<p class="total">{html.escape(ctx.total_display)}</p>\n'
        '<p class="body">Pay with UPI, cards or net banking.</p>\n'
        f'<div aria-live="polite">\n{sections}\n</div>\n</div>\n'
        f'<p class="small foot">{_LOCK_SVG}<span>{html.escape(FOOTER_TEXT)}</span></p>\n'
        f'<a id="back" class="back" href="{first_link}">{BACK_TEXT}</a>\n'
        f"<noscript><p>{html.escape(NOSCRIPT_TEXT)}</p></noscript>\n</main>"
    )
    scripts = (
        f'<script type="application/json" id="pay-data">{_json_block(data)}</script>\n'
        f'<script src="{RAZORPAY_CHECKOUT_JS}" nonce="{nonce}"></script>\n'
        f'<script nonce="{nonce}">{_SCRIPT}</script>'
    )
    return _page(f"Pay for order {ctx.order_no}", body, scripts)


def render_checkout_page(ctx: PageContext, nonce: str) -> str:
    """The whole page for ``ctx``. ``nonce`` must equal the one in the CSP header."""
    if ctx.state == "ready":
        return _ready_page(ctx, nonce)
    return _static_page(ctx, nonce)
