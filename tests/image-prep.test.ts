import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { PrepError, isRealPng, prepareReferenceImage, uploadReference } from "../app/components/image-prep.ts";
import { MAX_IMAGE_BYTES } from "../lib/generation-limits.ts";

// WebP real 2x2 (VP8) y PNG real 1x1 con alpha.
const WEBP = Uint8Array.from(Buffer.from(
  "UklGRjwAAABXRUJQVlA4IDAAAADQAQCdASoCAAIAAgA0JaACdLoB+AADsAD+8Oj3/yC5YXXI1/8gP+QH/ID/+PIAAAA=",
  "base64",
));
const PNG = Uint8Array.from(Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
));

const savedDocument = (globalThis as any).document;
const savedCreateBitmap = (globalThis as any).createImageBitmap;
const savedFetch = globalThis.fetch;

type Encoder = (type: string | null, quality: number | undefined, width: number, height: number) => Blob | null;

const state: {
  width: number;
  height: number;
  encoder: Encoder;
  calls: Array<{ type: string | null; quality: number | undefined; width: number; height: number }>;
  canvas: any;
  closed: number;
  options: any;
  pending: ((signal?: AbortSignal) => void) | null;
  throwOnType: string | null;
  throwError: unknown;
} = {
  width: 400,
  height: 300,
  encoder: () => null,
  calls: [],
  canvas: null,
  closed: 0,
  options: null,
  pending: null,
  throwOnType: null,
  throwError: null,
};

function webpBlob(): Blob {
  return new Blob([WEBP], { type: "image/webp" });
}
function pngBlob(): Blob {
  return new Blob([PNG], { type: "image/png" });
}

function setup(width: number, height: number, encoder: Encoder) {
  state.width = width;
  state.height = height;
  state.encoder = encoder;
  state.calls = [];
  state.canvas = null;
  state.closed = 0;
  state.options = null;
  state.pending = null;
  state.throwOnType = null;
  state.throwError = null;
  (globalThis as any).createImageBitmap = async (_file: File, options: any) => {
    state.options = options;
    return {
      width: state.width,
      height: state.height,
      close() { state.closed += 1; },
    };
  };
  (globalThis as any).document = {
    createElement(tag: string) {
      if (tag !== "canvas") throw new Error(`unexpected ${tag}`);
      const canvas = {
        _width: 0,
        _height: 0,
        get width() { return this._width; },
        set width(value: number) { this._width = value; },
        get height() { return this._height; },
        set height(value: number) { this._height = value; },
        getContext() {
          return {
            clearRect() {},
            drawImage() {},
          };
        },
        toBlob(callback: (blob: Blob | null) => void, type?: string | null, quality?: number) {
          state.calls.push({ type: type ?? null, quality, width: this.width, height: this.height });
          if (state.throwOnType !== null && state.throwOnType === (type ?? null)) throw state.throwError;
          if (state.pending) {
            state.pending = (signal) => { state.pending = null; callback(state.encoder(type ?? null, quality, this.width, this.height)); };
            return;
          }
          queueMicrotask(() => callback(state.encoder(type ?? null, quality, this.width, this.height)));
        },
      };
      state.canvas = canvas;
      return canvas;
    },
  };
}

afterEach(() => {
  if (savedDocument === undefined) delete (globalThis as any).document;
  else (globalThis as any).document = savedDocument;
  if (savedCreateBitmap === undefined) delete (globalThis as any).createImageBitmap;
  else (globalThis as any).createImageBitmap = savedCreateBitmap;
  globalThis.fetch = savedFetch;
});

test("prefiere WebP y respeta orientación, proporción y cierre de recursos", async () => {
  setup(4000, 2000, () => webpBlob());
  const input = new File([PNG], "foto.png", { type: "image/png" });
  const blob = await prepareReferenceImage(input);
  assert.equal(blob.type, "image/webp");
  assert.equal(state.options.imageOrientation, "from-image");
  assert.equal(state.calls.length, 1);
  assert.equal(state.calls[0].type, "image/webp");
  assert.equal(state.calls[0].quality, 0.85);
  assert.equal(state.calls[0].width, 2048);
  assert.equal(state.calls[0].height, 1024);
  assert.equal(state.closed, 1);
});

test("reutiliza un WebP genuino pequeño sin recodificar y rechaza uno falso", async () => {
  setup(2, 2, () => pngBlob());
  const genuine = new File([WEBP], "ok.webp", { type: "image/webp" });
  const kept = await prepareReferenceImage(genuine);
  assert.equal(kept, genuine);
  assert.equal(state.canvas, null);
  assert.equal(state.closed, 1);

  setup(2, 2, (type) => type === "image/webp" ? webpBlob() : pngBlob());
  const fake = new File([PNG], "falso.webp", { type: "image/webp" });
  const converted = await prepareReferenceImage(fake);
  assert.equal(converted.type, "image/webp");
  assert.notEqual(converted, fake);
});

test("si WebP devuelve PNG como respaldo se usa ese PNG sin pedir de nuevo", async () => {
  setup(300, 200, () => pngBlob());
  const input = new File([PNG], "foto.png", { type: "image/png" });
  const blob = await prepareReferenceImage(input);
  assert.equal(blob.type, "image/png");
  assert.equal(await isRealPng(blob), true);
  assert.deepEqual(state.calls.map((call) => call.type), ["image/webp"]);
  assert.equal(state.closed, 1);
});

test("si WebP devuelve null solicita PNG explícito y lo acepta", async () => {
  setup(300, 200, (type) => type === "image/png" ? pngBlob() : null);
  const input = new File([PNG], "foto.png", { type: "image/png" });
  const blob = await prepareReferenceImage(input);
  assert.equal(blob.type, "image/png");
  assert.deepEqual(state.calls.map((call) => call.type), ["image/webp", "image/png"]);
  assert.equal(state.calls[1].quality, undefined);
});

test("un PNG grande reduce dimensiones y no vuelve a pedir WebP tras el respaldo", async () => {
  setup(2048, 1024, (type, _quality, width) => {
    if (width > 1000) {
      const big = new Uint8Array(MAX_IMAGE_BYTES + 1);
      big.set(PNG, 0);
      return new Blob([big], { type: "image/png" });
    }
    return pngBlob();
  });
  const input = new File([PNG], "grande.png", { type: "image/png" });
  const blob = await prepareReferenceImage(input);
  assert.equal(blob.type, "image/png");
  assert.ok(blob.size <= MAX_IMAGE_BYTES);
  const types = state.calls.map((call) => call.type);
  assert.equal(types[0], "image/webp");
  assert.ok(types.slice(1).every((type) => type === "image/png"));
  assert.equal(types.includes("image/webp") && types.lastIndexOf("image/webp") > 0, false);
  assert.equal(state.calls[state.calls.length - 1].width < 2048, true);
  assert.equal(state.calls.slice(1).every((call) => call.quality === undefined), true);
  assert.ok(state.calls.length <= 7);
});

test("si no puede codificar WebP ni PNG falla con error en español y limpia recursos", async () => {
  setup(300, 200, () => null);
  const input = new File([PNG], "foto.png", { type: "image/png" });
  await assert.rejects(prepareReferenceImage(input), (err: unknown) => {
    assert.ok(err instanceof PrepError);
    assert.match((err as Error).message, /no pudo generar WebP ni PNG/i);
    return true;
  });
  assert.equal(state.closed, 1);
  assert.deepEqual(state.calls.map((call) => call.type), ["image/webp", "image/png"]);
});

test("respeta la cancelación antes y durante la codificación", async () => {
  setup(300, 200, () => pngBlob());
  const pre = new AbortController();
  pre.abort();
  await assert.rejects(prepareReferenceImage(new File([PNG], "x.png", { type: "image/png" }), pre.signal), (err: any) => err?.name === "AbortError");
  assert.equal(state.canvas, null);
  assert.equal(state.closed, 0);

  setup(300, 200, () => pngBlob());
  state.pending = () => {};
  const running = new AbortController();
  const pending = prepareReferenceImage(new File([PNG], "x.png", { type: "image/png" }), running.signal);
  await new Promise((resolve) => setTimeout(resolve, 0));
  running.abort();
  await assert.rejects(pending, (err: any) => err?.name === "AbortError");
  assert.equal(state.closed, 1);
});

test("si requested WebP lanza NotSupportedError respalda con PNG explícito", async () => {
  setup(300, 200, (type) => type === "image/png" ? pngBlob() : webpBlob());
  state.throwOnType = "image/webp";
  state.throwError = new DOMException("Formato no disponible", "NotSupportedError");
  const blob = await prepareReferenceImage(new File([PNG], "foto.png", { type: "image/png" }));
  assert.equal(blob.type, "image/png");
  assert.deepEqual(state.calls.map((call) => call.type), ["image/webp", "image/png"]);
  assert.equal(state.closed, 1);
});

test("no absorbe errores inesperados ni AbortError de toBlob como respaldo PNG", async () => {
  setup(300, 200, () => webpBlob());
  state.throwOnType = "image/webp";
  state.throwError = new TypeError("fallo inesperado");
  await assert.rejects(
    prepareReferenceImage(new File([PNG], "foto.png", { type: "image/png" })),
    (err: unknown) => err instanceof TypeError && /fallo inesperado/.test(err.message),
  );
  assert.deepEqual(state.calls.map((call) => call.type), ["image/webp"]);

  setup(300, 200, () => webpBlob());
  state.throwOnType = "image/webp";
  state.throwError = new DOMException("cancelado", "AbortError");
  await assert.rejects(
    prepareReferenceImage(new File([PNG], "foto.png", { type: "image/png" })),
    (err: any) => err?.name === "AbortError",
  );
  assert.deepEqual(state.calls.map((call) => call.type), ["image/webp"]);
});

test("cancela durante la lectura de firma del WebP reutilizable", async () => {
  setup(2, 2, () => webpBlob());
  let markEntered!: () => void;
  const entered = new Promise<void>((resolve) => { markEntered = resolve; });
  let resolveSignature!: (value: ArrayBuffer) => void;
  class SlowWebp extends File {
    slice(start?: number, end?: number, contentType?: string): Blob {
      if (start === 0 && end === 12) {
        markEntered();
        return {
          arrayBuffer: () => new Promise<ArrayBuffer>((resolve) => { resolveSignature = resolve; }),
        } as unknown as Blob;
      }
      return super.slice(start, end, contentType);
    }
  }
  const file = new SlowWebp([WEBP], "slow.webp", { type: "image/webp" });
  const controller = new AbortController();
  const pending = prepareReferenceImage(file, controller.signal);
  await entered;
  controller.abort();
  const signature = new Uint8Array(12);
  signature.set(WEBP.slice(0, 12));
  resolveSignature(signature.buffer);
  await assert.rejects(pending, (err: any) => err?.name === "AbortError");
  assert.equal(state.canvas, null);
  assert.equal(state.closed, 1);
});

test("uploadReference envía el MIME real preparado sin etiquetar mal", async () => {
  const sent: Array<{ url: string; init: RequestInit }> = [];
  globalThis.fetch = (async (input: any, init: RequestInit) => {
    sent.push({ url: String(input), init });
    return new Response(JSON.stringify({ reference: "recibo-prueba" }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  const controller = new AbortController();
  const receipt = await uploadReference(new Blob([PNG], { type: "image/png" }), controller.signal);
  assert.equal(receipt, "recibo-prueba");
  assert.equal(sent.length, 1);
  assert.equal((sent[0].init.headers as Record<string, string>)["Content-Type"], "image/png");
  assert.equal((sent[0].init.body as Blob).type, "image/png");

  const fake = new Blob([PNG], { type: "image/webp" });
  await assert.rejects(uploadReference(fake, controller.signal), PrepError);
  assert.equal(sent.length, 1);
});
