"use client";
import React, { useState, useEffect, useRef } from "react";
import Link from "next/link";
import Image from "next/image";
import { usePathname, useRouter } from "next/navigation";
import { getCurrentUser, logoutUser } from "@/app/actions/auth";
import { getUnreadMessagesCount } from "@/app/actions/chat";
import styles from "./Navbar.module.css";

type NavbarUser = Awaited<ReturnType<typeof getCurrentUser>>;

// Pages mount their own Navbar. Reuse the last auth result while the next page checks it.
let lastNavbarUser: NavbarUser | undefined;

const moreLinks = [
  { href: "/about", label: "About", icon: "fa-circle-info" },
  { href: "/support", label: "Support", icon: "fa-headset" },
  { href: "/landing", label: "Home", icon: "fa-house" },
  { href: "/ambassador", label: "Ambassadors", icon: "fa-bullhorn" },
];

export default function Navbar() {
  const router = useRouter();
  const pathname = usePathname();
  const [user, setUser] = useState(() => lastNavbarUser);
  const [isProfileDropdownOpen, setIsProfileDropdownOpen] = useState(false);
  const moreMenu = useRef<HTMLDialogElement>(null);
  const [unreadCount, setUnreadCount] = useState(0);

  useEffect(() => {
    moreMenu.current?.close();
    setIsProfileDropdownOpen(false);
    let current = true;
    const checkUser = async () => {
      try {
        const currentUser = await getCurrentUser();
        if (current) {
          lastNavbarUser = currentUser;
          setUser(currentUser);
        }
      } catch {
        if (current) setUser(lastNavbarUser ?? null);
      }
    };
    void checkUser();
    return () => { current = false; };
  }, [pathname]);

  useEffect(() => {
    if (!user) {
      setUnreadCount(0);
      return;
    }
    const fetchUnread = async () => {
      const res = await getUnreadMessagesCount();
      if (res.success && typeof res.count === "number") {
        setUnreadCount(res.count);
      }
    };
    fetchUnread();
    const interval = setInterval(fetchUnread, 5000);
    return () => clearInterval(interval);
  }, [user, pathname]);

  useEffect(() => {
    const handleDocumentClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (!target.closest(".explore-profile-dropdown")) {
        setIsProfileDropdownOpen(false);
      }
    };
    document.addEventListener("click", handleDocumentClick);
    return () => document.removeEventListener("click", handleDocumentClick);
  }, []);

  useEffect(() => {
    const mobileBreakpoint = window.matchMedia("(max-width: 1024px)");
    const closeOnDesktop = (event: MediaQueryListEvent) => {
      if (!event.matches) moreMenu.current?.close();
    };
    mobileBreakpoint.addEventListener("change", closeOnDesktop);
    return () => mobileBreakpoint.removeEventListener("change", closeOnDesktop);
  }, []);

  const handleLogout = async () => {
    await logoutUser();
    lastNavbarUser = null;
    setUser(null);
    setIsProfileDropdownOpen(false);
    router.push("/");
  };

  const isActive = (path: string) => {
    if (path === "/") {
      return pathname === "/" ? "active" : "";
    }
    return pathname.startsWith(path) ? "active" : "";
  };

  const mobileTabs = [
    { href: "/", label: "Explore", icon: "fa-regular fa-compass", active: pathname === "/" || pathname === "/explore" },
    { href: "/roommates", label: "Roommates", icon: "fa-solid fa-user-group", active: pathname === "/roommates" },
  ];
  if (user) {
    mobileTabs.push({ href: "/chat", label: "Chat", icon: "fa-regular fa-comment", active: pathname === "/chat" });
  }

  return (
    <>
      <nav className={`sticky-top ${styles.header}`} aria-label="Main navigation">
        <div className="brand">
          <Link href="/" className={styles.brandLink}>
            <Image 
              src="/Assets/CAMPUS STAY LOGO.png" 
              alt="logo" 
              width={50} 
              height={50} 
              unoptimized
              className={`logo ${styles.logoImg}`}
            />
            <h2 className={`logo-text ${styles.logoH2}`}>Campus Tent</h2>
          </Link>
        </div>
        
        <div className={"navlinks " + styles.desktopLinks}>
          <ul>
            <li><Link className={isActive("/landing")} href="/landing">Home</Link></li>
            <li><Link className={isActive("/about")} href="/about">About</Link></li>
            <li><Link className={isActive("/")} href="/">Find Apartment</Link></li>
            <li><Link className={isActive("/roommates")} href="/roommates">Find Roommate</Link></li>
            <li><Link className={isActive("/support")} href="/support">Support</Link></li>
            <li><Link className={isActive("/ambassador")} href="/ambassador">Ambassadors</Link></li>
          </ul>
        </div>
        <div className={styles.userDropdownWrapper}>
          {user ? (
            <div className="explore-profile-dropdown">
              <button
                type="button"
                className={`explore-profile-info ${styles.profileInfoWrap}`}
                aria-label="Account"
                aria-expanded={isProfileDropdownOpen}
                onClick={() => setIsProfileDropdownOpen((open) => !open)}
              >
                <img
                  src={`https://ui-avatars.com/api/?name=${encodeURIComponent(user.name || "Student")}&background=02351c&color=fff`}
                  alt="Profile"
                  className="explore-profile-pic"
                />
                {unreadCount > 0 && (
                  <span className={styles.unreadDot}></span>
                )}
                <span className={`explore-profile-name ${styles.profileName} ${styles.profileNameWrap}`}>
                  {user.name ? user.name.split(" ")[0] : "Student"}
                  {((user.role === "AGENT" && user.agentProfile?.isVerified) ||
                    (user.role === "ADMIN")) && (
                    <i className={`fas fa-check-circle verified-icon ${styles.verifiedUserIcon}`} title="Verified User"></i>
                  )}
                </span>
                <i className={`fas fa-chevron-down ${styles.chevronIcon}`}></i>
              </button>

              <div
                className={`explore-dropdown-menu ${isProfileDropdownOpen ? "active" : ""}`}
                onClick={(event) => {
                  if ((event.target as HTMLElement).closest("a")) setIsProfileDropdownOpen(false);
                }}
              >
                <Link href={user.role === "AGENT" ? "/agent-dashboard/profile" : (user.role === "ADMIN" ? "/admin-dashboard" : "/student-dashboard/profile")} className="explore-dropdown-item">
                  <i className={`fas fa-user ${styles.icon16}`}></i> PROFILE
                </Link>
                 <Link href="/chat" className={`explore-dropdown-item ${styles.chatDropdownLink}`}>
                  <span className={styles.chatLabelWrap}>
                    <i className={`fas fa-comments ${styles.icon16}`}></i> INBOX CHAT
                  </span>
                  {unreadCount > 0 && (
                    <span className={styles.unreadBadge}>
                      {unreadCount}
                    </span>
                  )}
                </Link>
                {user.role === "ADMIN" && (
                  <Link href="/admin-dashboard" className="explore-dropdown-item">
                    <i className={`fas fa-th-large ${styles.icon16}`}></i> ADMIN PORTAL
                  </Link>
                )}
                {user.role === "AGENT" && (
                  <Link href="/agent-dashboard" className="explore-dropdown-item">
                    <i className={`fas fa-th-large ${styles.icon16}`}></i> DASHBOARD
                  </Link>
                )}
                {user.role === "STUDENT" && (
                  <Link href="/student-dashboard" className="explore-dropdown-item">
                    <i className={`fas fa-th-large ${styles.icon16}`}></i> DASHBOARD
                  </Link>
                )}
                <Link href={user.role === "AGENT" ? "/agent-dashboard/settings" : "/student-dashboard/settings"} className="explore-dropdown-item">
                  <i className={`fas fa-cog ${styles.icon16}`}></i> SETTINGS
                </Link>
                <div className="explore-dropdown-divider"></div>
                <button
                  onClick={handleLogout}
                  className={`explore-dropdown-item logout-link ${styles.logoutBtn}`}
                >
                  <i className={`fas fa-sign-out-alt ${styles.icon16}`}></i> LOG OUT
                </button>
              </div>
            </div>
          ) : user === undefined ? (
            <div className={`nav-auth-group ${styles.authGroup} ${styles.authGroupPlaceholder}`}></div>
          ) : (
            <div className={`nav-auth-group ${styles.authGroup}`}>
              <Link href="/auth/rolepick" className={`start-btn nav-btn ${styles.authBtnLink}`}>Get started</Link>
            </div>
          )}
        </div>
        
      </nav>
      <nav className={styles.bottomNav} aria-label="Mobile navigation">
        {mobileTabs.map(({ href, label, icon, active }) => (
          <Link key={href} href={href} className={styles.tab} aria-current={active ? "page" : undefined}>
            <span className={styles.tabIcon}>
              <i className={icon} aria-hidden="true" />
              {href === "/chat" && unreadCount > 0 && (
                <span className={styles.tabBadge} aria-label={unreadCount + " unread messages"}>{unreadCount > 99 ? "99+" : unreadCount}</span>
              )}
            </span>
            {label}
          </Link>
        ))}
        <button type="button" className={styles.tab} aria-haspopup="dialog" onClick={() => moreMenu.current?.showModal()}>
          <span className={styles.tabIcon}><i className="fa-solid fa-ellipsis" aria-hidden="true" /></span>
          More
        </button>
      </nav>
      <dialog
        ref={moreMenu}
        className={styles.moreMenu}
        aria-labelledby="mobile-menu-title"
        onClick={(event) => {
          if (event.target === event.currentTarget) moreMenu.current?.close();
        }}
      >
        <div className={styles.sheet}>
          <div className={styles.sheetHeader}>
            <h2 id="mobile-menu-title">More</h2>
            <button type="button" aria-label="Close menu" onClick={() => moreMenu.current?.close()}>
              <i className="fa-solid fa-xmark" aria-hidden="true" />
            </button>
          </div>
          <div className={styles.moreLinks}>
            {moreLinks.map(({ href, label, icon }) => (
              <Link key={href} href={href} aria-current={pathname === href ? "page" : undefined} onClick={() => moreMenu.current?.close()}>
                <i className={`fa-solid ${icon}`} aria-hidden="true" />
                {label}
              </Link>
            ))}
          </div>
        </div>
      </dialog>
    </>
  );
}
