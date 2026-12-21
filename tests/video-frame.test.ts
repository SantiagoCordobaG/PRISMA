import test from "node:test";
import assert from "node:assert/strict";
import { inferVideoRatio, inferVideoResolution, FrameExtractError } from "../app/components/video-frame.ts";

test("infiere la relación de aspecto PRISMA más cercana", () => {
  assert.equal(inferVideoRatio(1280, 720), "16:9");
  assert.equal(inferVideoRatio(720, 1280), "9:16");
  assert.equal(inferVideoRatio(512, 512), "1:1");
  assert.equal(inferVideoRatio(640, 480), "4:3");
  assert.equal(inferVideoRatio(160, 90), "16:9");
  assert.equal(inferVideoRatio(0, 720), "16:9");
});

test("infiere la resolución por el lado corto", () => {
  assert.equal(inferVideoResolution(1920, 1080), "1080p");
  assert.equal(inferVideoResolution(1280, 720), "720p");
  assert.equal(inferVideoResolution(854, 480), "480p");
  assert.equal(inferVideoResolution(160, 90), "480p");
  assert.equal(inferVideoResolution(720, 1280), "720p");
});

test("FrameExtractError es un Error con nombre propio", () => {
  const error = new FrameExtractError("No se pudo extraer el fotograma.");
  assert.ok(error instanceof Error);
  assert.equal(error.name, "FrameExtractError");
  assert.equal(error.message, "No se pudo extraer el fotograma.");
});
