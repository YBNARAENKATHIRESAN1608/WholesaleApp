// In-house inline SVG set (no icon package: the npm list is closed). 24x24 viewBox, 1.75 stroke,
// currentColor, rendered at 20px by the .icon class, always hidden from assistive technology.
const PATHS = {
  menu: ["M3 6h18", "M3 12h18", "M3 18h18"],
  close: ["M6 6l12 12", "M18 6L6 18"],
  check: ["M5 12.5l4.5 4.5L19 7.5"],
  circle: ["M12 4a8 8 0 1 0 0 16a8 8 0 1 0 0-16z"],
  alert: ["M12 4a8 8 0 1 0 0 16a8 8 0 1 0 0-16z", "M12 8v5", "M12 16.5v.01"],
  info: ["M12 4a8 8 0 1 0 0 16a8 8 0 1 0 0-16z", "M12 11v5", "M12 7.5v.01"],
  warning: ["M12 4L3 20h18L12 4z", "M12 10v4.5", "M12 17.5v.01"],
  "chevron-left": ["M14.5 6l-6 6 6 6"],
  "chevron-right": ["M9.5 6l6 6-6 6"],
  "arrow-left": ["M19 12H5", "M11 6l-6 6 6 6"],
  "arrow-right": ["M5 12h14", "M13 6l6 6-6 6"],
  trash: ["M4 7h16", "M9 7V4.5h6V7", "M6.5 7l1 13h9l1-13", "M10 11v6", "M14 11v6"],
  upload: ["M12 16V4", "M7 9l5-5 5 5", "M4 16v4h16v-4"],
  download: ["M12 4v12", "M7 11l5 5 5-5", "M4 20h16"],
  image: ["M4 5h16v14H4z", "M4 16l5-5 4 4 3-3 4 4", "M9 8.5v.01"],
  search: ["M10.5 4.5a6 6 0 1 0 0 12a6 6 0 1 0 0-12z", "M15 15l5 5"],
  lock: ["M5 11h14v9H5z", "M8 11V8a4 4 0 0 1 8 0v3"],
  logout: ["M10 4H5v16h5", "M15 8l4 4-4 4", "M19 12H9"],
  plus: ["M12 5v14", "M5 12h14"],
  edit: ["M4 20l1-4L16.5 4.5a2 2 0 0 1 3 3L8 19l-4 1z"],
  copy: ["M9 9h11v11H9z", "M5 15V4h11"],
  box: ["M12 3l8 4v10l-8 4-8-4V7l8-4z", "M4 7l8 4 8-4", "M12 11v10"],
  folder: ["M3 6h6l2 2h10v11H3V6z"],
  users: [
    "M9 4a3.5 3.5 0 1 0 0 7a3.5 3.5 0 1 0 0-7z",
    "M2.5 20c0-3.5 3-6 6.5-6s6.5 2.5 6.5 6",
    "M16 4.5a3.5 3.5 0 0 1 0 6.5",
    "M18 14.5c2 .7 3.5 2.6 3.5 5.5",
  ],
  swap: ["M4 8h14", "M14 4l4 4-4 4", "M20 16H6", "M10 12l-4 4 4 4"],
  sliders: ["M4 7h9", "M17 7h3", "M13 4.5v5", "M4 17h3", "M11 17h9", "M7 14.5v5"],
  receipt: ["M6 3h12v18l-3-2-3 2-3-2-3 2V3z", "M9 8h6", "M9 12h6"],
  inbox: ["M4 13l2-8h12l2 8", "M4 13v6h16v-6", "M4 13h5l1 2h4l1-2h5"],
  clock: ["M12 4a8 8 0 1 0 0 16a8 8 0 1 0 0-16z", "M12 8v4.5l3 1.5"],
  truck: ["M3 6h11v10H3z", "M14 9h4l3 3v4h-7", "M7.5 16a2 2 0 1 0 0 4a2 2 0 1 0 0-4z", "M17.5 16a2 2 0 1 0 0 4a2 2 0 1 0 0-4z"],
  home: ["M4 11l8-7 8 7", "M6 10v10h12V10", "M10 20v-5h4v5"],
  tag: ["M3 12V4h8l10 10-8 8L3 12z", "M7.5 8v.01"],
  history: ["M4.5 12a7.5 7.5 0 1 0 2.2-5.3", "M4 4v4h4", "M12 8v4.5l3 1.5"],
  star: ["M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 16.9l-5.2 2.8 1-5.9L3.5 9.7l5.9-.8L12 3.5z"],
  card: ["M3 6h18v12H3z", "M3 10h18", "M6.5 15h4"],
  undo: ["M9 4L4 9l5 5", "M4 9h10a6 6 0 0 1 0 12h-3"],
  file: ["M6 3h8l4 4v14H6z", "M14 3v4h4", "M9 12h6", "M9 16h6"],
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name }: { name: IconName }) {
  return (
    <svg
      className="icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {PATHS[name].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}
