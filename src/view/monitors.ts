import * as THREE from 'three';
import { applyPoint, applyVec, dist, type Mat, type Vec3 } from '../core/math';
import type { Cam, Screen } from '../core/monitors';
import { HDR } from './film';
import { Viewport } from './viewport';

/** The game draws its cameras' picture this big. */
const SIZE = 256, DARK = new THREE.DataTexture(new Uint8Array([31, 36, 38, 255]), 1, 1); DARK.needsUpdate = true;
/** What every monitor in the map shows. The game has one picture for all of them. */
export const SCREEN = { value: DARK as THREE.Texture };
/** Follows a camera that is dragged, or attached to something that moves. */
export const moveCam = (c: Cam, m: Mat): Cam => ({ ...c, at: applyPoint(m, c.at), way: applyVec(m, c.way), up: applyVec(m, c.up) });

/** Draws what the map's camera sees onto its monitors. */
export class Monitors {
  private light: THREE.WebGLRenderTarget | null = null; private shown: THREE.WebGLRenderTarget | null = null; private probe = new Viewport('3d'); private stamp = ''; private at = 0;
  /** Draws the picture again if something changed, and at most ten times a second while things only move. `develop` turns light into colors. */
  step(gl: THREE.WebGLRenderer, eye: Vec3, list: Screen[], now: number, stamp: string, aspect: number, draw: (v: Viewport, cam: Cam) => void, develop: (from: THREE.WebGLRenderTarget, to: THREE.WebGLRenderTarget) => void): boolean {
    // With several cameras, the nearest monitor decides.
    let best: Screen | null = null; for (const s of list) if (!best || dist(s.at, eye) < dist(best.at, eye)) best = s;
    if (!best) { SCREEN.value = DARK; this.stamp = ''; return false; }
    const c = best.cam; stamp += '|' + [...c.at, ...c.way, ...c.up, c.fov, c.wide ? aspect : 0, c.fog ? JSON.stringify(c.fog) : ''].join(); if (stamp === this.stamp && now - this.at < 100) return false;
    this.stamp = stamp; this.at = now;
    this.light ??= new THREE.WebGLRenderTarget(SIZE, SIZE, { type: THREE.HalfFloatType }); this.shown ??= new THREE.WebGLRenderTarget(SIZE, SIZE, { depthBuffer: false, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping });
    const v = this.probe, fov = Viewport.fov, hdr = HDR.value, k = c.wide ? aspect : 1; v.w = SIZE * k; v.h = SIZE; v.eye = c.at; v.tilt = c.up; v.yaw = Math.atan2(c.way[1], c.way[0]) * 180 / Math.PI; v.pitch = -Math.asin(Math.max(-1, Math.min(1, c.way[2]))) * 180 / Math.PI;
    Viewport.fov = Math.atan(Math.tan(c.fov * Math.PI / 360) / k) * 360 / Math.PI; HDR.value = 1;
    gl.setRenderTarget(this.light); gl.setScissorTest(false); gl.setClearColor(0, 1); gl.clear();
    try { draw(v, c); develop(this.light, this.shown); SCREEN.value = this.shown.texture; } finally { Viewport.fov = fov; HDR.value = hdr; gl.setRenderTarget(null); }
    return true;
  }
}
