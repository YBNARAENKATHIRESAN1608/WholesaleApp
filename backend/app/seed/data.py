"""Demo data transcribed from prototype v5 (``init()`` in WholesaleApp_Prototype_v5.html).

Prices are ex-GST. Every money value is a ``Decimal`` built from a string.
"""

from __future__ import annotations

from decimal import Decimal

# (slug, name, icon, children) in display order; children are (slug, name).
CATEGORIES = [
    {
        "slug": "beverages",
        "name": "Beverages",
        "icon": "🍵",
        "sort_order": 1,
        "children": [("tea", "Tea"), ("coffee", "Coffee"), ("juices", "Juices")],
    },
    {
        "slug": "staples",
        "name": "Staples",
        "icon": "🌾",
        "sort_order": 2,
        "children": [
            ("rice-grains", "Rice & Grains"),
            ("flour", "Flour"),
            ("oils-pulses", "Oils & Pulses"),
        ],
    },
    {
        "slug": "snacks",
        "name": "Snacks",
        "icon": "🍪",
        "sort_order": 3,
        "children": [("biscuits", "Biscuits"), ("namkeen", "Namkeen")],
    },
]

DEMO_STOCK = 500


def _product(sku, name, unit, sub, icon, price, mrp, gst, moq, pack, hsn):
    return {
        "sku": sku,
        "name": name,
        "unit": unit,
        "category_slug": sub,
        "icon": icon,
        "price": Decimal(price),
        "mrp": Decimal(mrp),
        "gst_rate": Decimal(gst),
        "moq": moq,
        "qty_step": moq,  # the prototype sells in whole packs: step equals the minimum
        "pack_size": pack,
        "hsn_code": hsn,
        "stock_qty": DEMO_STOCK,
    }


PRODUCTS = [
    _product("TEA-250", "Premium Tea", "250 g", "tea", "🍵", "100.00", "125.00", "5", 12, "Carton of 12", "0902"),
    _product("TEA-GRN", "Green Tea", "100 g", "tea", "🌿", "85.00", "105.00", "5", 12, "Carton of 12", "0902"),
    _product("TEA-MSL", "Masala Tea", "250 g", "tea", "🫖", "110.00", "135.00", "5", 12, "Carton of 12", "0902"),
    _product("COF-INS", "Instant Coffee", "100 g", "coffee", "☕", "180.00", "225.00", "18", 6, "Carton of 6", "2101"),
    _product("COF-FLT", "Filter Coffee", "500 g", "coffee", "🫘", "320.00", "390.00", "5", 6, "Carton of 6", "0901"),
    _product("JUC-MNG", "Mango Juice", "1 L", "juices", "🥭", "72.00", "90.00", "12", 12, "Carton of 12", "2009"),
    _product("JUC-ORG", "Orange Juice", "1 L", "juices", "🧃", "68.00", "85.00", "12", 12, "Carton of 12", "2009"),
    _product("RIC-BAS", "Basmati Rice", "1 kg", "rice-grains", "🍚", "95.00", "120.00", "5", 12, "Carton of 12", "1006"),
    _product("RIC-SNA", "Sona Masoori Rice", "5 kg", "rice-grains", "🌾", "310.00", "365.00", "5", 4, "Pack of 4 bags", "1006"),
    _product("FLR-ATA", "Wheat Atta", "5 kg", "flour", "🍞", "225.00", "260.00", "5", 4, "Pack of 4 bags", "1101"),
    _product("OIL-SUN", "Sunflower Oil", "1 L", "oils-pulses", "🛢️", "135.00", "160.00", "5", 12, "Carton of 12", "1512"),
    _product("PUL-TOO", "Toor Dal", "1 kg", "oils-pulses", "🫘", "130.00", "155.00", "5", 10, "Case of 10", "0713"),
    _product("BIS-GLU", "Glucose Biscuits", "200 g", "biscuits", "🍪", "18.00", "22.00", "18", 24, "Case of 24", "1905"),
    _product("BIS-CRM", "Cream Biscuits", "150 g", "biscuits", "🍪", "25.00", "30.00", "18", 24, "Case of 24", "1905"),
    _product("NAM-MIX", "Mixture", "400 g", "namkeen", "🥜", "70.00", "85.00", "12", 12, "Carton of 12", "2106"),
    _product("NAM-BHU", "Bhujia", "400 g", "namkeen", "🥜", "75.00", "90.00", "12", 12, "Carton of 12", "2106"),
]

# Credit stays OFF (project decision) even though the prototype showed it on.
DEMO_MEMBER = {
    "username": "ramesh",
    "role": "member",
    "business_name": "Ramesh Traders",
    "contact_name": "Ramesh Kumar",
    "phone": "98400 00001",
    "gstin": "33ABCDE1234F1Z5",
    "address": "12 Market Road, Sample City - 600001",
    "state": "Tamil Nadu",
    "state_code": "33",
    "credit_allowed": False,
    "must_change_password": True,
}

ADMIN_USER = {
    "username": "admin",
    "role": "admin",
    "business_name": "Owner",
    "must_change_password": True,
}

# Defaults still pending confirmation by the mentor, kept as settings so they can flip.
BUSINESS_DEFAULTS = {
    "legal_name": "Demo Wholesale (set real details in admin settings)",
    "state": "Tamil Nadu",
    "state_code": "33",
    "invoice_prefix": "INV",
    "prices_include_gst": False,
    "credit_enabled_by_default": False,
    "stock_reserve_at": "placement",
    "delivery_charge": Decimal("0.00"),
}
