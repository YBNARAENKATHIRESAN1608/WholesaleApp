"""Every audit action code the backend writes, and the entity types they act on (ADM-03, D-19).

This file is the single source: ``audit.record`` refuses a code that is not listed here, the
audit-log filters list these codes, and a source-walking test fails when code writes one that
is missing. One code per line so the admin panel's label test can read them from this file.
"""

from __future__ import annotations

AUDIT_ACTIONS: frozenset[str] = frozenset(
    {
        # Phase 2 and 3
        "account_request.approve",
        "account_request.reject",
        "account_request.submit",
        "account_request.token_reissued",
        "category.create",
        "category.update",
        "member.activate",
        "member.create",
        "member.deactivate",
        "member.gstin_fix",
        "member.reset_password",
        "member.update",
        "order.cancel",
        "order.place",
        "order.status",
        "product.create",
        "product.image_add",
        "product.image_remove",
        "product.image_reorder",
        "product.import",
        "product.import_create",
        "product.import_update",
        "product.update",
        "settings.update",
        "stock.adjust",
        # Phase 4
        "payment.paid",
        "payment.late",
        "payment.duplicate",
        "payment.failed",
        "payment.amount_mismatch",
        "payment.mark_paid",
        "payment.mark_refunded",
        "payment.refunded",
        "payment.refund_partial",
        "invoice.issue",
        "invoice.seller_filled",
        "order.expire",
        "member.credit_on",
        "member.credit_off",
        "banner.create",
        "banner.update",
        "banner.image",
        "banner.show",
        "banner.hide",
        "banner.delete",
        "featured.create",
        "featured.update",
        "featured.show",
        "featured.hide",
        "featured.delete",
    }
)

AUDIT_ENTITY_TYPES: tuple[str, ...] = (
    "order",
    "payment",
    "invoice",
    "product",
    "category",
    "profile",
    "account_request",
    "banner",
    "featured_product",
    "business_settings",
)
