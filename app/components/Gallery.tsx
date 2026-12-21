"use client";

import { useMemo, useRef, useState } from "react";

type Item = {
  id: string;
  cats: string[];
  img: string;
  alt: string;
  title: string;
  meta: string;
  prompt: string;
  duration: string;
};

const ITEMS: Item[] = [
  { id: "cine", cats: ["video", "publicidad"], img: "/assets/photos/cine.webp", alt: "Coche deportivo bajo luces de neón en una calle lluviosa", title: "Cinematográfico", meta: "Vídeo · 16:9 · 5 s", duration: "0:12",
    prompt: "Plano cinematográfico de un coche deportivo bajo luces de neón, calle lluviosa, reflejos rojos en el asfalto, cámara baja, grano de película." },
  { id: "scifi", cats: ["video"], img: "/assets/photos/scifi.webp", alt: "Astronauta con casco reflectante frente a un cielo azul", title: "Ciencia ficción", meta: "Vídeo · 16:9 · 5 s", duration: "0:10",
    prompt: "Astronauta con casco reflectante frente a un cielo azul, luz solar lateral, retrato heroico, tonos fríos, detalle fotográfico." },
  { id: "anime", cats: ["video", "animacion"], img: "/assets/photos/anime.webp", alt: "Chica de anime con auriculares mirando el atardecer", title: "Animación anime", meta: "Vídeo · 16:9 · 5 s", duration: "0:08",
    prompt: "Chica de anime con auriculares mirando un atardecer sobre la ciudad, cielo rosa y naranja, estilo cel shading, plano medio." },
  { id: "producto", cats: ["video", "publicidad"], img: "/assets/photos/producto.webp", alt: "Auriculares negros apoyados sobre una roca oscura", title: "Producto en estudio", meta: "Vídeo · 16:9 · 5 s", duration: "0:09",
    prompt: "Auriculares negros apoyados sobre una roca oscura, fondo negro degradado, luz de contorno suave, macro de producto, ultra detalle." }
];

const FILTERS = [
  { id: "todos", label: "Todos" },
  { id: "video", label: "Vídeos" },
  { id: "imagen", label: "Imágenes" },
  { id: "publicidad", label: "Publicidad" },
  { id: "animacion", label: "Animación" }
];

export default function Gallery() {
  const [filter, setFilter] = useState("todos");
  const [detail, setDetail] = useState<Item | null>(null);
  const [copied, setCopied] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);

  const visible = useMemo(
    () => ITEMS.filter((item) => filter === "todos" || item.cats.includes(filter)),
    [filter]
  );

  const openDetail = (item: Item) => {
    setDetail(item);
    setCopied(false);
    dialogRef.current?.showModal();
  };

  const closeDetail = () => {
    dialogRef.current?.close();
    setDetail(null);
  };

  const copyPrompt = async () => {
    if (!detail) return;
    try {
      await navigator.clipboard.writeText(detail.prompt);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <section className="explore" id="explorar" aria-labelledby="explore-title">
      <div className="explore-head">
        <div className="explore-copy">
          <h2 id="explore-title">EXPLORA LAS POSIBILIDADES</h2>
          <p>Inspírate con vídeos e imágenes de ejemplo.</p>
        </div>
        <div className="filters" role="group" aria-label="Filtrar por categoría">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              className={"filter" + (filter === f.id ? " is-active" : "")}
              data-filter={f.id}
              aria-pressed={filter === f.id}
              onClick={() => setFilter(f.id)}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      <div className="gallery" id="gallery">
        {visible.map((item) => (
          <article className="card" key={item.id} data-id={item.id} data-cats={item.cats.join(" ")}>
            <div className="thumb">
              <img src={item.img} alt={item.alt} width={372} height={173} loading="eager" onClick={() => openDetail(item)} />
              <button type="button" className="play" aria-label={`Ver detalle de ${item.title}`} onClick={() => openDetail(item)}>
                <svg viewBox="0 0 10 10" aria-hidden="true"><path d="M3 2 8 5 3 8Z" fill="currentColor" /></svg>
              </button>
              <span className="dur">{item.duration}</span>
            </div>
            <div className="card-foot">
              <span className="card-badge" aria-hidden="true"><svg viewBox="0 0 10 10"><path d="M3 2 8 5 3 8Z" fill="currentColor" /></svg></span>
              <div className="card-meta">
                <h3>{item.title}</h3>
                <p>{item.meta}</p>
              </div>
              <button type="button" className="more" aria-label={`Más opciones de ${item.title}`} onClick={() => openDetail(item)}>
                <svg viewBox="0 0 14 4" aria-hidden="true"><circle cx="2" cy="2" r="1.4" fill="currentColor" /><circle cx="7" cy="2" r="1.4" fill="currentColor" /><circle cx="12" cy="2" r="1.4" fill="currentColor" /></svg>
              </button>
            </div>
          </article>
        ))}
      </div>

      {visible.length === 0 && (
        <p className="empty-filter">
          No hay piezas de tipo «{FILTERS.find((f) => f.id === filter)?.label}» en esta demo: las cuatro tarjetas son vídeos.
          Prueba con Todos, Vídeos o Publicidad.
        </p>
      )}

      <p className="demo-note">PRISMA genera con Higgsfield: al generar, tu texto y el adjunto se envían a su servicio de generación.</p>

      <dialog className="modal detail" ref={dialogRef} aria-labelledby="detailTitle" onClose={() => setDetail(null)}>
        <button type="button" className="modal-close" aria-label="Cerrar detalle" onClick={closeDetail}>×</button>
        {detail && (
          <>
            <img className="detail-img" src={detail.img} alt={detail.alt} />
            <div className="detail-body">
              <div className="detail-head">
                <h2 id="detailTitle">{detail.title}</h2>
                <span className="detail-meta">{detail.meta}</span>
              </div>
              <p className="detail-prompt">{detail.prompt}</p>
              <div className="detail-actions">
                <button type="button" className="btn-ghost" onClick={copyPrompt}>{copied ? "Copiado ✓" : "Copiar prompt"}</button>
                <button type="button" className="btn-lime" onClick={closeDetail}>Cerrar</button>
              </div>
            </div>
          </>
        )}
      </dialog>
    </section>
  );
}
