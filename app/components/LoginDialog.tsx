"use client";

import { useEffect, useRef, useState } from "react";

export type LoginDialogProps = {
  open: boolean;
  onClose: () => void;
  onAuthenticated: () => void;
};

export default function LoginDialog({ open, onClose, onAuthenticated }: LoginDialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  useEffect(() => {
    if (!open) { setPassword(""); setError(""); setBusy(false); }
  }, [open]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError("");
    if (!password) { setError("Escribe la contraseña de acceso."); return; }
    setBusy(true);
    try {
      const res = await fetch("/api/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.authenticated) {
        onAuthenticated();
        onClose();
      } else {
        setError(data.error || "No se pudo iniciar sesión.");
      }
    } catch {
      setError("Sin conexión con el servidor.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <dialog className="modal notice" id="loginDialog" ref={ref} aria-labelledby="loginTitle" onClose={onClose}>
      <button type="button" className="modal-close" aria-label="Cerrar aviso" onClick={onClose}>×</button>
      <h2 id="loginTitle">Iniciar sesión</h2>
      <p>Acceso privado de PRISMA. La contraseña se envía a este servidor para crear la sesión; no se muestra ni se reutiliza en la página.</p>
      <form onSubmit={submit} noValidate>
        <div className="login-field">
          <label htmlFor="access-password">Contraseña de acceso</label>
          <input
            id="access-password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => { setPassword(e.target.value); setError(""); }}
          />
        </div>
        {error && <p className="form-msg" role="alert">{error}</p>}
        <div className="notice-actions">
          <button type="submit" className="btn-lime" disabled={busy}>{busy ? "Entrando…" : "Entrar"}</button>
          <button type="button" className="btn-ghost" onClick={onClose}>Cancelar</button>
        </div>
      </form>
    </dialog>
  );
}
