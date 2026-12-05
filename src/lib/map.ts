import { endpoint } from "@/lib/network";
import type { Map as LeafletMap, TileLayer, TileLayerOptions } from "leaflet";

export type MapProvider = "osm";

export interface MapConfig {
  provider: MapProvider;
  token?: string;
}

export interface MapTileLayerSpec {
  url: string;
  options: TileLayerOptions;
}

const OSM_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

let mapConfigPromise: Promise<MapConfig> | undefined;

export function normalizeMapConfig(): MapConfig {
  // One tile provider only: OpenStreetMap needs no token or account.
  return { provider: "osm" };
}

export function loadMapConfig() {
  return (mapConfigPromise ??= endpoint<unknown>("/map/config", {
    signal: AbortSignal.timeout(3000),
  })
    .then(() => normalizeMapConfig())
    .catch(() => {
      mapConfigPromise = undefined;
      return { provider: "osm" as const };
    }));
}

export function mapTileLayers(): MapTileLayerSpec[] {
  const options: TileLayerOptions = {
    maxZoom: 19,
    updateWhenIdle: true,
    updateWhenZooming: false,
    keepBuffer: 1,
    // Tile providers need the site origin, never the queried IP in the page URL.
    referrerPolicy: "strict-origin",
  };
  return [
    {
      url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
      options: { ...options, attribution: OSM_ATTRIBUTION },
    },
  ];
}

type TileLayerFactory = typeof import("leaflet").tileLayer;

interface MapLayerSet {
  layers: TileLayer[];
}

export function attachMapLayers(
  tileLayer: TileLayerFactory,
  map: LeafletMap,
  onTileLoad: () => void,
  onTileError: () => void,
) {
  let disposed = false;
  let generation = 0;
  let current: MapLayerSet | undefined;
  let timeout: ReturnType<typeof setTimeout> | undefined;

  const removeCurrent = () => {
    clearTimeout(timeout);
    const layers = current?.layers ?? [];
    current = undefined;
    for (const layer of layers) {
      layer.off();
      layer.remove();
    }
  };

  const activate = () => {
    if (disposed) return;
    const currentGeneration = ++generation;
    const layers = mapTileLayers().map(({ url, options }) =>
      tileLayer(url, options),
    );
    const loadedLayers = new Set<TileLayer>();
    let reportedError = false;
    const fail = () => {
      if (disposed || currentGeneration !== generation) return;
      if (loadedLayers.size < layers.length && !reportedError) {
        clearTimeout(timeout);
        reportedError = true;
        onTileError();
      }
    };
    current = { layers };
    timeout = setTimeout(fail, 10_000);
    for (const layer of layers) {
      layer.on("loading", () => {
        if (disposed || currentGeneration !== generation) return;
        loadedLayers.delete(layer);
        reportedError = false;
        clearTimeout(timeout);
        timeout = setTimeout(fail, 10_000);
      });
      layer.on("tileload", () => {
        if (disposed || currentGeneration !== generation) return;
        loadedLayers.add(layer);
        if (loadedLayers.size === layers.length) {
          clearTimeout(timeout);
          onTileLoad();
        }
      });
      layer.on("tileerror", fail);
      if (disposed || currentGeneration !== generation) break;
      layer.addTo(map);
    }
  };

  activate();
  return () => {
    disposed = true;
    generation++;
    removeCurrent();
  };
}

function isChinaCoordinate(latitude: number, longitude: number) {
  return (
    latitude >= 3.8 &&
    latitude <= 53.6 &&
    longitude >= 73.5 &&
    longitude <= 135.1
  );
}

export function mapExternalUrl(
  latitude: number,
  longitude: number,
  label?: string,
) {
  if (isChinaCoordinate(latitude, longitude)) {
    const params = new URLSearchParams({
      position: `${longitude},${latitude}`,
      coordinate: "wgs84",
    });
    if (label) params.set("name", label);
    return `https://uri.amap.com/marker?${params}`;
  }
  return `https://www.openstreetmap.org/?mlat=${encodeURIComponent(latitude)}&mlon=${encodeURIComponent(longitude)}#map=7/${encodeURIComponent(latitude)}/${encodeURIComponent(longitude)}`;
}
