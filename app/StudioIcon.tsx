const icons = {
  workspace: "M4 4h7v7H4z M15 4h5v5h-5z M15 13h5v7h-5z M4 15h7v5H4z",
  library: "M4 5h16v15H4z M4 10h16 M9 5v15 M14 14h3",
  photo: "M4 5h16v15H4z M4 16l5-5 4 4 3-3 4 4 M15 8h.01",
  wording: "M5 4h14v16H5z M8 8h8 M8 12h8 M8 16h5",
  media: "M3 6h12v12H3z M15 10l6-3v10l-6-3 M6 10v4 M9 8v8 M12 10v4",
  calendar: "M4 6h16v14H4z M8 3v6 M16 3v6 M4 11h16 M8 15h3 M14 15h2",
  dashboard: "M4 20V10 M10 20V4 M16 20v-7 M22 20H2",
  download: "M12 3v12 M8 11l4 4 4-4 M4 17v3h16v-3",
} as const;

export default function StudioIcon({ name }: { name: keyof typeof icons }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d={icons[name]} /></svg>;
}
