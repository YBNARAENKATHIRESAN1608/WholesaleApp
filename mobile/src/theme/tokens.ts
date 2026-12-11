// Design tokens for the member app (D-22, UI-SPEC "Surface A").
// Brand colours are for non-text use; anything with small text uses the accessible shades.

export const colors = {
  // Surfaces
  cream: "#fbf5ef",
  card: "#ffffff",
  peach: "#fff0e6",
  peachGradient: ["#fff4ea", "#ffe3cf"] as const,
  hairline: "#e8ebf0",
  summaryCard: "#f7f9fb",
  skeleton: "#e8ebf0",
  // Accent (primary buttons, links, active tab, focus)
  accent: "#c2410c",
  accentPressed: "#9a3412",
  accentTint: "#fff0e6",
  // Brand (non-text only)
  brand: "#f26a1b",
  headerGradient: ["#ff9a3c", "#f26a1b", "#e2491a"] as const,
  headerGradientLocations: [0, 0.12, 0.6] as const,
  // Cart green
  cartGreen: "#117a55",
  cartGreenTint: "#e3f6ee",
  // Destructive
  destructive: "#b91c1c",
  destructiveTint: "#fdecec",
  // Text
  ink: "#232a31",
  muted: "#5f6b76",
  placeholder: "#6b7480",
  white: "#ffffff",
  // Field border (non-text only: 3.75:1 on white)
  fieldBorder: "#7b8591",
  toast: "#142033",
  scrim: "rgba(35,42,49,0.5)",
  // Callout accents
  infoBackground: "#f5f6f8",
  infoIcon: "#0369a1",
  successBackground: "#e7f6ec",
  successText: "#166534",
  warningBackground: "#fff5de",
  warningText: "#92400e",
} as const;

export const space = { xs: 4, sm: 8, md: 16, lg: 24, xl: 32, xxl: 48, xxxl: 64 } as const;

export const radius = { sm: 12, md: 16, lg: 24, xl: 32, pill: 999 } as const;

/** Four sizes (14, 16, 20, 28) and two weights (400, 700). Nothing is smaller than 14. */
export const type = {
  small: { fontSize: 14, fontWeight: "400", lineHeight: 20 },
  label: { fontSize: 14, fontWeight: "700", lineHeight: 20 },
  body: { fontSize: 16, fontWeight: "400", lineHeight: 24 },
  bodyStrong: { fontSize: 16, fontWeight: "700", lineHeight: 24 },
  heading: { fontSize: 20, fontWeight: "700", lineHeight: 24 },
  display: { fontSize: 28, fontWeight: "700", lineHeight: 34 },
} as const;

export type TypeRole = keyof typeof type;

/** Card shadow: #50280a at 0.12, radius 12, y offset 6, elevation 3. */
export const shadow = {
  card: {
    shadowColor: "#50280a",
    shadowOpacity: 0.12,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 3,
  },
} as const;

/** Status chip text and background pairs (UI-SPEC Color table). Always shown with an icon and text. */
export const chip = {
  placed: { text: "#1d4ed8", background: "#e9efff" },
  confirmed: { text: "#0369a1", background: "#e0f2fe" },
  packed: { text: "#92400e", background: "#fff5de" },
  dispatched: { text: "#7e22ce", background: "#f3e8ff" },
  delivered: { text: "#166534", background: "#e7f6ec" },
  cancelled: { text: "#b91c1c", background: "#fdecec" },
  paymentPending: { text: "#92400e", background: "#fff5de" },
  neutral: { text: "#232a31", background: "#f3f4f6" },
} as const;

export const tokens = { colors, space, radius, type, shadow, chip } as const;
