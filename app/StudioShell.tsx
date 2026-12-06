"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

const navigation = [
  { href: "/", label: "Content workspace", icon: "M4 4h7v7H4z M15 4h5v5h-5z M15 13h5v7h-5z M4 15h7v5H4z" },
  { href: "/#library-heading", label: "Product library", icon: "M4 5h16v15H4z M4 10h16 M9 5v15 M14 14h3" },
  { href: "/#editor-heading", label: "Photo studio", icon: "M4 5h16v15H4z M4 16l5-5 4 4 3-3 4 4 M15 8h.01" },
  { href: "/#details-heading", label: "Wording & captions", icon: "M5 4h14v16H5z M8 8h8 M8 12h8 M8 16h5" },
  { href: "/#media-studio-heading", label: "Video & audio", icon: "M3 6h12v12H3z M15 10l6-3v10l-6-3 M6 10v4 M9 8v8 M12 10v4" },
  { href: "/#schedule-heading", label: "Social scheduling", icon: "M4 6h16v14H4z M8 3v6 M16 3v6 M4 11h16 M8 15h3 M14 15h2" },
  { href: "/dashboard", label: "Posts dashboard", icon: "M4 20V10 M10 20V4 M16 20v-7 M22 20H2" },
];

export default function StudioShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const dashboard = pathname === "/dashboard";
  return (
    <div className="studio-shell">
      <a className="studio-skip-link" href="#studio-content">Skip to content</a>
      <aside className="studio-sidebar" aria-label="Product Studio navigation">
        <Link href="/" className="studio-brand" aria-label="Product Studio home">
          <span className="studio-brand-mark">P<span /></span>
          <span className="studio-brand-name">Product Studio<small>YOUR CONTENT, CONNECTED</small></span>
        </Link>
        <p className="studio-nav-heading">Workspace</p>
        <nav className="studio-navigation" aria-label="Workspace">
          {navigation.map((item) => (
            <Link key={item.href} href={item.href} title={item.label}
              aria-label={item.label} aria-current={pathname === item.href ? "page" : undefined}
              className={`studio-nav-link ${pathname === item.href ? "is-active" : ""}`}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={item.icon} /></svg>
              <span className="studio-nav-label">{item.label}</span>
            </Link>
          ))}
        </nav>
        <div className="studio-sidebar-note">
          <span className="studio-live-dot" />
          <p>Made for your next post<small>Review, create and share with confidence.</small></p>
        </div>
        <div className="studio-sidebar-footer"><span>PS</span><p>Your studio<small>Facebook & Instagram</small></p></div>
      </aside>
      <div className="studio-body">
        <header className="studio-topbar">
          <div className="studio-breadcrumb"><span>Workspace</span><span aria-hidden="true">/</span><strong>{dashboard ? "Analytics" : "Content studio"}</strong></div>
          <div className="studio-topbar-actions">
            <span className="studio-private-label"><span className="studio-live-dot" /> Review before sharing</span>
            <Link href="/#details-heading" className="studio-primary"><span aria-hidden="true">+</span> Create a post</Link>
          </div>
        </header>
        <div id="studio-content" tabIndex={-1}>{children}</div>
      </div>
    </div>
  );
}
