"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import StudioIcon from "./StudioIcon";

const navigation = [
  { href: "/", label: "Content workspace", icon: "workspace" },
  { href: "/#library-heading", label: "Content library", icon: "library" },
  { href: "/#editor-heading", label: "Photo studio", icon: "photo" },
  { href: "/#details-heading", label: "Wording & captions", icon: "wording" },
  { href: "/#media-studio-heading", label: "Video & audio", icon: "media" },
  { href: "/#schedule-heading", label: "Social scheduling", icon: "calendar" },
  { href: "/dashboard", label: "Posts dashboard", icon: "dashboard" },
] as const;

export default function StudioShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const dashboard = pathname === "/dashboard";
  return (
    <div className="studio-shell">
      <a className="studio-skip-link" href="#studio-content">Skip to content</a>
      <aside className="studio-sidebar" aria-label="Post Studio navigation">
        <Link href="/" className="studio-brand" aria-label="Post Studio home">
          <span className="studio-brand-mark">P<span /></span>
          <span className="studio-brand-name">Post Studio<small>YOUR CONTENT, CONNECTED</small></span>
        </Link>
        <p className="studio-nav-heading">Workspace</p>
        <nav className="studio-navigation" aria-label="Workspace">
          {navigation.map((item) => (
            <Link key={item.href} href={item.href} title={item.label}
              aria-label={item.label} aria-current={pathname === item.href ? "page" : undefined}
              className={`studio-nav-link ${pathname === item.href ? "is-active" : ""}`}>
              <StudioIcon name={item.icon} />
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
