"use client";

import { useEffect, useState } from "react";
import DotGrid from "./components/DotGrid";
import GeneratorForm from "./components/GeneratorForm";
import Gallery from "./components/Gallery";
import History from "./components/History";
import LoginDialog from "./components/LoginDialog";

export default function Page() {
  const [authenticated, setAuthenticated] = useState<boolean | null>(null);
  const [loginOpen, setLoginOpen] = useState(false);
  const [logoutError, setLogoutError] = useState("");

  useEffect(() => {
    let alive = true;
    fetch("/api/session")
      .then((r) => (r.ok ? r.json() : { authenticated: false }))
      .then((d) => { if (alive) setAuthenticated(Boolean(d.authenticated)); })
      .catch(() => { if (alive) setAuthenticated(false); });
    return () => { alive = false; };
  }, []);

  const logout = async () => {
    setLogoutError("");
    try {
      const res = await fetch("/api/session", { method: "DELETE" });
      if (!res.ok) {
        setLogoutError("No se pudo cerrar la sesión. Inténtalo de nuevo.");
        return;
      }
      setAuthenticated(false);
    } catch {
      setLogoutError("No se pudo cerrar la sesión: sin conexión con el servidor.");
    }
  };

  return (
    <>
      <a className="skip" href="#generador">Saltar al generador</a>

      <header className="topbar" id="top">
        <a className="brand" href="#top" aria-label="PRISMA, ir al inicio">
          <svg className="brand-symbol" viewBox="0 0 32 32" aria-hidden="true">
            <path d="M16 4 28 27H4Z" fill="none" stroke="#d7ff19" strokeWidth="2" strokeLinejoin="round" />
            <path d="M2 16h7" stroke="#fff" strokeWidth="2" strokeLinecap="round" />
            <path d="M21 13h9M23 19h7" stroke="#d7ff19" strokeWidth="2" strokeLinecap="round" />
          </svg>
          <span className="brand-name">PRISMA</span>
        </a>

        <nav className="mainnav" aria-label="Navegación principal">
          <a className="nav-pill is-active" href="#generador" aria-current="page">Generador</a>
          <a className="nav-link" href="#explorar">Explorar</a>
        </nav>

        <div className="topbar-right">
          {logoutError && <span className="session-msg" role="alert">{logoutError}</span>}
          {authenticated ? (
            <>
              <a className="history-link" href="#historial">Historial</a>
              <button className="login" type="button" onClick={logout}>Salir</button>
            </>
          ) : (
            <button className="login" type="button" onClick={() => { setLogoutError(""); setLoginOpen(true); }}>Iniciar sesión</button>
          )}
        </div>
      </header>

      <main>
        <section className="hero" id="generador" aria-labelledby="hero-title">
          <DotGrid />

          <span className="badge">VÍDEO · IA</span>
          <h1 id="hero-title">IMAGINA. CREA. ANIMA.</h1>
          <p className="sub">Vídeo e imagen con una sola idea.<br />Describe tu idea y elige el formato.</p>

          <GeneratorForm
            authenticated={Boolean(authenticated)}
            onRequireLogin={() => setLoginOpen(true)}
            onExpired={() => setAuthenticated(false)}
          />

          <button
            type="button"
            className="scroll-down"
            aria-label="Bajar a Explorar"
            onClick={() => {
              const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
              document.getElementById("explorar")?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
            }}
          >
            <svg viewBox="0 0 18 10" aria-hidden="true"><path d="m1 1 8 8 8-8" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" /></svg>
          </button>
          <hr className="hero-rule" />
        </section>

        {authenticated && <History authenticated={authenticated} onExpired={() => setAuthenticated(false)} />}

        <Gallery />
      </main>

      <LoginDialog
        open={loginOpen}
        onClose={() => setLoginOpen(false)}
        onAuthenticated={() => setAuthenticated(true)}
      />
    </>
  );
}
