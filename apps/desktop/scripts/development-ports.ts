/**
 * Loopback port preflight for the source Desktop launcher.
 *
 * A second `desktop:prod`/`desktop:dev` launch must not reuse the Host an
 * earlier window already published. The Electron single-instance lock focuses
 * that earlier window instead of starting a new Host, and the earlier Host keeps
 * serving the plugin snapshots it published at its own start — the new window
 * then renders the previous build (the symptom: "the new dialog is still the
 * old implementation"). {@link ./development-lane-instance.ts} replaces the
 * window this launcher started itself; this module owns the probe and the
 * failure a port held by any other process produces.
 *
 * @module apps/desktop/scripts/development-ports
 */

import { createServer } from 'node:net'
import type { DesktopBrand } from './brand-manifest.mjs'

/** Loopback host every development Host binds. */
const LOOPBACK_HOST = '127.0.0.1'

/** Source Desktop lane one launch belongs to. */
export type DevelopmentLane = 'development' | 'online'

/** Inspector ports one source lane exposes. */
export interface LaneInspectorPorts {
  /** Main-process Node inspector behind `--inspect`. */
  readonly main: number
  /** Renderer DevTools remote debugging port. */
  readonly renderer: number
  /** Desktop Host inspector. */
  readonly host: number
}

/** Every loopback port one brand's two source lanes use. */
export interface DevelopmentLanePorts {
  /** Web ports the lanes serve the Web application on. */
  readonly web: {
    /** Port of the `dev:desktop` lane. */
    readonly development: number
    /** Port of the `dev:desktop:online` lane. */
    readonly online: number
  }
  /** Inspector ports of each lane. */
  readonly inspectors: {
    /** Inspector ports of the `dev:desktop` lane. */
    readonly development: LaneInspectorPorts
    /** Inspector ports of the `dev:desktop:online` lane. */
    readonly online: LaneInspectorPorts
  }
}

/**
 * Ports of the two source lanes, taken from the brand's nine-port block:
 *
 * | Offset | Owner |
 * | --- | --- |
 * | `+0` | Installed shell, Web application (`desktop.webPort`) |
 * | `+1` | `dev:desktop` Web application |
 * | `+2` | `dev:desktop:online` Web application |
 * | `+3`-`+5` | `dev:desktop` main, renderer, Host inspectors |
 * | `+6`-`+8` | `dev:desktop:online` main, renderer, Host inspectors |
 *
 * @param brand - Brand this checkout runs as.
 * @returns Web and inspector ports of each lane.
 */
export function developmentLanePorts(brand: DesktopBrand): DevelopmentLanePorts {
  const base = brand.desktop.webPort
  const inspectors = (offset: number): LaneInspectorPorts => ({
    main: base + offset,
    renderer: base + offset + 1,
    host: base + offset + 2,
  })
  return {
    web: { development: base + 1, online: base + 2 },
    inspectors: { development: inspectors(3), online: inspectors(6) },
  }
}

/**
 * Probe whether a loopback TCP port is already served.
 * @param port - the candidate TCP port.
 * @returns whether another process currently listens on it.
 * @throws When the probe itself fails for a reason other than `EADDRINUSE`.
 */
export async function probeLoopbackPort(port: number): Promise<boolean> {
  return await new Promise<boolean>((resolve, reject) => {
    const server = createServer()
    server.once('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'EADDRINUSE') {
        resolve(true)
        return
      }
      reject(error)
    })
    server.once('listening', () => {
      server.close(() => { resolve(false) })
    })
    server.listen({ port, host: LOOPBACK_HOST, exclusive: true })
  })
}

/**
 * Describe a lane port held by a process this launch does not own.
 * @param lane - lane whose Web port is taken.
 * @param port - the taken TCP port.
 * @returns the error the launch fails with.
 */
export function lanePortInUseError(lane: DevelopmentLane, port: number): Error {
  return new Error(
    `desktop development: the ${lane} lane web port ${port} is already in use by a process this launch does not own; `
    + 'quit it and start again, otherwise this launch attaches to the older Host and renders the plugin build it '
    + 'published when it started',
  )
}
