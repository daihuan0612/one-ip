import assert from "node:assert/strict";
import { test } from "node:test";
import {
  attachMapLayers,
  mapExternalUrl,
  mapTileLayers,
  normalizeMapConfig,
} from "../src/lib/map.ts";

test("map configuration always resolves to the keyless provider", () => {
  assert.deepEqual(normalizeMapConfig(), { provider: "osm" });
});

test("map tiles use a single OpenStreetMap layer", () => {
  const layers = mapTileLayers();
  assert.equal(layers.length, 1);
  assert.match(layers[0].url, /tile\.openstreetmap\.org/);
  assert.match(layers[0].options.attribution, /OpenStreetMap/);
  assert.equal(layers[0].options.referrerPolicy, "strict-origin");
});

test("a tile failure reports one error without switching providers", () => {
  const created = [];
  const tileLayer = (url, options) => {
    const handlers = new Map();
    const layer = {
      url,
      options,
      on(event, handler) {
        handlers.set(event, handler);
        return layer;
      },
      off() {
        handlers.clear();
        return layer;
      },
      addTo() {
        return layer;
      },
      remove() {
        layer.removed = true;
        return layer;
      },
      emit(event) {
        handlers.get(event)?.();
      },
    };
    created.push(layer);
    return layer;
  };
  const errors = [];
  attachMapLayers(
    tileLayer,
    {},
    () => {},
    () => errors.push("error"),
  );
  assert.equal(created.length, 1);
  created[0].emit("tileerror");
  created[0].emit("tileerror");
  assert.deepEqual(errors, ["error"]);
});

test("Chinese large-map links use the official AMap URI with WGS84", () => {
  const url = new URL(mapExternalUrl(31.23, 121.47, "上海"));
  assert.equal(url.origin, "https://uri.amap.com");
  assert.equal(url.searchParams.get("coordinate"), "wgs84");
  assert.equal(url.searchParams.get("position"), "121.47,31.23");
  assert.equal(url.searchParams.get("name"), "上海");
  assert.equal(
    new URL(mapExternalUrl(1.35, 103.82)).origin,
    "https://www.openstreetmap.org",
  );
});
