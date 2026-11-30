import { useEffect, useRef } from "react";
import * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
// MapLibre finds its worker relative to its own URL, which bundlers can't see.
// Point it at a bundled copy instead.
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import { circleRing, type Circle, type LatLng } from "../shared/geo";
import type { Team, TrackPoint } from "../shared/types";
import { ago, initials } from "./format";

/** Free, keyless vector tiles. */
const STYLE = "https://tiles.openfreemap.org/styles/liberty";
maplibregl.setWorkerUrl(workerUrl);

export interface MapPlayer {
  id: string;
  name: string;
  team: Team;
  lat: number;
  lng: number;
  /** ms timestamp of the fix */
  t: number;
  live: boolean;
  me: boolean;
  tagged: boolean;
  exposed: boolean;
}

interface Props {
  players: MapPlayer[];
  zone: Circle | null;
  nextZone?: Circle | null;
  tracks?: { team: Team; points: TrackPoint[] }[];
  /** where to look first if nothing else is known */
  focus?: LatLng | null;
  now: number;
  onPick?: (p: LatLng) => void;
  /** re-frame whenever the zone changes (lobby), instead of only once */
  followZone?: boolean;
  /** maps inside a scrolling page: one finger scrolls the page, two move the map */
  cooperative?: boolean;
  className?: string;
}

const empty: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

function circleFeature(c: Circle | null | undefined): GeoJSON.FeatureCollection {
  if (!c) return empty;
  return {
    type: "FeatureCollection",
    features: [{ type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [circleRing(c)] } }],
  };
}

/** Everything outside the zone gets shaded, like a storm. */
function outsideFeature(c: Circle | null): GeoJSON.FeatureCollection {
  if (!c) return empty;
  const world: [number, number][] = [
    [-180, -85],
    [180, -85],
    [180, 85],
    [-180, 85],
    [-180, -85],
  ];
  return {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: {},
        geometry: { type: "Polygon", coordinates: [world, circleRing(c).reverse()] },
      },
    ],
  };
}

export function GameMap({ players, zone, nextZone, tracks, focus, now, onPick, followZone, cooperative, className }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const ready = useRef(false);
  const markers = useRef(new Map<string, { m: maplibregl.Marker; el: HTMLDivElement }>());
  const framed = useRef<"none" | "focus" | string>("none");
  const pick = useRef(onPick);
  pick.current = onPick;
  const latest = useRef({ zone, nextZone, tracks });
  latest.current = { zone, nextZone, tracks };

  useEffect(() => {
    const m = new maplibregl.Map({
      container: el.current!,
      style: STYLE,
      center: focus ? [focus.lng, focus.lat] : [0, 20],
      zoom: focus ? 15 : 1.5,
      attributionControl: { compact: true },
      pitchWithRotate: false,
      cooperativeGestures: !!cooperative,
    });
    m.dragRotate.disable();
    m.touchZoomRotate.disableRotation();
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-right");
    m.on("click", (e) => pick.current?.({ lat: e.lngLat.lat, lng: e.lngLat.lng }));
    m.on("load", () => {
      // start with the attribution collapsed to its (i) button
      m.once("idle", () =>
        el.current?.querySelector(".maplibregl-compact-show")?.classList.remove("maplibregl-compact-show"),
      );
      m.addSource("outside", { type: "geojson", data: empty });
      m.addSource("zone", { type: "geojson", data: empty });
      m.addSource("next", { type: "geojson", data: empty });
      m.addSource("tracks", { type: "geojson", data: empty });
      m.addLayer({ id: "outside", type: "fill", source: "outside", paint: { "fill-color": "#5b21b6", "fill-opacity": 0.28 } });
      m.addLayer({ id: "zone-line", type: "line", source: "zone", paint: { "line-color": "#7c3aed", "line-width": 3 } });
      m.addLayer({
        id: "next-line",
        type: "line",
        source: "next",
        paint: { "line-color": "#ffffff", "line-width": 2.5, "line-dasharray": [2, 2] },
      });
      m.addLayer({
        id: "tracks",
        type: "line",
        source: "tracks",
        paint: {
          "line-color": ["match", ["get", "team"], "hunter", "#ff5a36", "#14b88a"],
          "line-width": 3,
          "line-opacity": 0.75,
        },
      });
      ready.current = true;
      draw();
    });
    map.current = m;
    return () => {
      m.remove();
      map.current = null;
      ready.current = false;
      framed.current = "none";
      markers.current.clear();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function draw() {
    const m = map.current;
    if (!m || !ready.current) return;
    const { zone, nextZone, tracks } = latest.current;
    (m.getSource("zone") as maplibregl.GeoJSONSource).setData(circleFeature(zone));
    (m.getSource("outside") as maplibregl.GeoJSONSource).setData(outsideFeature(zone));
    (m.getSource("next") as maplibregl.GeoJSONSource).setData(circleFeature(nextZone));
    (m.getSource("tracks") as maplibregl.GeoJSONSource).setData({
      type: "FeatureCollection",
      features: (tracks ?? [])
        .filter((t) => t.points.length > 1)
        .map((t) => ({
          type: "Feature",
          properties: { team: t.team },
          geometry: { type: "LineString", coordinates: t.points.map(([la, ln]) => [ln, la]) },
        })),
    });
  }

  useEffect(draw, [zone, nextZone, tracks]);

  // player markers
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const seen = new Set<string>();
    for (const p of players) {
      seen.add(p.id);
      let entry = markers.current.get(p.id);
      if (!entry) {
        const div = document.createElement("div");
        entry = { el: div, m: new maplibregl.Marker({ element: div }).setLngLat([p.lng, p.lat]).addTo(m) };
        markers.current.set(p.id, entry);
      }
      entry.m.setLngLat([p.lng, p.lat]);
      const cls = ["pin", p.team, p.me ? "me" : "", p.live ? "" : "stale", p.tagged ? "tagged" : "", p.exposed ? "exposed" : ""];
      entry.el.className = cls.filter(Boolean).join(" ");
      const label = p.me ? "You" : p.name;
      const badge = p.live ? "" : `<span class="pin-age">${ago(now - p.t)}</span>`;
      const html = `<span class="pin-dot">${p.tagged ? "✕" : initials(p.name)}</span><span class="pin-name">${escapeHtml(label)}</span>${badge}`;
      if (entry.el.innerHTML !== html) entry.el.innerHTML = html;
    }
    for (const [id, e] of markers.current) {
      if (!seen.has(id)) {
        e.m.remove();
        markers.current.delete(id);
      }
    }
  }, [players, now]);

  // frame the action: the zone if there is one, otherwise wherever we are
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const key = zone ? `${zone.center.lat},${zone.center.lng},${zone.radius}` : null;
    if (key) {
      if (framed.current === key || (!followZone && framed.current !== "none" && framed.current !== "focus")) return;
      framed.current = key;
      const b = new maplibregl.LngLatBounds();
      circleRing(zone!, 16).forEach((c) => b.extend(c));
      m.fitBounds(b, { padding: 30, duration: followZone ? 300 : 0, maxZoom: 17 });
    } else if (focus && framed.current === "none") {
      framed.current = "focus";
      m.jumpTo({ center: [focus.lng, focus.lat], zoom: 15 });
    }
  }, [zone, focus, followZone]);

  return <div ref={el} className={`map ${className ?? ""}`} />;
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}
